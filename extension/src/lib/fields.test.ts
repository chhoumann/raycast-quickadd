import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type FieldSpec,
  fieldSpecFromForm,
  fieldSpecFromPrompt,
  readField,
} from "./fields.ts";
import type { FormField } from "./interactive.ts";

function field(overrides: Partial<FormField>): FormField {
  return { id: "f", label: "Field", type: "text", ...overrides };
}

describe("fieldSpecFromForm", () => {
  it("shows a description as the placeholder of a text or number field without one", () => {
    for (const type of ["text", "textarea", "number"] as const) {
      const spec = fieldSpecFromForm(
        field({ type, description: "  Who you met  " }),
      );
      assert.partialDeepStrictEqual(spec, { placeholder: "Who you met" });
      assert.equal(spec.description, undefined);
    }
  });

  it("shows a description above a field that has a placeholder", () => {
    const spec = fieldSpecFromForm(
      field({ placeholder: "Ada", description: "Who you met" }),
    );
    assert.partialDeepStrictEqual(spec, {
      placeholder: "Ada",
      description: "Who you met",
    });
  });

  it("shows a description above a prefilled text or number field", () => {
    for (const type of ["text", "number"] as const) {
      const spec = fieldSpecFromForm(
        field({ type, defaultValue: "3", description: "1 to 5" }),
      );
      assert.partialDeepStrictEqual(spec, {
        defaultValue: "3",
        description: "1 to 5",
        placeholder: undefined,
      });
    }
  });

  it("shows a description above a field that cannot take a placeholder", () => {
    const date = fieldSpecFromForm(
      field({ type: "date", description: "When it happened" }),
    );
    const select = fieldSpecFromForm(
      field({ type: "dropdown", options: ["a"], description: "Pick one" }),
    );
    assert.equal(date.description, "When it happened");
    assert.equal(select.description, "Pick one");
  });

  it("drops a blank description", () => {
    const spec = fieldSpecFromForm(field({ type: "date", description: "  " }));
    assert.equal(spec.description, undefined);
  });

  it("turns a file-picker suggester into a note picker titled by display names", () => {
    const spec = fieldSpecFromForm(
      field({
        type: "suggester",
        picker: "file",
        options: ["People/Ada.md", "People/Bob.md"],
        displayOptions: ["Ada", "Bob"],
      }),
    );
    assert.partialDeepStrictEqual(spec, {
      kind: "select",
      notePicker: true,
      options: [
        { value: "People/Ada.md", title: "Ada" },
        { value: "People/Bob.md", title: "Bob" },
      ],
    });
  });

  it("turns a multiSelect suggester into a multi field that allows custom values", () => {
    const spec = fieldSpecFromForm(
      field({
        type: "suggester",
        options: ["a", "b"],
        suggesterConfig: { multiSelect: true, allowCustomInput: true },
      }),
    );
    assert.partialDeepStrictEqual(spec, { kind: "multi", allowCustom: true });
  });

  for (const [options, defaultValue, preselected] of [
    [["a", "b"], "a", ["a"]],
    [["a", "b"], "a, c", ["a"]],
    [["a", "b"], "a, b", ["a", "b"]],
    [["a", "b", "a, b"], "a, b", ["a, b"]],
  ] satisfies [string[], string, string[]][]) {
    it(`preselects ${defaultValue} from ${JSON.stringify(options)} as ${JSON.stringify(preselected)}`, () => {
      const spec = fieldSpecFromForm(
        field({
          type: "suggester",
          options,
          defaultValue,
          suggesterConfig: { multiSelect: true },
        }),
      );
      assert.partialDeepStrictEqual(spec, { kind: "multi", preselected });
    });
  }

  it("renders a field-suggest without options as free text", () => {
    assert.equal(
      fieldSpecFromForm(field({ type: "field-suggest" })).kind,
      "text",
    );
  });

  it("carries a slider's numeric range", () => {
    assert.partialDeepStrictEqual(
      fieldSpecFromForm(
        field({ type: "slider", numericConfig: { min: 1, max: 5 } }),
      ),
      { kind: "number", min: 1, max: 5 },
    );
  });

  for (const [dateFormat, withTime] of [
    ["YYYY-MM-DD HH:mm", true],
    ["YYYY-MM-DDTHH:mm", true],
    ["YYYY-MM-DD", false],
    ["dddd, MMMM Do, YYYY", false],
    ["[H]YYYY-MM-DD", false],
    ["gggg.MM.[Wk]w", false],
  ] as const) {
    it(`date format ${dateFormat} has a time picker: ${withTime}`, () => {
      assert.partialDeepStrictEqual(
        fieldSpecFromForm(field({ type: "date", dateFormat })),
        { kind: "date", withTime },
      );
    });
  }
});

describe("fieldSpecFromPrompt", () => {
  it("lets a date prompt's withTime flag turn on the time picker", () => {
    assert.partialDeepStrictEqual(
      fieldSpecFromPrompt({ type: "date", header: "When", withTime: true }),
      { kind: "date", withTime: true },
    );
  });

  it("derives the time picker from a date prompt's format", () => {
    assert.partialDeepStrictEqual(
      fieldSpecFromPrompt({
        type: "date",
        header: "When",
        dateFormat: "YYYY-MM-DD HH:mm",
      }),
      { kind: "date", withTime: true },
    );
  });
});

describe("readField", () => {
  const notePicker: FieldSpec = {
    id: "target",
    label: "Note",
    optional: false,
    kind: "select",
    notePicker: true,
    allowCustom: false,
    options: [{ value: "a.md", title: "a" }],
  };

  it("rejects a required note picker with no pick", () => {
    assert.deepEqual(readField(notePicker, "", undefined), {
      ok: false,
      error: "Required",
    });
  });

  it("accepts an optional note picker with no pick", () => {
    assert.deepEqual(
      readField({ ...notePicker, optional: true }, "", undefined),
      { ok: true, value: "" },
    );
  });

  it("lets custom text override the dropdown pick", () => {
    const spec: FieldSpec = {
      ...notePicker,
      notePicker: false,
      allowCustom: true,
    };
    assert.deepEqual(readField(spec, "a.md", "  purple "), {
      ok: true,
      value: "purple",
    });
    assert.deepEqual(readField(spec, "a.md", "  "), {
      ok: true,
      value: "a.md",
    });
  });

  const multi: FieldSpec = {
    id: "tags",
    label: "Tags",
    optional: false,
    kind: "multi",
    allowCustom: true,
    options: [],
    preselected: [],
  };

  it("returns multi picks as an array and appends custom entries", () => {
    assert.deepEqual(readField(multi, ["alpha", "beta"], "gamma, , delta "), {
      ok: true,
      value: ["alpha", "beta", "gamma", "delta"],
    });
  });

  it("rejects a required multi field with nothing picked", () => {
    assert.deepEqual(readField(multi, [], " , "), {
      ok: false,
      error: "Required",
    });
  });

  const number: FieldSpec = {
    id: "n",
    label: "N",
    optional: false,
    kind: "number",
    min: 1,
    max: 5,
  };

  for (const [spec, raw, error] of [
    [number, "9", "Between 1 and 5"],
    [{ ...number, max: undefined }, "0", "At least 1"],
    [{ ...number, min: undefined }, "6", "At most 5"],
    [number, "three", "Enter a number"],
    [number, "  ", "Required"],
  ] as const) {
    it(`rejects number "${raw}" with ${error}`, () => {
      assert.deepEqual(readField(spec, raw, undefined), { ok: false, error });
    });
  }

  it("accepts a number in range as its trimmed text", () => {
    assert.deepEqual(readField(number, " 3 ", undefined), {
      ok: true,
      value: "3",
    });
  });

  const text: FieldSpec = {
    id: "t",
    label: "T",
    optional: false,
    kind: "text",
    multiline: false,
  };

  it("rejects a blank required text field and accepts a blank optional one", () => {
    assert.deepEqual(readField(text, "   ", undefined), {
      ok: false,
      error: "Required",
    });
    assert.deepEqual(readField({ ...text, optional: true }, "", undefined), {
      ok: true,
      value: "",
    });
  });

  it("returns text exactly as typed, keeping leading and trailing whitespace", () => {
    assert.deepEqual(readField(text, "    indented code\n", undefined), {
      ok: true,
      value: "    indented code\n",
    });
  });

  const date: FieldSpec = {
    id: "d",
    label: "D",
    optional: false,
    kind: "date",
    withTime: false,
  };

  it("sends a picked date as plain ISO and rejects a missing required date", () => {
    const picked = new Date("2026-10-04T09:30:00.000Z");
    assert.deepEqual(readField(date, picked, undefined), {
      ok: true,
      value: "2026-10-04T09:30:00.000Z",
    });
    assert.deepEqual(readField(date, null, undefined), {
      ok: false,
      error: "Required",
    });
  });
});
