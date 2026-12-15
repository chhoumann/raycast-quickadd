import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { type TestContext, describe, it } from "node:test";
import {
  type ReadyDeps,
  type Registry,
  chooseVault,
  ensureVaultReady,
  readRegistry,
  sameNameConflict,
  vaultAt,
  vaultsWithQuickAdd,
} from "./vaults.ts";

function tempDir(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "quickadd-vaults-"));
  t.after(() => rmSync(path, { recursive: true }));
  return path;
}

function writeJson(path: string, value: unknown) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

describe("readRegistry", () => {
  for (const raw of ["{", "null", '{"vaults":{"bad":{"path":5}}}']) {
    it(`reports an unreadable vault list for ${raw}`, (t) => {
      const file = join(tempDir(t), "obsidian.json");
      writeFileSync(file, raw);
      assert.deepEqual(readRegistry(file), {
        error:
          "Could not read Obsidian’s vault list. Reopen Obsidian and try again.",
      });
    });
  }

  it("reads the CLI switch and each vault's path and open state", (t) => {
    const file = join(tempDir(t), "obsidian.json");
    writeJson(file, {
      vaults: {
        a: { path: "/Users/me/notes/", ts: 1, open: true },
        b: { path: "/Users/me/work", ts: 2 },
      },
      cli: true,
    });
    assert.deepEqual(readRegistry(file), {
      cliEnabled: true,
      vaults: [
        { path: "/Users/me/notes", open: true },
        { path: "/Users/me/work", open: false },
      ],
    });
  });

  it("treats a registry without the cli flag as CLI off", (t) => {
    const file = join(tempDir(t), "obsidian.json");
    writeJson(file, { vaults: {} });
    assert.deepEqual(readRegistry(file), { cliEnabled: false, vaults: [] });
  });

  it("has no registry on a Mac where Obsidian never ran", (t) => {
    assert.equal(readRegistry(join(tempDir(t), "obsidian.json")), undefined);
  });
});

describe("vaultsWithQuickAdd", () => {
  it("keeps only vaults where QuickAdd is installed and enabled", (t) => {
    const root = tempDir(t);
    const vault = (name: string, installed: boolean, enabled: string[]) => {
      const path = join(root, name);
      mkdirSync(join(path, ".obsidian"), { recursive: true });
      if (installed) {
        writeJson(join(path, ".obsidian/plugins/quickadd/manifest.json"), {
          id: "quickadd",
        });
      }
      writeJson(join(path, ".obsidian/community-plugins.json"), enabled);
      return { path, open: false };
    };
    const registry: Registry = {
      cliEnabled: true,
      vaults: [
        vault("ready", true, ["dataview", "quickadd"]),
        vault("disabled", true, ["dataview"]),
        vault("missing", false, ["quickadd"]),
      ],
    };
    assert.deepEqual(vaultsWithQuickAdd(registry), [
      { path: join(root, "ready"), name: "ready" },
    ]);
  });
});

describe("sameNameConflict", () => {
  const registry = (...paths: string[]): Registry => ({
    cliEnabled: true,
    vaults: paths.map((path) => ({ path, open: true })),
  });

  it("flags a vault that shares its name with another registered vault", () => {
    assert.equal(
      sameNameConflict(vaultAt("/a/notes"), registry("/a/notes", "/b/notes")),
      true,
    );
  });

  it("allows a vault whose name is unique", () => {
    assert.equal(
      sameNameConflict(vaultAt("/a/notes"), registry("/a/notes", "/b/work")),
      false,
    );
  });
});

describe("ensureVaultReady", () => {
  const vault = vaultAt("/Users/me/e2e-vault");
  const listed = { id: "e2e-text", name: "Capture text", currentNote: "none" };
  // What Obsidian 1.13's CLI prints for a command no plugin has registered.
  const notFound = (command: string) =>
    `Error: Command "${command}" not found. It may require a plugin to be enabled.\n`;

  /**
   * An Obsidian that starts answering as the vault after `emptyAnswers` polls,
   * and whose QuickAdd starts listing after `silentLists` more.
   */
  function obsidian({
    open,
    cliEnabled = true,
    emptyAnswers = 0,
    silentLists = 0,
    enabledPlugins = ["quickadd"],
  }: {
    open: boolean;
    cliEnabled?: boolean;
    emptyAnswers?: number;
    silentLists?: number;
    enabledPlugins?: string[];
  }) {
    let clock = 0;
    let polls = 0;
    let lists = 0;
    const opened: string[] = [];
    const deps: ReadyDeps = {
      registry: { cliEnabled, vaults: [{ path: vault.path, open }] },
      open: async (url) => {
        opened.push(url);
      },
      runCli: async ([, command]) => {
        if (command === "vault") {
          polls++;
          return polls > emptyAnswers ? `${vault.path}/\n` : "";
        }
        if (command === "plugins:enabled") {
          return JSON.stringify(enabledPlugins.map((id) => ({ id })));
        }
        lists++;
        if (lists <= silentLists) return notFound(command);
        return JSON.stringify({ ok: true, choices: [listed] });
      },
      sleep: async (ms) => {
        clock += ms;
      },
      now: () => clock,
    };
    return { deps, opened, elapsed: () => clock };
  }

  it("includes the first probe and plugin check in one 20 second deadline", async () => {
    const { deps, elapsed } = obsidian({ open: true });
    const budgets: number[] = [];
    deps.runCli = async ([, command], timeout = 10_000) => {
      budgets.push(timeout);
      await deps.sleep(Math.min(9_000, timeout));
      return command === "vault" ? vault.path : "";
    };
    const result = await ensureVaultReady(vault, deps);
    assert.equal(elapsed(), 20_000, "readiness exceeded its deadline");
    assert.deepEqual(budgets, [20_000, 11_000, 2_000]);
    assert.equal(result.ok, false);
    assert.match(result.message, /QuickAdd did not answer/);
  });
  it("budgets open and truncates the final sleep without spawning another probe", async () => {
    const { deps, elapsed } = obsidian({ open: true });
    const budgets: number[] = [];
    deps.runCli = async (_, timeout = 20_000) => {
      budgets.push(timeout);
      await deps.sleep(19_800);
      return "";
    };
    deps.open = async (_, timeout = 20_000) => {
      budgets.push(timeout);
    };
    await ensureVaultReady(vault, deps);
    assert.equal(
      elapsed(),
      20_000,
      "a final sleep or probe exceeded the deadline",
    );
    assert.deepEqual(budgets, [20_000, 200]);
  });

  it("opens nothing when Obsidian already serves the vault", async () => {
    const { deps, opened } = obsidian({ open: true });
    assert.deepEqual(await ensureVaultReady(vault, deps), {
      ok: true,
      opened: false,
      choices: [listed],
    });
    assert.deepEqual(opened, []);
  });

  it("waits for QuickAdd to load in an open vault without bringing Obsidian forward", async () => {
    const { deps, opened, elapsed } = obsidian({ open: true, silentLists: 2 });
    assert.deepEqual(await ensureVaultReady(vault, deps), {
      ok: true,
      opened: false,
      choices: [listed],
    });
    assert.deepEqual(opened, []);
    assert.equal(elapsed(), 1000);
  });

  it("opens a closed vault once and waits until QuickAdd answers", async () => {
    const { deps, opened, elapsed } = obsidian({
      open: false,
      emptyAnswers: 3,
    });
    assert.deepEqual(await ensureVaultReady(vault, deps), {
      ok: true,
      opened: true,
      choices: [listed],
    });
    assert.deepEqual(opened, ["obsidian://open?vault=e2e-vault"]);
    assert.equal(elapsed(), 2000);
  });

  it("does not trust another vault that answers to the same name", async () => {
    const { deps } = obsidian({ open: true });
    const runCli = deps.runCli;
    deps.runCli = async (args, timeout) =>
      args[1] === "vault" ? "/elsewhere/e2e-vault\n" : runCli(args, timeout);
    const result = await ensureVaultReady(vault, deps);
    assert.deepEqual(result, {
      ok: false,
      message:
        "Obsidian did not open e2e-vault within 20 seconds. Open the vault in Obsidian, then try again.",
    });
  });

  it("says at once that QuickAdd is off in a vault that answers without it", async () => {
    const { deps, opened, elapsed } = obsidian({
      open: true,
      silentLists: Infinity,
      enabledPlugins: ["dataview"],
    });
    assert.deepEqual(await ensureVaultReady(vault, deps), {
      ok: false,
      message:
        "QuickAdd is not enabled in e2e-vault. Turn it on in Obsidian under Settings → Community plugins.",
    });
    assert.deepEqual(opened, []);
    assert.equal(elapsed(), 0);
  });

  it("says QuickAdd is off once a vault it had to open answers without it", async () => {
    const { deps, opened } = obsidian({
      open: false,
      emptyAnswers: 2,
      silentLists: Infinity,
      enabledPlugins: [],
    });
    const result = await ensureVaultReady(vault, deps);
    assert.equal(result.ok, false);
    assert.ok(result.message.includes("QuickAdd is not enabled in e2e-vault"));
    assert.equal(opened.length, 1);
  });

  it("passes on QuickAdd's own error instead of waiting for a better answer", async () => {
    const { deps, opened, elapsed } = obsidian({ open: true });
    const runCli = deps.runCli;
    deps.runCli = async (args, timeout) =>
      args[1] === "quickadd:list"
        ? '{"command":"quickadd:list","ok":false,"error":"settings are unreadable"}'
        : runCli(args, timeout);
    assert.deepEqual(await ensureVaultReady(vault, deps), {
      ok: false,
      message:
        "QuickAdd could not list the choices in e2e-vault: settings are unreadable",
    });
    assert.deepEqual(opened, []);
    assert.equal(elapsed(), 0);
  });

  it("blames QuickAdd, not Obsidian, when an enabled QuickAdd never answers", async () => {
    const { deps, opened, elapsed } = obsidian({
      open: true,
      silentLists: Infinity,
    });
    assert.deepEqual(await ensureVaultReady(vault, deps), {
      ok: false,
      message:
        "QuickAdd did not answer in e2e-vault within 20 seconds. Update QuickAdd in Obsidian, then try again.",
    });
    assert.deepEqual(opened, []);
    assert.equal(elapsed(), 20_000);
  });

  it("gives up on a vault that never opens after 20 seconds", async () => {
    const { deps, opened, elapsed } = obsidian({
      open: false,
      emptyAnswers: Infinity,
    });
    assert.deepEqual(await ensureVaultReady(vault, deps), {
      ok: false,
      message:
        "Obsidian did not open e2e-vault within 20 seconds. Open the vault in Obsidian, then try again.",
    });
    assert.equal(opened.length, 1);
    assert.equal(elapsed(), 20_000);
  });

  it("refuses a vault that shares its name with another vault", async () => {
    const { deps, opened } = obsidian({ open: false });
    deps.registry.vaults.push({ path: "/elsewhere/e2e-vault", open: true });
    const result = await ensureVaultReady(vault, deps);
    assert.equal(result.ok, false);
    assert.ok(result.message.includes("Another vault is also named e2e-vault"));
    assert.deepEqual(opened, []);
  });

  it("asks for the CLI to be turned on before touching Obsidian", async () => {
    const { deps, opened } = obsidian({ open: false, cliEnabled: false });
    const result = await ensureVaultReady(vault, deps);
    assert.equal(result.ok, false);
    assert.ok(result.message.includes("Command line interface"));
    assert.deepEqual(opened, []);
  });

  it("refuses a folder Obsidian has not registered", async () => {
    const { deps, opened } = obsidian({ open: true });
    const result = await ensureVaultReady(vaultAt("/Users/me/other"), deps);
    assert.deepEqual(result, {
      ok: false,
      message:
        "Obsidian does not know /Users/me/other. Open it once with Open folder as vault.",
    });
    assert.deepEqual(opened, []);
  });
});

describe("chooseVault", () => {
  const registry: Registry = { cliEnabled: true, vaults: [] };

  it("takes the preferred vault without asking whether QuickAdd is in it", () => {
    assert.deepEqual(chooseVault("/Users/me/notes/", registry), {
      kind: "vault",
      vault: { path: "/Users/me/notes", name: "notes" },
    });
  });

  it("has nothing to offer when no registered vault has QuickAdd", () => {
    assert.deepEqual(chooseVault(undefined, registry), { kind: "none" });
  });
});
