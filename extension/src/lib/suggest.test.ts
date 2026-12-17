import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createObsidianCli } from "./obsidianCli.ts";
import { createSuggestions } from "./suggest.ts";
import { vaultAt } from "./vaults.ts";

describe("suggestTags", () => {
  const vault = vaultAt("/Users/me/notes");
  function tags(stdout: string) {
    const cli = createObsidianCli(
      () => process.execPath,
      async () => ({ stdout }),
    );
    return createSuggestions(cli).suggestTags(vault);
  }
  it("says which QuickAdd it needs when the CLI lacks quickadd:suggest", async () => {
    await assert.rejects(
      tags(
        'Error: Command "quickadd:suggest" not found. It may require a plugin to be enabled.\n',
      ),
      { message: "Link and tag completion needs QuickAdd 2.31 or later." },
    );
  });
  it("passes other CLI errors through unchanged", async () => {
    await assert.rejects(tags("Vault not found.\n"), {
      message: "Vault not found.",
    });
  });
});

it("bounds both picker requests and forwards the picker signal", async () => {
  const { signal } = new AbortController();
  const calls: { timeout: number; signal?: AbortSignal }[] = [];
  const suggestions = createSuggestions(
    createObsidianCli(
      () => process.execPath,
      async (_, _args, options) => {
        calls.push(options);
        return { stdout: '{"ok":true,"items":[]}' };
      },
    ),
  );
  const vault = vaultAt("/notes");
  await suggestions.suggestLinks(vault, signal);
  await suggestions.suggestTags(vault, signal);
  assert.deepEqual(
    calls.map((c) => c.timeout),
    [20_000, 20_000],
  );
  for (const call of calls) assert.equal(call.signal, signal);
});
