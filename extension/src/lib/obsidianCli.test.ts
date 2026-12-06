import { beforeEach, describe, expect, it, vi } from "vitest";
import { prepareVault, runChoice } from "./obsidianCli";
import { vaultAt } from "./vaults";

const prefs = vi.hoisted(() => ({ cliPath: "/nonexistent/obsidian" }));
const cli = vi.hoisted(() => ({
  stdout: "",
  args: [] as string[],
  /** Set to make the CLI exit nonzero with this output. */
  failure: undefined as { stdout?: string; stderr?: string } | undefined,
}));

vi.mock("@raycast/api", () => ({ getPreferenceValues: () => prefs }));

vi.mock("node:child_process", () => ({
  execFile: (file: string, ...rest: unknown[]) => {
    const callback = rest.at(-1) as (error: Error | null, out?: object) => void;
    if (file === "open")
      callback(new Error("No application knows how to open the URL"));
    else if (cli.failure)
      callback(Object.assign(new Error("Command failed"), cli.failure));
    else {
      cli.args = rest[0] as string[];
      callback(null, { stdout: cli.stdout });
    }
  },
}));

beforeEach(() => {
  cli.stdout = "";
  cli.args = [];
  cli.failure = undefined;
});

describe("runChoice", () => {
  const vault = vaultAt("/Users/me/notes");

  it("names the current note only when the caller picked one", async () => {
    prefs.cliPath = process.execPath;
    cli.stdout = '{"ok":true}';
    await runChoice(vault, "inbox", { current: "none" });
    expect(cli.args).toContain("current=none");
    await runChoice(vault, "inbox");
    expect(cli.args.some((arg) => arg.startsWith("current"))).toBe(false);
  });
});

describe("a run the CLI could not deliver", () => {
  const vault = vaultAt("/Users/me/notes");

  it("says Obsidian is not running when the CLI finds no Obsidian", async () => {
    prefs.cliPath = process.execPath;
    cli.failure = {
      stderr:
        "The CLI is unable to find Obsidian. Please make sure Obsidian is running and try again.\n",
    };
    await expect(runChoice(vault, "inbox")).rejects.toThrow(
      /^Obsidian is not running\.$/,
    );
  });

  it("names QuickAdd when the vault has no handler for the command", async () => {
    prefs.cliPath = process.execPath;
    cli.stdout =
      'Error: Command "quickadd:run" not found. It may require a plugin to be enabled.\n';
    await expect(runChoice(vault, "inbox")).rejects.toThrow(
      /^QuickAdd did not answer in notes\. It may still be loading, or it may need an update\.$/,
    );
  });

  it("returns QuickAdd's own answer from a run that exited nonzero", async () => {
    prefs.cliPath = process.execPath;
    cli.failure = { stdout: '{"ok":false,"error":"Choice inbox not found"}\n' };
    await expect(runChoice(vault, "inbox")).resolves.toEqual({
      ok: false,
      error: "Choice inbox not found",
    });
  });
});

describe("prepareVault", () => {
  const vault = vaultAt("/Users/me/notes");

  it("says Obsidian is missing on a Mac with no vault list", async () => {
    await expect(prepareVault(vault, undefined)).resolves.toEqual({
      ok: false,
      message: expect.stringContaining("Obsidian has not been set up"),
    });
  });

  it("reports a CLI path preference that points nowhere instead of throwing", async () => {
    prefs.cliPath = "/nonexistent/obsidian";
    await expect(
      prepareVault(vault, {
        cliEnabled: true,
        vaults: [{ path: vault.path, open: true }],
      }),
    ).resolves.toEqual({
      ok: false,
      message: expect.stringContaining("Obsidian CLI not found"),
    });
  });

  it("reports a vault that macOS cannot open instead of throwing", async () => {
    prefs.cliPath = process.execPath;
    await expect(
      prepareVault(vault, {
        cliEnabled: true,
        vaults: [{ path: vault.path, open: false }],
      }),
    ).resolves.toEqual({
      ok: false,
      message: "No application knows how to open the URL",
    });
  });
});
