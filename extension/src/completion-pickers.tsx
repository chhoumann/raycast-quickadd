import {
  Action,
  ActionPanel,
  Icon,
  Keyboard,
  List,
  Toast,
  showToast,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { type CurrentNote, noteItems } from "./lib/current-note.ts";
import type { LinkItem, TagItem } from "./lib/suggest.ts";
import { suggestLinks, suggestTags } from "./lib/obsidian.ts";
import type { ChoiceSummary } from "./lib/types.ts";
import type { Vault } from "./lib/vaults.ts";

function usePicker<T>(
  load: (vault: Vault) => Promise<T[]>,
  { path, name }: Vault,
) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ data?: T[]; error?: string }>({});
  useEffect(() => {
    let active = true;
    setResult({});
    queueMicrotask(async () => {
      if (!active) return;
      try {
        const data = await load({ path, name });
        if (active) setResult({ data });
      } catch (error) {
        if (active)
          setResult({
            error:
              error instanceof Error
                ? error.message
                : "Could not load suggestions.",
          });
      }
    });
    return () => {
      active = false;
    };
  }, [load, path, name, attempt]);
  return {
    ...result,
    isLoading: !result.data && !result.error,
    reload: () => setAttempt((n) => n + 1),
  };
}

interface PickerProps<T> {
  vault: Vault;
  onPick: (item: T) => void;
  onClose: () => void;
}

function linkLabel(item: LinkItem): { title: string; subtitle: string } {
  if (item.alias) return { title: item.alias, subtitle: item.path };
  const slash = item.path.lastIndexOf("/");
  return {
    title: item.path.slice(slash + 1).replace(/\.md$/, ""),
    subtitle: slash < 0 ? "" : item.path.slice(0, slash),
  };
}

export function LinkPicker({ vault, onPick, onClose }: PickerProps<LinkItem>) {
  useEffect(() => onClose, []);
  const { data, isLoading, error, reload } = usePicker(suggestLinks, vault);

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search notes">
      {error && (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not load notes"
          description={error}
          actions={
            <ActionPanel>
              <Action
                title="Try Again"
                icon={Icon.ArrowClockwise}
                shortcut={Keyboard.Shortcut.Common.Refresh}
                onAction={reload}
              />
            </ActionPanel>
          }
        />
      )}
      {data?.map((item, index) => (
        <List.Item
          key={`${item.text}-${index}`}
          icon={Icon.Document}
          {...linkLabel(item)}
          keywords={[item.path, item.text]}
          actions={
            <ActionPanel>
              <Action
                title="Insert Link"
                icon={Icon.Link}
                onAction={() => onPick(item)}
              />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

export function TagPicker({ vault, onPick, onClose }: PickerProps<TagItem>) {
  useEffect(() => onClose, []);
  const { data, isLoading, error, reload } = usePicker(suggestTags, vault);

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search tags">
      {error && (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not load tags"
          description={error}
          actions={
            <ActionPanel>
              <Action
                title="Try Again"
                icon={Icon.ArrowClockwise}
                shortcut={Keyboard.Shortcut.Common.Refresh}
                onAction={reload}
              />
            </ActionPanel>
          }
        />
      )}
      {data?.map((item, index) => (
        <List.Item
          key={`${item.tag}-${index}`}
          icon={Icon.Tag}
          title={`#${item.tag}`}
          accessories={[{ text: String(item.count) }]}
          actions={
            <ActionPanel>
              <Action
                title="Insert Tag"
                icon={Icon.Tag}
                onAction={() => onPick(item)}
              />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

async function suggestNotes(vault: Vault): Promise<LinkItem[]> {
  return noteItems(await suggestLinks(vault));
}

export function CurrentNotePicker({
  vault,
  choice,
  onPick,
}: {
  vault: Vault;
  choice: Pick<ChoiceSummary, "name" | "currentNote">;
  onPick: (current: CurrentNote) => void;
}) {
  const optional = choice.currentNote === "optional";
  const {
    data,
    isLoading,
    error,
    reload: revalidate,
  } = usePicker(suggestNotes, vault);
  // The optional row hides the empty view and also offers Reload Notes.
  useEffect(() => {
    if (optional && error)
      void showToast({
        style: Toast.Style.Failure,
        title: "Could not load notes",
        message: error,
      });
  }, [optional, error]);

  const reload = (
    <Action
      title="Reload Notes"
      icon={Icon.ArrowClockwise}
      shortcut={Keyboard.Shortcut.Common.Refresh}
      onAction={revalidate}
    />
  );

  return (
    <List
      isLoading={isLoading}
      navigationTitle={`Current Note for ${choice.name}`}
      searchBarPlaceholder="Search notes"
    >
      <List.EmptyView
        icon={error ? Icon.ExclamationMark : Icon.Document}
        title={error ? "Could not load notes" : "No notes found"}
        description={error}
        actions={<ActionPanel>{reload}</ActionPanel>}
      />
      {optional && (
        <List.Section>
          <List.Item
            icon={Icon.Circle}
            title="No current note"
            subtitle={`${choice.name} runs without linking to or reading from a note`}
            actions={
              <ActionPanel>
                <Action
                  title="Run Without a Current Note"
                  icon={Icon.Play}
                  onAction={() => onPick("none")}
                />
                {reload}
              </ActionPanel>
            }
          />
        </List.Section>
      )}
      <List.Section title="Notes">
        {data?.map((item) => (
          <List.Item
            key={item.path}
            icon={Icon.Document}
            {...linkLabel(item)}
            keywords={[item.path]}
            actions={
              <ActionPanel>
                <Action
                  title="Run with This Note"
                  icon={Icon.Play}
                  onAction={() => onPick(item.path)}
                />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}
