import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ARGUMENT_PLACEHOLDER,
  quicklinkWithArgument,
  commandLink,
  withContext,
} from "./quicklink.ts";

const COMMAND = "raycast://extensions/me/quickadd/run-choice";

/** What Raycast does when the Quicklink runs with `text` as its argument. */
function fill(link: string, text: string): string {
  return link.replace(
    ARGUMENT_PLACEHOLDER,
    encodeURIComponent(JSON.stringify(text)),
  );
}

function launchContext(link: string): unknown {
  const context = new URL(link).searchParams.get("context");
  return JSON.parse(context ?? "");
}

describe("quicklinkWithArgument", () => {
  const context = { vaultPath: "/Users/me/my notes", choiceId: "a&b#c" };

  it("hands the argument to the command as the context's value", () => {
    const text = `idea & plan #tag [[Note]] "quoted" back\\slash æøå 💡`;
    const link = fill(quicklinkWithArgument(COMMAND, context), text);
    assert.equal(link.startsWith(`${COMMAND}?context=`), true);
    assert.deepEqual(launchContext(link), { ...context, value: text });
  });
});

describe("run-choice deeplinks", () => {
  const environment = { ownerOrAuthorName: "me", extensionName: "quickadd" };
  it("matches the existing pinned URL byte for byte", () => {
    const base = commandLink(environment, "");
    assert.equal(base, COMMAND);
    assert.equal(
      withContext(base, { vaultPath: "/A B", choiceId: "x&y" }),
      "raycast://extensions/me/quickadd/run-choice?context=%7B%22vaultPath%22%3A%22%2FA%20B%22%2C%22choiceId%22%3A%22x%26y%22%7D",
    );
  });
  it("uses the supplied Raycast scheme and encodes a relaunch once", () => {
    const base = commandLink(environment, "raycast-dev");
    assert.equal(base, "raycast-dev://extensions/me/quickadd/run-choice");
    const context = {
      vaultPath: "/notes%20+📥",
      choiceId: "a=b",
      value: '"\n\\%&?#',
      relaunched: true,
    };
    assert.deepEqual(launchContext(withContext(base, context)), context);
  });
  it("keeps one literal argument placeholder even with special characters in the vault", () => {
    const context = { vaultPath: "/☕ + %", choiceId: "?&=#" };
    const link = quicklinkWithArgument(
      commandLink(environment, "raycast"),
      context,
    );
    assert.equal(link.split("{argument | json-stringify}").length, 2);
    assert.deepEqual(launchContext(fill(link, "")), { ...context, value: "" });
  });
});
