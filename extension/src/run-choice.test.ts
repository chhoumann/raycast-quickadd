// Renders the real Run QuickAdd Choice command against a stand-in Raycast API
// and a fake Obsidian CLI, and walks the paths a user takes.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import {
  type ReactTestInstance,
  type ReactTestRenderer,
  act,
  create,
} from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RunChoiceCommand from "./run-choice";
import { NavRoot, log } from "./test/raycast-api";

vi.mock("@raycast/api", () => import("./test/raycast-api"));
vi.mock("@raycast/utils", () => import("./test/raycast-utils"));

interface FakeVault {
  path: string;
  serving: boolean;
  quickadd: "on" | "off" | "loading";
  choices: object[];
  notes: "ok" | "old";
}

const obsidian = vi.hoisted(() => ({
  vaults: new Map<string, FakeVault>(),
  calls: [] as string[],
  opened: [] as string[],
}));

const notFound = (command: string) =>
  `Error: Command "${command}" not found. It may require a plugin to be enabled.\n`;

vi.mock("node:child_process", () => ({
  execFile: (file: string, args: string[], ...rest: unknown[]) => {
    const callback = rest.at(-1) as (error: Error | null, out?: object) => void;
    if (file === "open") {
      const url = args.at(-1) ?? "";
      obsidian.opened.push(url);
      const name = decodeURIComponent(url.split("vault=")[1] ?? "");
      const vault = obsidian.vaults.get(name);
      if (vault) vault.serving = true;
      callback(null, { stdout: "" });
      return;
    }
    const name = args[0].replace("vault=", "");
    const command = args[1];
    obsidian.calls.push(args.slice(1).join(" "));
    const vault = obsidian.vaults.get(name);
    const answer = (): string => {
      if (!vault) return "Vault not found.\n";
      if (!vault.serving) return notFound(command);
      if (command === "vault") return `${vault.path}\n`;
      if (command === "plugins:enabled") {
        return JSON.stringify(
          vault.quickadd === "off" ? [] : [{ id: "quickadd" }],
        );
      }
      if (vault.quickadd !== "on") return notFound(command);
      if (command === "quickadd:list") {
        return JSON.stringify({ ok: true, choices: vault.choices });
      }
      if (command === "quickadd:suggest") {
        return vault.notes === "old"
          ? notFound(command)
          : JSON.stringify({
              ok: true,
              items: [{ text: "Plan", path: "Projects/Plan.md" }],
            });
      }
      if (command === "quickadd:interactive") {
        return JSON.stringify({
          ok: true,
          host: "127.0.0.1",
          port: 1,
          sessionId: "s",
          token: "t",
          choice: { id: "x", name: "x", type: "Capture" },
        });
      }
      return notFound(command);
    };
    // The real CLI takes about 7 ms to answer.
    const stdout = answer();
    setTimeout(() => callback(null, { stdout }), 5);
  },
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const choice = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  type: "Capture",
  command: false,
  path: name,
  runnable: true,
  currentNote: "none",
  ...extra,
});

let home: string;
let tree: ReactTestRenderer;

function registerVault(
  name: string,
  {
    open = true,
    quickadd = "on" as FakeVault["quickadd"],
    installed = true,
  } = {},
) {
  const path = join(home, "vaults", name);
  mkdirSync(join(path, ".obsidian/plugins/quickadd"), { recursive: true });
  if (installed) {
    writeFileSync(join(path, ".obsidian/plugins/quickadd/manifest.json"), "{}");
    writeFileSync(
      join(path, ".obsidian/community-plugins.json"),
      JSON.stringify(["quickadd"]),
    );
  }
  obsidian.vaults.set(name, {
    path,
    serving: open,
    quickadd,
    choices: [choice("inbox", "Inbox"), choice("book", "Add Book")],
    notes: "ok",
  });
  writeRegistry();
  return obsidian.vaults.get(name)!;
}

function writeRegistry(cli = true) {
  const dir = join(home, "Library/Application Support/obsidian");
  mkdirSync(dir, { recursive: true });
  const vaults = Object.fromEntries(
    [...obsidian.vaults.values()].map((vault, index) => [
      `id${index}`,
      { path: vault.path, open: vault.serving },
    ]),
  );
  writeFileSync(join(dir, "obsidian.json"), JSON.stringify({ cli, vaults }));
}

async function settle(ms = 80) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function launch(launchContext: object = {}) {
  await act(async () => {
    tree = create(
      createElement(
        NavRoot,
        null,
        createElement(RunChoiceCommand, {
          launchContext,
          arguments: {},
        } as never),
      ),
    );
  });
  await settle();
}

/** The view on top of the navigation stack. */
function view(): ReactTestInstance {
  const layers = tree.root.findAll(
    (node) =>
      (node.type as unknown) === "Hidden" && node.props.hidden === false,
  );
  return layers.at(-1)!;
}

const all = (type: string) =>
  view().findAll((node) => (node.type as unknown) === type);
const titles = (type: string) => all(type).map((node) => node.props.title);
const frame = () => all("List")[0] ?? all("Form")[0] ?? all("Detail")[0];

/** The action titles of the empty view, or of the list item with this title. */
function actions(item?: string): string[] {
  const owner = item
    ? all("List.Item").find((node) => node.props.title === item)!
    : all("List.EmptyView")[0];
  return owner
    .findAll((node) => (node.type as unknown) === "Action")
    .map((node) => node.props.title);
}

async function press(title: string, item?: string) {
  const owner = item
    ? all("List.Item").find((node) => node.props.title === item)!
    : view();
  const target = owner.findAll(
    (node) => (node.type as unknown) === "Action" && node.props.title === title,
  )[0];
  await act(async () => {
    await target.props.onAction();
  });
  await settle();
}

const problem = () => {
  const empty = all("List.EmptyView")[0];
  return `${empty.props.title} | ${empty.props.description}`;
};

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "quickadd-ui-"));
  process.env.HOME = home;
  obsidian.vaults.clear();
  obsidian.calls.length = 0;
  obsidian.opened.length = 0;
  log.toasts.length = 0;
  log.huds.length = 0;
  log.opened.length = 0;
  log.preferencesOpened = 0;
  log.prefs = { cliPath: process.execPath };
});

afterEach(() => {
  act(() => tree?.unmount());
  rmSync(home, { recursive: true, force: true });
});

describe("Run QuickAdd Choice", () => {
  it("says what to install on a Mac without Obsidian, and recovers on Try Again", async () => {
    await launch();
    expect(problem()).toMatch(
      /^Obsidian not found \| Obsidian has not been set up/,
    );
    expect(actions()).toEqual(["Try Again", "Open Extension Preferences"]);

    registerVault("notes");
    await press("Try Again");
    expect(titles("List.Item")).toEqual(["Inbox", "Add Book"]);
  });

  it("says no vault has QuickAdd when none does", async () => {
    registerVault("plain", { installed: false });
    await launch();
    expect(problem()).toMatch(
      /^No vault to run in \| No vault has QuickAdd enabled/,
    );
  });

  it("lists the one vault's choices, with no vault switch", async () => {
    registerVault("notes");
    await launch();
    expect(frame().props.searchBarPlaceholder).toBe(
      "Search QuickAdd choices...",
    );
    expect(titles("List.Item")).toEqual(["Inbox", "Add Book"]);
    expect(actions("Inbox")).toEqual([
      "Run",
      "Run in Obsidian",
      "Pin as Quicklink",
      "Pin as Quicklink with Argument",
      "Copy Deeplink",
      "Reload Choices",
    ]);
    expect(obsidian.opened).toEqual([]);
  });

  it("keeps the list's search placeholder while it loads", async () => {
    registerVault("notes");
    await act(async () => {
      tree = create(
        createElement(
          NavRoot,
          null,
          createElement(RunChoiceCommand, { launchContext: {} } as never),
        ),
      );
    });
    expect(frame().props.isLoading).toBe(true);
    expect(frame().props.searchBarPlaceholder).toBe(
      "Search QuickAdd choices...",
    );
    await settle();
  });

  it("says QuickAdd is off in the preferred vault, then lists once it is on", async () => {
    const vault = registerVault("work", { quickadd: "off", installed: false });
    log.prefs.vaultPath = vault.path;
    await launch();
    expect(problem()).toBe(
      "Could not open work | QuickAdd is not enabled in work. Turn it on in Obsidian under Settings → Community plugins.",
    );
    expect(actions()).toEqual([
      "Try Again",
      "Open Obsidian",
      "Open Extension Preferences",
    ]);
    expect(obsidian.opened).toEqual([]);

    await press("Open Obsidian");
    expect(log.opened).toEqual(["obsidian://open?vault=work"]);
    await press("Open Extension Preferences");
    expect(log.preferencesOpened).toBe(1);

    vault.quickadd = "on";
    await press("Try Again");
    expect(titles("List.Item")).toEqual(["Inbox", "Add Book"]);
  });

  it("asks for the CLI when it is off, and sees it turned on", async () => {
    registerVault("notes");
    writeRegistry(false);
    await launch();
    expect(problem()).toMatch(/Turn on Obsidian's command line interface/);
    writeRegistry(true);
    await press("Try Again");
    expect(titles("List.Item")).toEqual(["Inbox", "Add Book"]);
  });

  it("picks up a new choice on Reload Choices", async () => {
    const vault = registerVault("notes");
    await launch();
    vault.choices.push(choice("journal", "Journal"));
    await press("Reload Choices", "Inbox");
    expect(titles("List.Item")).toEqual(["Inbox", "Add Book", "Journal"]);
  });

  it("offers a reload in a vault with no choices", async () => {
    registerVault("notes").choices.length = 0;
    await launch();
    expect(problem()).toBe(
      "No choices found | Add a choice in QuickAdd's settings in Obsidian, then reload.",
    );
    expect(actions()).toEqual(["Reload Choices"]);
  });

  it("asks which vault when several have QuickAdd, and switches between them", async () => {
    registerVault("notes");
    registerVault("work").choices = [choice("standup", "Standup")];
    await launch();
    expect(titles("List.Item")).toEqual(["notes", "work"]);

    await press("Show Choices", "work");
    expect(titles("List.Item")).toEqual(["Standup"]);
    expect(actions("Standup")).toContain("Switch Vault");

    await press("Switch Vault", "Standup");
    expect(titles("List.Item")).toEqual(["notes", "work"]);
    await press("Show Choices", "notes");
    expect(titles("List.Item")).toEqual(["Inbox", "Add Book"]);
  });

  it("offers Switch Vault from the preferred vault's list", async () => {
    const notes = registerVault("notes");
    registerVault("work");
    log.prefs.vaultPath = notes.path;
    await launch();
    expect(actions("Inbox")).toContain("Switch Vault");
  });

  it("pins a choice with the vault it was listed in", async () => {
    const work = registerVault("work");
    registerVault("notes");
    await launch({ vaultPath: work.path });
    const pin = all("List.Item")[0].findAll(
      (node) => node.props.title === "Pin as Quicklink",
    )[0];
    const link = decodeURIComponent(pin.props.quicklink.link);
    expect(JSON.parse(link.split("context=")[1])).toEqual({
      vaultPath: work.path,
      choiceId: "inbox",
    });
  });
});

describe("a pinned choice", () => {
  it("says the choice is gone and leads to the list", async () => {
    const vault = registerVault("notes");
    await launch({ vaultPath: vault.path, choiceId: "deleted" });
    expect(problem()).toBe(
      "Choice not found | The choice this Quicklink runs is no longer in notes. Pin it again from the list.",
    );
    expect(actions()).toEqual([
      "Show All Choices",
      "Try Again",
      "Open Obsidian",
      "Open Extension Preferences",
    ]);
    expect(obsidian.opened).toEqual([]);

    await press("Show All Choices");
    expect(titles("List.Item")).toEqual(["Inbox", "Add Book"]);
  });

  it("opens a closed vault, then reopens itself to bring Raycast back", async () => {
    const vault = registerVault("notes", { open: false });
    await launch({ vaultPath: vault.path, choiceId: "inbox" });
    await settle(700);
    expect(obsidian.opened).toEqual(["obsidian://open?vault=notes"]);
    const relaunch = log.opened.find((url) => url.startsWith("raycast://"));
    expect(
      JSON.parse(decodeURIComponent(relaunch!.split("context=")[1])),
    ).toEqual({
      vaultPath: vault.path,
      choiceId: "inbox",
      relaunched: true,
    });
  });

  it("shows one loading view from launch to the run", async () => {
    const vault = registerVault("notes");
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/poll")) {
          await new Promise((resolve) => setTimeout(resolve, 60));
          return new Response(
            JSON.stringify({
              kind: "done",
              result: { effect: "created", file: "Inbox.md" },
            }),
          );
        }
        return new Response("{}");
      }),
    );
    await act(async () => {
      tree = create(
        createElement(
          NavRoot,
          null,
          createElement(RunChoiceCommand, {
            launchContext: { vaultPath: vault.path, choiceId: "inbox" },
          } as never),
        ),
      );
    });
    for (let i = 0; i < 60; i++) {
      const top = frame();
      seen.push(
        `${top.type as unknown as string}:${top.props.searchBarPlaceholder}`,
      );
      await settle(3);
    }
    vi.unstubAllGlobals();
    expect([...new Set(seen)]).toEqual([
      "List:Running...",
      "List:Running Inbox...",
    ]);
    expect(log.huds).toEqual(["Created Inbox.md"]);
  });

  it("asks for the current note first, and says why notes did not load", async () => {
    const vault = registerVault("notes");
    vault.choices = [choice("log", "Log to note", { currentNote: "required" })];
    vault.notes = "old";
    await launch({ vaultPath: vault.path, choiceId: "log" });
    await settle(200);
    expect(frame().props.navigationTitle).toBe("Current Note for Log to note");
    expect(problem()).toBe(
      "Could not load notes | Link and tag completion needs QuickAdd 2.31 or later.",
    );
    expect(log.toasts).toEqual([]);

    vault.notes = "ok";
    await press("Reload Notes");
    expect(titles("List.Item")).toEqual(["Plan"]);
    expect(
      obsidian.calls.filter((c) => c.startsWith("quickadd:interactive")),
    ).toEqual([]);
  });

  it("says in a toast why an optional current note has no notes to offer, and reloads them", async () => {
    const vault = registerVault("notes");
    vault.choices = [choice("link", "Link", { currentNote: "optional" })];
    vault.notes = "old";
    await launch({ vaultPath: vault.path, choiceId: "link" });
    await settle(200);
    expect(titles("List.Item")).toEqual(["No current note"]);
    expect(log.toasts.map((toast) => toast.title)).toEqual([
      "Could not load notes",
    ]);

    vault.notes = "ok";
    await press("Reload Notes", "No current note");
    expect(titles("List.Item")).toEqual(["No current note", "Plan"]);
  });
});
