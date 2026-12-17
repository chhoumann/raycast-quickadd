import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  insertLink,
  insertTag,
  linkTriggerAt,
  openCompletion,
  tagTriggerAt,
} from "./completion.ts";

describe("linkTriggerAt", () => {
  it("finds a [[ typed at the end", () => {
    assert.equal(linkTriggerAt("see [", "see [["), 4);
  });

  it("finds a [[ typed in the middle", () => {
    assert.equal(linkTriggerAt("ab", "a[[b"), 1);
  });

  it("finds a [[ that ends a paste in the middle", () => {
    assert.equal(linkTriggerAt("ab", "ax [[b"), 3);
  });

  it("ignores a second [ that does not start a link", () => {
    assert.equal(linkTriggerAt("[x", "[x["), undefined);
  });

  it("ignores a third [ after an open [[", () => {
    assert.equal(linkTriggerAt("[[", "[[["), undefined);
  });

  it("ignores deletions", () => {
    assert.equal(linkTriggerAt("a[[b", "a[["), undefined);
  });

  it("ignores an unchanged value", () => {
    assert.equal(linkTriggerAt("a[[", "a[["), undefined);
  });

  it("ignores a paste that replaces a selection", () => {
    assert.equal(linkTriggerAt("a x", "a [["), undefined);
  });
});

describe("tagTriggerAt", () => {
  it("finds # at the start of the field", () => {
    assert.equal(tagTriggerAt("", "#"), 0);
  });

  it("finds # after a space", () => {
    assert.equal(tagTriggerAt("note ", "note #"), 5);
  });

  it("ignores # in the middle of a word", () => {
    assert.equal(tagTriggerAt("note", "note#"), undefined);
  });

  it("fires on a new line after an abandoned [[ on the line above", () => {
    assert.equal(tagTriggerAt("[[Plan\n", "[[Plan\n#"), 7);
  });

  it("ignores # inside an open link", () => {
    assert.equal(tagTriggerAt("[[Plan ", "[[Plan #"), undefined);
  });

  it("finds # after a closed link", () => {
    assert.equal(tagTriggerAt("[[Plan]] ", "[[Plan]] #"), 9);
  });

  it("ignores a paste that ends in #", () => {
    assert.equal(tagTriggerAt("a ", "a b #"), undefined);
  });

  it("ignores deletions", () => {
    assert.equal(tagTriggerAt("a #", "a "), undefined);
  });
});

describe("insertLink", () => {
  it("replaces the [[ with the link and keeps the text after it", () => {
    assert.equal(
      insertLink("a[[b c", 1, "Projects/Plan|Big Plan"),
      "a[[Projects/Plan|Big Plan]]b c",
    );
  });
});

describe("insertTag", () => {
  it("replaces the # with the tag and keeps the text after it", () => {
    assert.equal(insertTag("a # c", 2, "work"), "a #work c");
  });

  it("adds a space so the next word does not join the tag", () => {
    assert.equal(insertTag("a #", 2, "work"), "a #work ");
    assert.equal(insertTag("a #later", 2, "work"), "a #work later");
  });
});

for (const trigger of ["[[", "#"]) {
  it(`restores focus only on native pop after ${trigger} selection or Escape`, () => {
    const events: string[] = [];
    type Pick = (value: string) => void;
    let select: Pick | undefined;
    let onPop: (() => void) | undefined;
    openCompletion("", trigger, {
      link: (pick: Pick) => pick,
      tag: (pick: Pick) => pick,
      push: (pick, restore) => {
        select = pick;
        onPop = restore;
      },
      pop: () => events.push("pop"),
      setValue: (value) => events.push(value),
      focus: () => events.push("focus"),
    });
    assert.ok(select);
    assert.ok(onPop);
    assert.deepEqual(events, []);
    if (trigger === "[[") select("Plan");
    onPop();
    assert.deepEqual(
      events,
      trigger === "[[" ? ["[[Plan]]", "pop", "focus"] : ["focus"],
    );
  });
}
