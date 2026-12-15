import {
  Action,
  ActionPanel,
  Color,
  Icon,
  Keyboard,
  type LaunchProps,
  List,
  Toast,
  open,
  openExtensionPreferences,
  popToRoot,
  showHUD,
  getPreferenceValues,
  showToast,
  useNavigation,
} from "@raycast/api";
import {
  createDeeplink,
  showFailureToast,
  useCachedState,
  useFrecencySorting,
} from "@raycast/utils";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { prepareVault, runChoice, startInteractive } from "./lib/obsidian.ts";
import { obsidianOpenUrl } from "./lib/obsidianCli.ts";
import { CurrentNotePicker } from "./completion-pickers.tsx";
import {
  type CurrentNote,
  asksForCurrentNote,
  currentFor,
} from "./lib/current-note.ts";
import { choiceIcon } from "./lib/format.ts";
import { quicklinkWithArgument } from "./lib/quicklink.ts";
import {
  STALL_MS,
  InteractiveSessionView,
  runningChrome,
} from "./interactive-session.tsx";
import {
  type DoneResult,
  type TrackedSession,
  trackSession,
  doneMessage,
  firstEvent,
} from "./lib/interactive.ts";
import type { ChoiceSummary } from "./lib/types.ts";
import {
  NO_QUICKADD_VAULT,
  OBSIDIAN_MISSING,
  type Readiness,
  type Registry,
  type Vault,
  chooseVault,
  readRegistry,
  sameNameConflict,
  vaultsWithQuickAdd,
} from "./lib/vaults.ts";

interface RunChoiceContext {
  vaultPath?: string;
  /** Set when launched from a pinned Quicklink: open this choice directly. */
  choiceId?: string;
  /** The Quicklink's argument, run as the choice's `{{VALUE}}`. */
  value?: string;
  relaunched?: boolean;
}

const SEARCH_CHOICES = "Search QuickAdd choices...";

export default function RunChoiceCommand(
  props: LaunchProps<{ launchContext: RunChoiceContext }>,
) {
  const context = props.launchContext ?? {};
  const [registry, setRegistry] = useState(readRegistry);
  const retry = () => setRegistry(readRegistry());
  if (!registry || "error" in registry) {
    return (
      <ProblemView
        title={registry ? "Could not load vaults" : "Obsidian not found"}
        message={registry?.error ?? OBSIDIAN_MISSING}
        onRetry={retry}
      />
    );
  }
  const chosen = chooseVault(
    context.vaultPath ?? getPreferenceValues<Preferences>().vaultPath,
    registry,
  );
  switch (chosen.kind) {
    case "none":
      return (
        <ProblemView
          title="No vault to run in"
          message={NO_QUICKADD_VAULT}
          onRetry={retry}
        />
      );
    case "pick":
      return <VaultPicker vaults={chosen.vaults} registry={registry} />;
    case "vault":
      return <VaultGate vault={chosen.vault} {...context} />;
  }
}

function runChoiceDeeplink(context: RunChoiceContext): string {
  return createDeeplink({ command: "run-choice", context });
}

/** Says what is wrong and offers the ways out of it. */
function ProblemView({
  title,
  message,
  vault,
  onRetry,
  children,
}: {
  title: string;
  message: string;
  vault?: Vault;
  onRetry: () => void;
  children?: ReactNode;
}) {
  return (
    <List>
      <List.EmptyView
        icon={Icon.ExclamationMark}
        title={title}
        description={message}
        actions={
          <ActionPanel>
            {children}
            <Action
              title="Try Again"
              icon={Icon.ArrowClockwise}
              shortcut={Keyboard.Shortcut.Common.Refresh}
              onAction={onRetry}
            />
            {vault && (
              <Action.Open
                title="Open Obsidian"
                icon={Icon.AppWindow}
                shortcut={Keyboard.Shortcut.Common.Open}
                target={obsidianOpenUrl(vault)}
              />
            )}
            <Action
              title="Open Extension Preferences"
              icon={Icon.Gear}
              onAction={openExtensionPreferences}
            />
          </ActionPanel>
        }
      />
    </List>
  );
}

function VaultPicker({
  vaults,
  registry,
}: {
  vaults: Vault[];
  registry: Registry;
}) {
  return (
    <List searchBarPlaceholder="Search vaults...">
      {vaults.map((vault) => (
        <List.Item
          key={vault.path}
          icon={Icon.Folder}
          title={vault.name}
          subtitle={vault.path}
          accessories={
            sameNameConflict(vault, registry)
              ? [
                  {
                    tag: {
                      value: "Same name as another vault",
                      color: Color.Orange,
                    },
                  },
                ]
              : []
          }
          actions={
            <ActionPanel>
              <Action.Push
                title="Show Choices"
                icon={Icon.List}
                target={<VaultGate vault={vault} />}
              />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

interface GateProps {
  vault: Vault;
  choiceId?: string;
  value?: string;
  relaunched?: boolean;
}

/** Each retry is a fresh gate: it rereads Obsidian's vault list and asks QuickAdd again. */
function VaultGate(props: GateProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <Gate
      key={attempt}
      {...props}
      onRetry={() => setAttempt((count) => count + 1)}
    />
  );
}

function Gate({
  vault,
  choiceId,
  value,
  relaunched,
  onRetry,
}: GateProps & { onRetry: () => void }) {
  const [readiness, setReadiness] = useState<Readiness>();
  // Raycast double-invokes effects (StrictMode); the ref keeps it to one open.
  const readyRef = useRef<Promise<Readiness> | null>(null);

  useEffect(() => {
    let cancelled = false;
    readyRef.current ??= prepareVault(vault, readRegistry());
    void readyRef.current.then((result) => {
      if (cancelled) return;
      if (result.ok && result.opened && !relaunched) {
        // Obsidian took focus to open the vault. Reopening this command brings
        // Raycast back, and the new instance finds the vault ready.
        void open(
          runChoiceDeeplink({
            vaultPath: vault.path,
            choiceId,
            value,
            relaunched: true,
          }),
        ).catch(() => {
          if (!cancelled)
            setReadiness({
              ok: false,
              message:
                "Could not reopen Raycast. Try again to continue in the open vault.",
            });
        });
        return;
      }
      setReadiness(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!readiness) {
    return (
      <List
        isLoading
        searchBarPlaceholder={choiceId ? "Running..." : SEARCH_CHOICES}
      />
    );
  }
  if (!readiness.ok) {
    return (
      <ProblemView
        title={`Could not open ${vault.name}`}
        message={readiness.message}
        vault={vault}
        onRetry={onRetry}
      />
    );
  }
  if (!choiceId) {
    return (
      <ChoiceList
        vault={vault}
        choices={readiness.choices}
        onReload={onRetry}
      />
    );
  }
  const choice = readiness.choices.find(({ id }) => id === choiceId);
  if (!choice) {
    return (
      <ProblemView
        title="Choice not found"
        message={`The choice this Quicklink runs is no longer in ${vault.name}. Pin it again from the list.`}
        vault={vault}
        onRetry={onRetry}
      >
        <Action.Push
          title="Show All Choices"
          icon={Icon.List}
          target={<VaultGate vault={vault} />}
        />
      </ProblemView>
    );
  }
  return (
    <DirectChoice
      vault={vault}
      choice={choice}
      value={value}
      onRetry={onRetry}
    />
  );
}

function ChoiceList({
  vault,
  choices,
  onReload,
}: {
  vault: Vault;
  choices: ChoiceSummary[];
  onReload: () => void;
}) {
  const runnable = choices.filter((choice) => choice.runnable);
  // The hook sorts in place and cannot tell visited items from the rest, so it
  // gets a copy and the visited ids are kept beside it.
  const { data: byFrecency, visitItem } = useFrecencySorting([...runnable], {
    namespace: vault.path,
  });
  const [visited, setVisited] = useCachedState<string[]>(
    `visited-choices:${vault.path}`,
    [],
  );
  const visit = (choice: ChoiceSummary) => {
    void visitItem(choice);
    setVisited((ids) => (ids.includes(choice.id) ? ids : [...ids, choice.id]));
  };

  const recent = byFrecency
    .filter((choice) => visited.includes(choice.id))
    .slice(0, 5);
  const sections = groupByParent(runnable);

  const [switchable] = useState(() => {
    const registry = readRegistry();
    return (
      registry &&
      !("error" in registry) && {
        registry,
        vaults: vaultsWithQuickAdd(registry),
      }
    );
  });
  const listActions = (
    <ActionPanel.Section>
      {switchable && switchable.vaults.length > 1 && (
        <Action.Push
          title="Switch Vault"
          icon={Icon.Switch}
          target={<VaultPicker {...switchable} />}
        />
      )}
      <Action
        title="Reload Choices"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={onReload}
      />
    </ActionPanel.Section>
  );

  return (
    <List searchBarPlaceholder={SEARCH_CHOICES}>
      <List.EmptyView
        title="No choices found"
        description={
          runnable.length === 0
            ? "Add a choice in QuickAdd's settings in Obsidian, then reload."
            : undefined
        }
        actions={<ActionPanel>{listActions}</ActionPanel>}
      />
      <List.Section title="Recent">
        {recent.map((choice) => (
          <ChoiceItem
            key={`recent-${choice.id}`}
            vault={vault}
            choice={choice}
            onRun={visit}
            listActions={listActions}
          />
        ))}
      </List.Section>
      {sections.map(([parent, choices]) => (
        <List.Section key={parent} title={parent}>
          {choices.map((choice) => (
            <ChoiceItem
              key={choice.id}
              vault={vault}
              choice={choice}
              onRun={visit}
              listActions={listActions}
            />
          ))}
        </List.Section>
      ))}
    </List>
  );
}

/**
 * Opens one choice directly (used when launched from a pinned Quicklink). The
 * session view shows the run from the start and closes the window with a HUD.
 */
function DirectChoice({
  vault,
  choice,
  value,
  onRetry,
}: {
  vault: Vault;
  choice: ChoiceSummary;
  value?: string;
  onRetry: () => void;
}) {
  const [current, setCurrent] = useState<CurrentNote>();
  const asking = asksForCurrentNote(choice) && current === undefined;
  const [view, setView] = useState<
    | { phase: "loading" }
    | { phase: "attach"; session: TrackedSession }
    | { phase: "error"; message: string }
  >({ phase: "loading" });
  useEffect(() => {
    if (asking) return;
    const owner = new AbortController();
    // StrictMode cleans up the first effect synchronously, before starting the CLI.
    queueMicrotask(async () => {
      if (owner.signal.aborted) return;
      try {
        const { session } = await startInteractive(vault, choice.id, {
          vars: value === undefined ? undefined : { value },
          current: currentFor(choice, current),
        });
        const run = trackSession(session, owner.signal);
        if (!owner.signal.aborted) setView({ phase: "attach", session: run });
      } catch (error) {
        if (!owner.signal.aborted)
          setView({
            phase: "error",
            message:
              error instanceof Error
                ? error.message
                : "Could not start QuickAdd.",
          });
      }
    });
    return () => owner.abort();
  }, [asking]);

  if (asking) {
    return (
      <CurrentNotePicker vault={vault} choice={choice} onPick={setCurrent} />
    );
  }
  if (view.phase === "attach") {
    return (
      <InteractiveSessionView
        vault={vault}
        session={view.session}
        choiceName={choice.name}
        onEnd={(end) =>
          void showHUD(
            end.state === "done"
              ? doneMessage(choice.name, end.result)
              : "Canceled",
          )
        }
      />
    );
  }
  if (view.phase === "error") {
    return (
      <ProblemView
        title={`Could not run ${choice.name}`}
        message={view.message}
        vault={vault}
        onRetry={onRetry}
      />
    );
  }
  return <List isLoading {...runningChrome(choice.name)} />;
}

/** Group runnable choices by their Multi folder path (root-level first). */
function groupByParent(
  choices: ChoiceSummary[],
): Array<[string, ChoiceSummary[]]> {
  const groups = new Map<string, ChoiceSummary[]>();
  for (const choice of choices) {
    const separatorIndex = choice.path.lastIndexOf(" / ");
    const parent =
      separatorIndex === -1 ? "Choices" : choice.path.slice(0, separatorIndex);
    const bucket = groups.get(parent) ?? [];
    bucket.push(choice);
    groups.set(parent, bucket);
  }
  return [...groups.entries()].sort(([a], [b]) =>
    a === "Choices" ? -1 : b === "Choices" ? 1 : a.localeCompare(b),
  );
}

function ChoiceItem({
  vault,
  choice,
  onRun,
  listActions,
}: {
  vault: Vault;
  choice: ChoiceSummary;
  onRun: (choice: ChoiceSummary) => void;
  /** Actions that belong to the list, not to this choice. */
  listActions: ReactNode;
}) {
  const { push, pop } = useNavigation();
  const ownerRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const owner = new AbortController();
    ownerRef.current = owner;
    return () => owner.abort();
  }, []);

  async function runInteractive(current?: CurrentNote) {
    const owner = ownerRef.current;
    if (!owner || owner.signal.aborted) return;
    onRun(choice);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: `Running ${choice.name}...`,
    });
    try {
      const started = await startInteractive(vault, choice.id, {
        current: currentFor(choice, current),
      });
      const session = trackSession(started.session, owner.signal);
      if (owner.signal.aborted) {
        await toast.hide();
        return;
      }
      const first = await firstEvent(session, STALL_MS);
      if (first.kind === "error") throw new Error(first.error);
      await toast.hide();
      if (owner.signal.aborted) return;
      if (first.kind === "done") {
        await showToast(doneToast(vault, choice.name, first.result));
        return;
      }
      push(
        <InteractiveSessionView
          vault={vault}
          session={session}
          choiceName={choice.name}
          handoff={first}
          onEnd={(end) => {
            pop();
            void showToast(
              end.state === "done"
                ? doneToast(vault, choice.name, end.result)
                : { style: Toast.Style.Success, title: "Canceled" },
            );
          }}
        />,
      );
    } catch (error) {
      await toast.hide();
      if (owner.signal.aborted) return;
      await showFailureToast(error, { title: `Could not run ${choice.name}` });
    }
  }

  async function runInObsidian() {
    onRun(choice);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: `Running ${choice.name} in Obsidian...`,
      message: "Complete the prompts in Obsidian",
    });
    try {
      await open(obsidianOpenUrl(vault)); // bring Obsidian forward so prompts are visible
      const result = await runChoice(vault, choice.id, { ui: true });
      if (!result.ok) {
        throw new Error(result.error ?? "Choice execution failed");
      }
      await toast.hide();
      await showToast(doneToast(vault, choice.name, result));
      await popToRoot();
    } catch (error) {
      await toast.hide();
      await showFailureToast(error, { title: `Could not run ${choice.name}` });
    }
  }

  const accessories: List.Item.Accessory[] = [];
  if (choice.command) {
    accessories.push({
      icon: Icon.Bolt,
      tooltip:
        "A command in QuickAdd. Pin it as a Quicklink to give it a hotkey in Raycast.",
    });
  }
  accessories.push({ tag: choice.type });
  const deeplink = runChoiceDeeplink({
    vaultPath: vault.path,
    choiceId: choice.id,
  });

  return (
    <List.Item
      icon={choiceIcon(choice.type)}
      title={choice.name}
      accessories={accessories}
      keywords={choice.path.split(" / ")}
      actions={
        <ActionPanel>
          {asksForCurrentNote(choice) ? (
            <Action.Push
              title="Run"
              icon={Icon.Play}
              target={
                <CurrentNotePicker
                  vault={vault}
                  choice={choice}
                  onPick={(current) => {
                    pop();
                    void runInteractive(current);
                  }}
                />
              }
            />
          ) : (
            <Action
              title="Run"
              icon={Icon.Play}
              onAction={() => runInteractive()}
            />
          )}
          <Action
            title="Run in Obsidian"
            icon={Icon.AppWindow}
            onAction={runInObsidian}
          />
          <Action.CreateQuicklink
            title="Pin as Quicklink"
            icon={Icon.Pin}
            quicklink={{ name: choice.name, link: deeplink }}
          />
          <Action.CreateQuicklink
            title="Pin as Quicklink with Argument"
            icon={Icon.TextInput}
            quicklink={{
              name: choice.name,
              link: quicklinkWithArgument(
                createDeeplink({ command: "run-choice" }),
                { vaultPath: vault.path, choiceId: choice.id },
              ),
            }}
          />
          <Action.CopyToClipboard
            title="Copy Deeplink"
            icon={Icon.Link}
            content={deeplink}
          />
          {listActions}
        </ActionPanel>
      }
    />
  );
}

function doneToast(
  vault: Vault,
  choiceName: string,
  result: DoneResult,
): Toast.Options {
  const { file } = result;
  return {
    style: Toast.Style.Success,
    title: doneMessage(choiceName, result),
    primaryAction: file
      ? {
          title: "Open in Obsidian",
          onAction: () => open(obsidianOpenUrl(vault, file)),
        }
      : undefined,
  };
}
