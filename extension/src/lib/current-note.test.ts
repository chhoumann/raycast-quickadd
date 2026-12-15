import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { currentFor, headlessCurrentNote, noteItems } from "./current-note.ts";

describe("noteItems", () => {
  it("keeps each note once and drops aliases and attachments", () => {
    const links = [
      { text: "Ada Lovelace", path: "People/Ada Lovelace.md" },
      { text: "Ada", path: "People/Ada Lovelace.md", alias: "Ada" },
      { text: "diagram.png", path: "Assets/diagram.png" },
      { text: "Board.canvas", path: "Board.canvas" },
      { text: "Plan", path: "Plan.md" },
    ];
    assert.deepEqual(
      noteItems(links).map((item) => item.path),
      ["People/Ada Lovelace.md", "Plan.md"],
    );
  });
});

describe("headlessCurrentNote", () => {
  it("refuses a choice that needs a current note", () => {
    assert.throws(
      () =>
        headlessCurrentNote({ name: "Log to note", currentNote: "required" }),
      {
        message:
          /^Log to note needs a current note\. Run it from Run QuickAdd Choice\.$/,
      },
    );
  });

  it("runs a choice that can do without one with no current note", () => {
    assert.equal(
      headlessCurrentNote({ name: "Inbox", currentNote: "optional" }),
      "none",
    );
  });

  it("sends none when the choice does not use the current note, so the active tab is never read", () => {
    assert.equal(
      headlessCurrentNote({ name: "Inbox", currentNote: "none" }),
      "none",
    );
  });

  it("sends nothing to a QuickAdd that does not report currentNote", () => {
    assert.equal(headlessCurrentNote({ name: "Inbox" }), undefined);
  });
});

describe("currentFor", () => {
  it("passes the pick through and defaults to none", () => {
    assert.equal(
      currentFor({ name: "A", currentNote: "required" }, "Notes/X.md"),
      "Notes/X.md",
    );
    assert.equal(currentFor({ name: "A", currentNote: "none" }), "none");
    assert.equal(currentFor({ name: "A" }), undefined);
  });
});
