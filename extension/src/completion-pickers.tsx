import {
  Action,
  ActionPanel,
  Icon,
  Keyboard,
  List,
  Toast,
  showToast,
} from "@raycast/api";
import { useLoader } from "./use-loader.ts";
import { type CurrentNote, noteItems } from "./lib/current-note.ts";
import type { LinkItem, TagItem } from "./lib/suggest.ts";
import { suggestLinks, suggestTags } from "./lib/obsidian.ts";
import type { ChoiceSummary } from "./lib/types.ts";
import type { Vault } from "./lib/vaults.ts";

function usePicker<T>(
  load: (vault: Vault, signal: AbortSignal) => Promise<T[]>,
  vault: Vault,
  kind: "Notes" | "Tags",
  optional = false,
) {
  const { reload, ...result } = useLoader(
    (signal) => load(vault, signal),
    "Could not load suggestions.",
    (message, rows) => {
      // Existing rows (including the optional note) hide the empty view.
      if (optional || rows?.length)
        void showToast({
          style: Toast.Style.Failure,
          title: `Could not load ${kind.toLowerCase()}`,
          message,
        });
    },
  );
  return {
    ...result,
    reload: (
      <Action
        title={
          result.error && !result.data?.length && !optional
            ? "Try Again"
            : `Reload ${kind}`
        }
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={reload}
      />
    ),
  };
}

interface PickerProps<T> {
  vault: Vault;
  onPick: (item: T) => void;
}

function linkLabel(item: LinkItem): { title: string; subtitle: string } {
  if (item.alias) return { title: item.alias, subtitle: item.path };
  const slash = item.path.lastIndexOf("/");
  return {
    title: item.path.slice(slash + 1).replace(/\.md$/, ""),
    subtitle: slash < 0 ? "" : item.path.slice(0, slash),
  };
}

export function LinkPicker({ vault, onPick }: PickerProps<LinkItem>) {
  const { data, isLoading, error, reload } = usePicker(
    suggestLinks,
    vault,
    "Notes",
  );

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search notes">
      <List.EmptyView
        icon={error ? Icon.ExclamationMark : Icon.Document}
        title={error ? "Could not load notes" : "No notes found"}
        description={error}
        actions={<ActionPanel>{reload}</ActionPanel>}
      />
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
              {reload}
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

export function TagPicker({ vault, onPick }: PickerProps<TagItem>) {
  const { data, isLoading, error, reload } = usePicker(
    suggestTags,
    vault,
    "Tags",
  );

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search tags">
      <List.EmptyView
        icon={error ? Icon.ExclamationMark : Icon.Tag}
        title={error ? "Could not load tags" : "No tags found"}
        description={error}
        actions={<ActionPanel>{reload}</ActionPanel>}
      />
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
              {reload}
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

async function suggestNotes(
  vault: Vault,
  signal: AbortSignal,
): Promise<LinkItem[]> {
  return noteItems(await suggestLinks(vault, signal));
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
  const { data, isLoading, error, reload } = usePicker(
    suggestNotes,
    vault,
    "Notes",
    optional,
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
                {reload}
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}
