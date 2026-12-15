import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { promisify } from "node:util";
import type { CurrentNote } from "./current-note.ts";
import type { InteractiveSession } from "./interactive.ts";
import type { ChoiceRef, InteractiveResponse, RunResponse } from "./types.ts";
import {
  OBSIDIAN_MISSING,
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
  options: { timeout: number; maxBuffer?: number },
) => Promise<{ stdout: string }>;

export function createObsidianCli(
  getCliPath: () => string | undefined,
  exec: Exec = execFileAsync,
) {
  /**
   * Invoke an Obsidian CLI command and parse QuickAdd's JSON envelope.
   *
   * Plugin-level failures come back as JSON `{ok:false, error}` (returned as-is
   * for the caller to handle). Transport failures ("Vault not found.", Obsidian
   * not running) are plain text and are thrown as ObsidianCliError.
   */
  async function invoke<T extends { ok: boolean; error?: string }>(
    vault: Vault,
    command: string,
    params: Record<string, string | undefined>,
    captureValue?: unknown,
  ): Promise<T> {
    const cli = resolveCliPath(getCliPath());
    const args = [`vault=${vault.name}`, command];
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue;
      // execFile passes each entry as one argv element, so no shell quoting is
      // needed even for values with spaces/newlines.
      args.push(value === "" ? key : `${key}=${value}`);
    }

    let output: string;
    try {
      const { stdout } = await exec(cli, args, {
        timeout: 10 * 60 * 1000, // macros can run long (AI, network)
        maxBuffer: 16 * 1024 * 1024,
      });
      output = stdout.trim();
    } catch (error) {
      // A nonzero exit can still carry QuickAdd’s JSON on stdout.
      // Never forward execFile’s message, which includes the entire command.
      const failed = error as { stdout?: string; stderr?: string };
      output = failed.stdout?.trim() ?? "";
      if (!output) throw transportError(vault, failed.stderr ?? "");
    }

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
  ): Promise<Readiness> {
    if (!registry) return { ok: false, message: OBSIDIAN_MISSING };
    if ("error" in registry) return { ok: false, message: registry.error };
    // Callers render a failed Readiness; a rejection would leave them loading.
    try {
      const cli = resolveCliPath(getCliPath());
      return await ensureVaultReady(vault, {
        registry,
        open: async (url, timeout) => {
          await exec("open", ["-g", url], { timeout });
        },
        runCli: async (args, timeout) => {
          try {
            return (await exec(cli, args, { timeout })).stdout;
          } catch (error) {
            return (error as { stdout?: string }).stdout ?? "";
          }
        },
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: () => Math.floor(performance.now()),
      });
    } catch (error) {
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
    options: { vars?: Record<string, string>; current?: CurrentNote } = {},
  ): Promise<{ session: InteractiveSession; choice: ChoiceRef }> {
    const { vars, current } = options;
    const response = await invoke<InteractiveResponse>(
      vault,
      "quickadd:interactive",
      { id: choiceId, vars: vars && JSON.stringify(vars), current },
      vars?.value,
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
    return invoke<RunResponse>(
      vault,
      "quickadd:run",
      {
        id: choiceId,
        ...runParams(options),
      },
      options.vars?.value,
    );
  }

  return { invoke, prepareVault, startInteractive, runChoice };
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
