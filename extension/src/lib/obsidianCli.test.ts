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

it("shares the CLI buffer, deadline and cancellation across readiness probes", async () => {
  const { signal } = new AbortController();
  const calls: {
    args: string[];
    options: { timeout: number; signal?: AbortSignal; maxBuffer?: number };
  }[] = [];
  const cli = createObsidianCli(cliPath, async (_, args, options) => {
    calls.push({ args, options });
    return {
      stdout:
        args[1] === "vault"
          ? vault.path
          : args[1] === "quickadd:list"
            ? "Command missing"
            : "[]",
    };
  });
  const result = await cli.prepareVault(vault, registry, signal);
  assert.equal(result.ok, false);
  assert.match(result.message, /not enabled/);
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      ["vault=notes", "vault", "info=path"],
      ["vault=notes", "quickadd:list"],
      ["vault=notes", "plugins:enabled", "filter=community", "format=json"],
    ],
  );
  let budget = 20_000;
  for (const { args, options } of calls) {
    assert.equal(options.signal, signal, args[1] + " probe cannot be aborted");
    assert.equal(options.maxBuffer, 16 * 1024 * 1024);
    assert.ok(options.timeout > 0 && options.timeout <= budget);
    budget = options.timeout;
  }
});

it("limits interactive startup to the readiness budget and keeps the long macro timeout", async () => {
  const { signal } = new AbortController();
  const calls: { timeout: number; signal?: AbortSignal }[] = [];
  const cli = createObsidianCli(cliPath, async (_, _args, options) => {
    calls.push(options);
    return {
      stdout: '{"ok":true,"port":1,"sessionId":"s","token":"t","choice":{}}',
    };
  });
  await cli.startInteractive(vault, "inbox", { signal });
  await cli.runChoice(vault, "macro");
  assert.deepEqual(
    calls.map((c) => c.timeout),
    [20_000, 600_000],
  );
  assert.equal(calls[0].signal, signal);
});

it("opens the encoded vault in the background and stops polling on abort", async () => {
  const owner = new AbortController();
  const closed = vaultAt("/notes & drafts");
  const calls: unknown[] = [];
  const cli = createObsidianCli(cliPath, async (file, args, options) => {
    calls.push([file, ...args, options.signal]);
    setImmediate(() => owner.abort());
    return { stdout: "" };
  });
  await assert.rejects(
    cli.prepareVault(
      closed,
      { cliEnabled: true, vaults: [{ path: closed.path, open: false }] },
      owner.signal,
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(calls, [
    ["open", "-g", "obsidian://open?vault=notes%20%26%20drafts", owner.signal],
  ]);
});
