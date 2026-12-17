import {
  CommandMissingError,
  ObsidianCliError,
  type createObsidianCli,
} from "./obsidianCli.ts";
import type { Vault } from "./vaults.ts";

export type LinkItem = { text: string; path: string; alias?: string };
export type TagItem = { tag: string; count: number };

interface SuggestResponse<T> {
  ok: boolean;
  items?: T[];
  error?: string;
}

export function createSuggestions({
  invokeQuickAdd,
}: Pick<ReturnType<typeof createObsidianCli>, "invokeQuickAdd">) {
  async function suggest<T>(
    vault: Vault,
    kind: "links" | "tags",
    signal?: AbortSignal,
  ): Promise<T[]> {
    let response: SuggestResponse<T>;
    try {
      response = await invokeQuickAdd<SuggestResponse<T>>(
        vault,
        "quickadd:suggest",
        { kind },
        { signal },
      );
    } catch (error) {
      if (error instanceof CommandMissingError) {
        throw new ObsidianCliError(
          "Link and tag completion needs QuickAdd 2.31 or later.",
        );
      }
      throw error;
    }
    if (!response.ok || !response.items) {
      throw new ObsidianCliError(
        response.error ?? "QuickAdd returned no suggestions.",
      );
    }
    return response.items;
  }

  function suggestLinks(
    vault: Vault,
    signal?: AbortSignal,
  ): Promise<LinkItem[]> {
    return suggest<LinkItem>(vault, "links", signal);
  }

  function suggestTags(vault: Vault, signal?: AbortSignal): Promise<TagItem[]> {
    return suggest<TagItem>(vault, "tags", signal);
  }
  return { suggestLinks, suggestTags };
}
