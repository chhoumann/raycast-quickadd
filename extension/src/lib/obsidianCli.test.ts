import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createObsidianCli } from "./obsidianCli.ts";
import { vaultAt } from "./vaults.ts";

const vault = vaultAt("/Users/me/notes");
const registry = {
  cliEnabled: true,
  vaults: [{ path: vault.path, open: true }],
};
const cliPath = () => process.execPath;

describe("runChoice", () => {
  it("names the current note only when the caller picked one", async () => {
    const calls: string[][] = [];
    const { runChoice } = createObsidianCli(cliPath, async (_, args) => {
      calls.push(args);
      return { stdout: '{"ok":true}' };
    });
    await runChoice(vault, "inbox", { current: "none" });
    assert.ok(calls[0].includes("current=none"));
    await runChoice(vault, "inbox");
    assert.ok(!calls[1].some((arg) => arg.startsWith("current")));
  });
});

describe("a run the CLI could not deliver", () => {
  it("says Obsidian is not running when the CLI finds no Obsidian", async () => {
    const { runChoice } = createObsidianCli(cliPath, async () => {
      throw {
        stderr:
          "The CLI is unable to find Obsidian. Please make sure Obsidian is running and try again.\n",
      };
    });
    await assert.rejects(runChoice(vault, "inbox"), {
      message: "Obsidian is not running.",
    });
  });

  it("names QuickAdd when the vault has no handler for the command", async () => {
    const { runChoice } = createObsidianCli(cliPath, async () => ({
      stdout:
        'Error: Command "quickadd:run" not found. It may require a plugin to be enabled.\n',
    }));
    await assert.rejects(runChoice(vault, "inbox"), {
      message:
        "QuickAdd did not answer in notes. It may still be loading, or it may need an update.",
    });
  });

  it("returns QuickAdd's own answer from a run that exited nonzero", async () => {
    const { runChoice } = createObsidianCli(cliPath, async () => {
      throw { stdout: '{"ok":false,"error":"Choice inbox not found"}\n' };
    });
    assert.deepEqual(await runChoice(vault, "inbox"), {
      ok: false,
      error: "Choice inbox not found",
    });
  });
});

describe("prepareVault", () => {
  it("says Obsidian is missing on a Mac with no vault list", async () => {
    const { prepareVault } = createObsidianCli(cliPath);
    const result = await prepareVault(vault, undefined);
    assert.equal(result.ok, false);
    assert.match(result.message, /Obsidian has not been set up/);
  });
  it("reports a CLI path preference that points nowhere instead of throwing", async () => {
    const { prepareVault } = createObsidianCli(() => "/nonexistent/obsidian");
    const result = await prepareVault(vault, registry);
    assert.equal(result.ok, false);
    assert.match(result.message, /Obsidian CLI not found/);
  });
  it("reports a vault that macOS cannot open instead of throwing", async () => {
    const { prepareVault } = createObsidianCli(cliPath, async () => {
      throw new Error("No application knows how to open the URL");
    });
    const result = await prepareVault(vault, {
      ...registry,
      vaults: [{ path: vault.path, open: false }],
    });
    assert.deepEqual(result, {
      ok: false,
      message: "Could not open the vault. Open it in Obsidian and try again.",
    });
  });
});

describe("private CLI failures", () => {
  for (const channel of ["message", "stdout", "stderr"]) {
    it(`never echoes capture arguments from ${channel}`, async () => {
      const { runChoice } = createObsidianCli(cliPath, async (_, args) => {
        const command = "Command failed: obsidian " + args.join(" ");
        throw Object.assign(new Error(command), { [channel]: command });
      });
      await assert.rejects(
        runChoice(vault, "inbox", { vars: { value: "private text" } }),
        {
          message:
            "Obsidian CLI failed. Check that Obsidian is running and try again.",
        },
      );
    });
  }
  it("does not mistake an echoed JSON argument for a QuickAdd response", async () => {
    const { runChoice } = createObsidianCli(cliPath, async () => ({
      stdout: '{"error":"private text"}',
    }));
    await assert.rejects(
      runChoice(vault, "inbox", { vars: { value: "private text" } }),
      /Obsidian CLI failed/,
    );
  });
  it("keeps a nonzero quickadd:list error instead of polling again", async () => {
    const { prepareVault } = createObsidianCli(cliPath, async (_, args) => {
      if (args[1] === "vault") return { stdout: vault.path };
      if (args[1] === "quickadd:list")
        throw { stdout: '{"ok":false,"error":"Settings unreadable"}' };
      return { stdout: "[]" };
    });
    assert.deepEqual(await prepareVault(vault, registry), {
      ok: false,
      message:
        "QuickAdd could not list the choices in notes: Settings unreadable",
    });
  });
});
it("removes capture text echoed by a QuickAdd error", async () => {
  const { runChoice } = createObsidianCli(cliPath, async () => {
    throw { stdout: '{"ok":false,"error":"Invalid input: private text"}' };
  });
  const result = await runChoice(vault, "inbox", {
    vars: { value: "private text" },
  });
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.error ?? "", /private text/);
});
