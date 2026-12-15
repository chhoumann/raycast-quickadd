import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { ChoiceSummary, ListResponse } from "./types.ts";

/** `name` is what the CLI's `vault=` and `obsidian://` URIs address the vault by. */
export interface Vault {
  path: string;
  name: string;
}

export interface Registry {
  cliEnabled: boolean;
  vaults: { path: string; open: boolean }[];
}

export function vaultAt(path: string): Vault {
  const trimmed = path.replace(/\/+$/, "");
  return { path: trimmed, name: basename(trimmed) };
}

export const OBSIDIAN_MISSING =
  "Obsidian has not been set up on this Mac. Install Obsidian, open your vault in it, and enable QuickAdd.";

export type RegistryResult = Registry | { error: string } | undefined;

/** Obsidian's vault list, or undefined when Obsidian has never run here. */
export function readRegistry(
  file = join(homedir(), "Library/Application Support/obsidian/obsidian.json"),
): RegistryResult {
  const unreadable = {
    error:
      "Could not read Obsidian’s vault list. Reopen Obsidian and try again.",
  };
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      return unreadable;
    const { vaults: entries = {} } = raw;
    if (!entries || typeof entries !== "object" || Array.isArray(entries))
      return unreadable;
    const vaults: Registry["vaults"] = [];
    for (const entry of Object.values(entries) as {
      path?: unknown;
      open?: unknown;
    }[]) {
      if (typeof entry?.path !== "string" || !entry.path) return unreadable;
      vaults.push({
        path: vaultAt(entry.path).path,
        open: entry.open === true,
      });
    }
    return { cliEnabled: raw.cli === true, vaults };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? undefined
      : unreadable;
  }
}

function hasQuickAdd(vaultPath: string): boolean {
  const config = join(vaultPath, ".obsidian");
  if (!existsSync(join(config, "plugins/quickadd/manifest.json"))) return false;
  try {
    const enabled: unknown = JSON.parse(
      readFileSync(join(config, "community-plugins.json"), "utf8"),
    );
    return Array.isArray(enabled) && enabled.includes("quickadd");
  } catch {
    return false;
  }
}

export function vaultsWithQuickAdd(registry: Registry): Vault[] {
  return registry.vaults
    .filter(({ path }) => hasQuickAdd(path))
    .map(({ path }) => vaultAt(path));
}

export function sameNameConflict(vault: Vault, registry: Registry): boolean {
  return registry.vaults.some(
    ({ path }) => path !== vault.path && basename(path) === vault.name,
  );
}

export const NO_QUICKADD_VAULT =
  "No vault has QuickAdd enabled. Install QuickAdd in Obsidian under Settings → Community plugins.";

export function chooseVault(
  preferredPath: string | undefined,
  registry: Registry,
):
  | { kind: "vault"; vault: Vault }
  | { kind: "pick"; vaults: Vault[] }
  | { kind: "none" } {
  if (preferredPath) return { kind: "vault", vault: vaultAt(preferredPath) };
  const vaults = vaultsWithQuickAdd(registry);
  if (vaults.length === 0) return { kind: "none" };
  return vaults.length === 1
    ? { kind: "vault", vault: vaults[0] }
    : { kind: "pick", vaults };
}

export interface ReadyDeps {
  registry: Registry;
  open: (url: string, timeout: number) => Promise<void>;
  /** The CLI's stdout, or "" when it fails (Obsidian still starting). */
  runCli: (args: string[], timeout: number) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export type Readiness =
  | { ok: true; opened: boolean; choices: ChoiceSummary[] }
  | { ok: false; message: string };

const POLL_MS = 500;
const OPEN_TIMEOUT_MS = 20_000;

/**
 * The vault's choices, or how far it got: not answering as itself, answering
 * without QuickAdd, or QuickAdd answering with an error of its own.
 */
type Probe = ChoiceSummary[] | "closed" | "silent" | { error: string };

/**
 * Makes sure commands sent to `vault.name` reach this vault and its QuickAdd.
 * Obsidian addresses a vault by name, so the vault must answer with its own
 * path before anything is asked of QuickAdd.
 */
export async function ensureVaultReady(
  vault: Vault,
  deps: ReadyDeps,
): Promise<Readiness> {
  if (!deps.registry.cliEnabled) {
    return {
      ok: false,
      message:
        "Turn on Obsidian's command line interface (Settings → General → Command line interface), then restart Obsidian.",
    };
  }
  if (sameNameConflict(vault, deps.registry)) {
    return {
      ok: false,
      message: `Another vault is also named ${vault.name}, and Obsidian addresses vaults by name. Rename one of the vault folders.`,
    };
  }
  const entry = deps.registry.vaults.find(({ path }) => path === vault.path);
  if (!entry) {
    return {
      ok: false,
      message: `Obsidian does not know ${vault.path}. Open it once with Open folder as vault.`,
    };
  }

  const deadline = deps.now() + OPEN_TIMEOUT_MS;
  const remaining = () => deadline - deps.now();
  const cli = (...args: string[]) => {
    const timeout = remaining();
    return timeout > 0
      ? deps.runCli([`vault=${vault.name}`, ...args], timeout)
      : "";
  };
  const probe = async (): Promise<Probe> => {
    const path = (await cli("vault", "info=path")).trim();
    if (vaultAt(path).path !== vault.path) return "closed";
    try {
      const list = JSON.parse(await cli("quickadd:list")) as ListResponse;
      if (list.ok === true) return list.choices ?? [];
      return { error: list.error ?? "no reason given" };
    } catch {
      // Not JSON: Obsidian's "command not found", or nothing at all.
      return "silent";
    }
  };
  /** False only when Obsidian says so. No answer means the vault is still loading. */
  const quickAddEnabled = async () => {
    try {
      const enabled = JSON.parse(
        await cli("plugins:enabled", "filter=community", "format=json"),
      ) as { id: string }[];
      return enabled.some(({ id }) => id === "quickadd");
    } catch {
      return true;
    }
  };

  let opened = false;
  let state: Probe = entry.open ? await probe() : "closed";
  while (remaining() > 0) {
    if (Array.isArray(state)) return { ok: true, opened, choices: state };
    if (typeof state === "object") {
      return {
        ok: false,
        message: `QuickAdd could not list the choices in ${vault.name}: ${state.error}`,
      };
    }
    if (state === "silent" && !(await quickAddEnabled())) {
      return {
        ok: false,
        message: `QuickAdd is not enabled in ${vault.name}. Turn it on in Obsidian under Settings → Community plugins.`,
      };
    }
    if (state === "closed" && !opened) {
      const timeout = remaining();
      if (timeout <= 0) break;
      await deps.open(
        `obsidian://open?vault=${encodeURIComponent(vault.name)}`,
        timeout,
      );
      opened = true;
    }
    const delay = Math.min(POLL_MS, remaining());
    if (delay <= 0) break;
    await deps.sleep(delay);
    if (remaining() <= 0) break;
    state = await probe();
  }
  return {
    ok: false,
    message:
      state === "closed"
        ? `Obsidian did not open ${vault.name} within 20 seconds. Open the vault in Obsidian, then try again.`
        : `QuickAdd did not answer in ${vault.name} within 20 seconds. Update QuickAdd in Obsidian, then try again.`,
  };
}
