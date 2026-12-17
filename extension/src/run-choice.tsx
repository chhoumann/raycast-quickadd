import {
  Action,
  ActionPanel,
  Cache,
  Color,
  environment,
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
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { createStore } from "./lib/loader.ts";
import { useLoader } from "./use-loader.ts";
import { prepareVault, runChoice, startInteractive } from "./lib/obsidian.ts";
import { obsidianOpenUrl } from "./lib/obsidianCli.ts";
import { CurrentNotePicker } from "./completion-pickers.tsx";
import {
  type CurrentNote,
  asksForCurrentNote,
  currentFor,
} from "./lib/current-note.ts";
import { choiceIcon } from "./lib/format.ts";
import { choiceHistory, recentChoices } from "./lib/recent.ts";
import {
  commandLink,
  withContext,
  quicklinkWithArgument,
} from "./lib/quicklink.ts";
import {
  STALL_MS,
  InteractiveSessionView,
  runningChrome,
} from "./interactive-session.tsx";
import {
  type DoneResult,
  trackSession,
  doneMessage,
  firstEvent,
} from "./lib/interactive.ts";
import type { ChoiceSummary } from "./lib/types.ts";
import {
  NO_QUICKADD_VAULT,
  OBSIDIAN_MISSING,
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

const RUN_CHOICE = commandLink(environment);
const cache = new Cache();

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
      key={JSON.stringify([props.vault.path, props.choiceId, attempt])}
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
  const { data: readiness, error } = useLoader(async (signal) => {
    const result = await prepareVault(vault, readRegistry(), signal);
    if (!result.ok) throw new Error(result.message);
    if (!result.opened || relaunched) return result;
    signal.throwIfAborted();
    // Opening a vault takes focus. Only the relaunched command should run the choice.
    try {
      await open(
        withContext(RUN_CHOICE, {
          vaultPath: vault.path,
          choiceId,
          value,
          relaunched: true,
        }),
      );
    } catch {
      throw new Error(
        "Could not reopen Raycast. Try again to continue in the open vault.",
      );
    }
  }, "Could not open the vault.");
  if (error) {
    return (
      <ProblemView
        title={`Could not open ${vault.name}`}
        message={error}
        vault={vault}
        onRetry={onRetry}
      />
    );
  }
  if (!readiness) {
    return (
      <List
        isLoading
        searchBarPlaceholder={choiceId ? "Running..." : SEARCH_CHOICES}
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
  // Recent rows can move or disappear when history changes. The list owns
  // the launch until the pushed session takes over.
  const [pending] = useState(() => createStore(false));
  const launching = useSyncExternalStore(
    pending.subscribe,
    pending.getSnapshot,
  );
  function launch(choice: ChoiceSummary, run: Launch) {
    history.visit(choice);
    pending.run(async (owner, publish) => {
      publish(true);
      try {
        await run(owner);
      } finally {
        publish(false);
      }
    });
  }
  const runnable = choices.filter((choice) => choice.runnable);
  const history = choiceHistory(cache, vault.path);
  const ranks = useSyncExternalStore(cache.subscribe, history.ranks);
  const visited = useSyncExternalStore(cache.subscribe, history.visited);
  const recent = recentChoices(choices, ranks, visited);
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
    <List isLoading={launching} searchBarPlaceholder={SEARCH_CHOICES}>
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
            onRun={launch}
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
              onRun={launch}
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
interface DirectProps {
  vault: Vault;
  choice: ChoiceSummary;
  value?: string;
  onRetry: () => void;
}

function DirectChoice(props: DirectProps) {
  const [current, setCurrent] = useState<CurrentNote>();
  if (asksForCurrentNote(props.choice) && current === undefined) {
    return (
      <CurrentNotePicker
        vault={props.vault}
        choice={props.choice}
        onPick={setCurrent}
      />
    );
  }
  return <DirectRun {...props} current={current} />;
}

function DirectRun({
  vault,
  choice,
  current,
  value,
  onRetry,
}: DirectProps & { current?: CurrentNote }) {
  const { data: session, error } = useLoader(async (signal) => {
    const { session } = await startInteractive(vault, choice.id, {
      vars: value === undefined ? undefined : { value },
      current: currentFor(choice, current),
      signal,
    });
    return trackSession(session, signal);
  }, "Could not start QuickAdd.");
  if (session) {
    return (
      <InteractiveSessionView
        vault={vault}
        session={session}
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
  if (error) {
    return (
      <ProblemView
        title={`Could not run ${choice.name}`}
        message={error}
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

type Launch = (owner: AbortController) => Promise<void>;

function ChoiceItem({
  vault,
  choice,
  onRun,
  listActions,
}: {
  vault: Vault;
  choice: ChoiceSummary;
  onRun: (choice: ChoiceSummary, run: Launch) => void;
  /** Actions that belong to the list, not to this choice. */
  listActions: ReactNode;
}) {
  const { push, pop } = useNavigation();
  function runInteractive(current?: CurrentNote) {
    onRun(choice, async (owner) => {
      const { signal } = owner;
      const toast = await showToast({
        style: Toast.Style.Animated,
        title: `Running ${choice.name}...`,
      });
      try {
        signal.throwIfAborted();
        const started = await startInteractive(vault, choice.id, {
          signal,
          current: currentFor(choice, current),
        });
        const session = trackSession(started.session, signal);
        if (signal.aborted) {
          await toast.hide();
          return;
        }
        const first = await firstEvent(session, STALL_MS);
        if (first.kind === "error") throw new Error(first.error);
        await toast.hide();
        if (signal.aborted) return;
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
          () => owner.abort(),
        );
      } catch (error) {
        await toast.hide();
        if (signal.aborted) return;
        await showToast({
          style: Toast.Style.Failure,
          title: `Could not run ${choice.name}`,
          message: error instanceof Error ? error.message : undefined,
        });
      }
    });
  }

  async function runInObsidian({ signal }: AbortController) {
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: `Running ${choice.name} in Obsidian...`,
      message: "Complete the prompts in Obsidian",
    });
    try {
      signal.throwIfAborted();
      await open(obsidianOpenUrl(vault)); // bring Obsidian forward so prompts are visible
      const result = await runChoice(vault, choice.id, { ui: true, signal });
      if (!result.ok) {
        throw new Error(result.error ?? "Choice execution failed");
      }
      await toast.hide();
      if (signal.aborted) return;
      await showToast(doneToast(vault, choice.name, result));
      await popToRoot();
    } catch (error) {
      await toast.hide();
      if (signal.aborted) return;
      await showToast({
        style: Toast.Style.Failure,
        title: `Could not run ${choice.name}`,
        message: error instanceof Error ? error.message : undefined,
      });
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
  const deeplink = withContext(RUN_CHOICE, {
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
                    runInteractive(current);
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
            onAction={() => onRun(choice, runInObsidian)}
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
              link: quicklinkWithArgument(RUN_CHOICE, {
                vaultPath: vault.path,
                choiceId: choice.id,
              }),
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
