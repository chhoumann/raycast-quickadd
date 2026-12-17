import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { CurrentNote } from "./current-note.ts";
import type { InteractiveSession } from "./interactive.ts";
import type {
  ChoiceRef,
  InteractiveResponse,
  ListResponse,
  RunResponse,
} from "./types.ts";
import {
  OBSIDIAN_MISSING,
  OPEN_TIMEOUT_MS,
  type Readiness,
  type RegistryResult,
  type Vault,
  ensureVaultReady,
} from "./vaults.ts";

const execFileAsync = promisify(execFile);

const CLI_CANDIDATES = [
  "/opt/homebrew/bin/obsidian",
  "/usr/local/bin/obsidian",
  "/Applications/Obsidian.app/Contents/MacOS/obsidian-cli",
  `${homedir()}/Applications/Obsidian.app/Contents/MacOS/obsidian-cli`,
];

/** Raised for transport-level failures (CLI missing, Obsidian/vault unreachable). */
export class ObsidianCliError extends Error {}

/** The vault answered but has no such command: QuickAdd is off, still loading, or too old for it. */
export class CommandMissingError extends ObsidianCliError {}

/** Turns the CLI's own plain-text failures into something a user can act on. */
function transportError(vault: Vault, output: string): ObsidianCliError {
  if (output.includes("unable to find Obsidian")) {
    return new ObsidianCliError("Obsidian is not running.");
  }
  if (/^Error: Command "[^"]+" not found/.test(output)) {
    return new CommandMissingError(
      `QuickAdd did not answer in ${vault.name}. It may still be loading, or it may need an update.`,
    );
  }
  if (output === "Vault not found.") return new ObsidianCliError(output);
  return new ObsidianCliError(
    "Obsidian CLI failed. Check that Obsidian is running and try again.",
  );
}

function resolveCliPath(cliPath?: string): string {
  const candidates = cliPath?.trim() ? [cliPath.trim()] : CLI_CANDIDATES;
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // try next candidate
    }
  }
  throw new ObsidianCliError(
    "Obsidian CLI not found. Enable it in Obsidian (Settings → General → Command line interface) or set its path in the extension preferences.",
  );
}

interface RunOptions {
  signal?: AbortSignal;
  /** Allow interactive prompts inside Obsidian instead of failing headlessly. */
  ui?: boolean;
  /** Values may be arrays (multi-select variables); passed verbatim via vars JSON. */
  vars?: Record<string, unknown>;
  current?: CurrentNote;
}

function runParams(options: RunOptions): Record<string, string | undefined> {
  return {
    vars:
      options.vars && Object.keys(options.vars).length > 0
        ? JSON.stringify(options.vars)
        : undefined,
    ui: options.ui ? "" : undefined,
    current: options.current,
    // Verified outcome (QuickAdd >= 2.14): honest failures + created file
    // path for Template/Capture. Older versions ignore the flag.
    verify: "",
  };
}

type Exec = (
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer?: number; signal?: AbortSignal },
) => Promise<{ stdout: string }>;

interface InvokeOptions {
  timeout?: number;
  signal?: AbortSignal;
  cli?: string;
}

export function createObsidianCli(
  getCliPath: () => string | undefined,
  exec: Exec = execFileAsync,
) {
  // Read-only calls and interactive startup should answer within the same
  // budget as opening the vault. A full run can wait on UI, AI or network.
  async function invoke(
    vault: Vault,
    command: string,
    params: Record<string, string | undefined>,
    {
      timeout = OPEN_TIMEOUT_MS,
      signal,
      cli = resolveCliPath(getCliPath()),
    }: InvokeOptions,
  ): Promise<string> {
    signal?.throwIfAborted();
    const args = [`vault=${vault.name}`, command];
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue;
      // execFile passes each entry as one argv element, so no shell quoting is
      // needed even for values with spaces/newlines.
      args.push(value === "" ? key : `${key}=${value}`);
    }

    try {
      const { stdout } = await exec(cli, args, {
        timeout,
        signal,
        maxBuffer: 16 * 1024 * 1024,
      });
      return stdout.trim();
    } catch (error) {
      signal?.throwIfAborted();
      // A nonzero exit can still carry QuickAdd’s JSON on stdout.
      // Never forward execFile’s message, which includes the entire command.
      const failed = error as { stdout?: string; stderr?: string };
      const output = failed.stdout?.trim();
      if (output) return output;
      throw transportError(vault, failed.stderr ?? "");
    }
  }

  async function invokeQuickAdd<T extends { ok: boolean; error?: string }>(
    vault: Vault,
    command: string,
    params: Record<string, string | undefined>,
    options: InvokeOptions & { captureValue?: unknown },
  ): Promise<T> {
    const output = await invoke(vault, command, params, options);
    const { captureValue } = options;
    let response: T;
    try {
      response = JSON.parse(output);
    } catch {
      throw transportError(vault, output);
    }
    if (
      typeof response?.ok !== "boolean" ||
      (response.error != null && typeof response.error !== "string")
    )
      throw transportError(vault, output);
    if (
      response.error &&
      (response.error.includes("vars=") ||
        (typeof captureValue === "string" &&
          captureValue &&
          response.error.includes(captureValue)))
    ) {
      response.error = "QuickAdd rejected the input.";
    }
    return response;
  }

  async function prepareVault(
    vault: Vault,
    registry: RegistryResult,
    signal?: AbortSignal,
  ): Promise<Readiness> {
    if (!registry) return { ok: false, message: OBSIDIAN_MISSING };
    if ("error" in registry) return { ok: false, message: registry.error };
    // Callers render a failed Readiness; a rejection would leave them loading.
    try {
      const cli = resolveCliPath(getCliPath());
      return await ensureVaultReady(vault, {
        registry,
        open: async (timeout) => {
          signal?.throwIfAborted();
          await exec("open", ["-g", obsidianOpenUrl(vault)], {
            timeout,
            signal,
          });
        },
        path: (timeout) =>
          invoke(vault, "vault", { info: "path" }, { cli, timeout, signal }),
        list: (timeout) =>
          invokeQuickAdd<ListResponse>(
            vault,
            "quickadd:list",
            {},
            { cli, timeout, signal },
          ),
        quickAddEnabled: async (timeout) => {
          const output = await invoke(
            vault,
            "plugins:enabled",
            { filter: "community", format: "json" },
            { cli, timeout, signal },
          );
          return (JSON.parse(output) as { id: string }[]).some(
            ({ id }) => id === "quickadd",
          );
        },
        sleep: (ms) => sleep(ms, undefined, { signal }),
        now: () => Math.floor(performance.now()),
      });
    } catch (error) {
      signal?.throwIfAborted();
      return {
        ok: false,
        message:
          error instanceof ObsidianCliError
            ? error.message
            : "Could not open the vault. Open it in Obsidian and try again.",
      };
    }
  }

  async function startInteractive(
    vault: Vault,
    choiceId: string,
    options: {
      vars?: Record<string, string>;
      current?: CurrentNote;
      signal?: AbortSignal;
    } = {},
  ): Promise<{ session: InteractiveSession; choice: ChoiceRef }> {
    const { vars, current } = options;
    const response = await invokeQuickAdd<InteractiveResponse>(
      vault,
      "quickadd:interactive",
      { id: choiceId, vars: vars && JSON.stringify(vars), current },
      { captureValue: vars?.value, signal: options.signal },
    );
    const { port, sessionId, token, choice } = response;
    if (!response.ok || !port || !sessionId || !token || !choice) {
      throw new ObsidianCliError(
        response.error ??
          "Interactive run could not be started (needs QuickAdd with the interactive bridge).",
      );
    }
    return {
      session: { host: response.host ?? "127.0.0.1", port, sessionId, token },
      choice,
    };
  }

  async function runChoice(
    vault: Vault,
    choiceId: string,
    options: RunOptions = {},
  ): Promise<RunResponse> {
    return invokeQuickAdd<RunResponse>(
      vault,
      "quickadd:run",
      {
        id: choiceId,
        ...runParams(options),
      },
      {
        captureValue: options.vars?.value,
        signal: options.signal,
        timeout: 10 * 60 * 1000,
      },
    );
  }

  return { invokeQuickAdd, prepareVault, startInteractive, runChoice };
}

export function obsidianOpenUrl(
  vault: Vault,
  vaultRelativePath?: string,
): string {
  const url = `obsidian://open?vault=${encodeURIComponent(vault.name)}`;
  return vaultRelativePath
    ? `${url}&file=${encodeURIComponent(vaultRelativePath)}`
    : url;
}
