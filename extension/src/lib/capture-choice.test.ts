import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveCaptureChoice } from "./capture-choice.ts";
import type { ChoiceSummary } from "./types.ts";

const choice = (
  id: string,
  name: string,
  type: ChoiceSummary["type"] = "Capture",
): ChoiceSummary => ({
  id,
  name,
  type,
  command: false,
  path: name,
  runnable: type !== "Multi",
});

describe("resolveCaptureChoice", () => {
  it("returns the one choice with that name", () => {
    assert.equal(
      resolveCaptureChoice(
        [choice("a", "Inbox"), choice("b", "Journal")],
        "Inbox",
      ).id,
      "a",
    );
  });

  it("prefers the Capture when a Template shares the name", () => {
    const choices = [choice("t", "Inbox", "Template"), choice("c", "Inbox")];
    assert.equal(resolveCaptureChoice(choices, "Inbox").id, "c");
  });

  it("refuses two Captures with the same name instead of guessing", () => {
    const choices = [choice("x", "Inbox"), choice("y", "Inbox")];
    assert.throws(() => resolveCaptureChoice(choices, "Inbox"), {
      message: /Several/,
    });
  });

  it("names the missing choice", () => {
    assert.throws(() => resolveCaptureChoice([choice("a", "Inbox")], "Nope"), {
      message: /"Nope"/,
    });
  });

  it("ignores a Multi folder that shares the name", () => {
    const choices = [choice("m", "Inbox", "Multi"), choice("c", "Inbox")];
    assert.equal(resolveCaptureChoice(choices, "Inbox").id, "c");
  });
});
