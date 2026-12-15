import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { choiceHistory, recentChoices } from "./recent.ts";
import type { ChoiceSummary } from "./types.ts";

function choice(id: string, runnable = true): ChoiceSummary {
  return {
    id,
    name: id,
    path: id,
    type: runnable ? "Capture" : "Multi",
    runnable,
    command: false,
  };
}
const day = 86_400_000;
const now = Date.UTC(2026, 10, 1);
const a = choice("a");
const b = choice("b");
const c = choice("c");
const key = "raycast_frecency_/vault";
const visited = "visited-choices:/vault";

describe("Recent", () => {
  it("converts legacy scores before comparing with numeric ranks", () => {
    const ranks = JSON.stringify({
      a: { lastVisited: now - 20 * day, frecency: 300 },
      b: now + 10 * day * Math.log2(100),
      c: { lastVisited: now - 10 * day, frecency: 250 },
    });
    assert.deepEqual(recentChoices([a, b, c], ranks, '["a","b","c"]'), [
      c,
      b,
      a,
    ]);
  });

  it("adds 100 points to the score after ten days of decay and migrates on visit", () => {
    const cache = new Map([
      [
        key,
        JSON.stringify({
          a: { lastVisited: now - 10 * day, frecency: 100 },
          b: { lastVisited: now, frecency: 1 },
          c: 42,
        }),
      ],
      [visited, '["a","b","c"]'],
    ]);
    const history = choiceHistory(cache, "/vault");
    assert.deepEqual(
      recentChoices([a, b, c], history.ranks(), history.visited()),
      [a, b, c],
    );
    assert.match(cache.get(key)!, /lastVisited/);
    history.visit(a, now);
    assert.deepEqual(JSON.parse(cache.get(key)!), {
      a: now + 10 * day * Math.log2(150),
      b: now,
      c: 42,
    });
    assert.equal(cache.get(visited), '["a","b","c"]');
  });
  it("reads the latest numeric rank for repeated visits and isolates vaults", () => {
    const cache = new Map<string, string>();
    const first = choiceHistory(cache, "/vault");
    const second = choiceHistory(cache, "/vault");
    const other = choiceHistory(cache, "/other");
    first.visit(a, now);
    assert.equal(
      JSON.parse(cache.get(key)!).a,
      now + 10 * day * Math.log2(100),
    );
    second.visit(b, now);
    first.visit(a, now + 10 * day);
    assert.equal(
      JSON.parse(cache.get(key)!).a,
      now + 10 * day + 10 * day * Math.log2(150),
    );
    assert.equal(cache.get(visited), '["a","b"]');
    other.visit(c, now);
    assert.deepEqual(recentChoices([a, b, c], first.ranks(), first.visited()), [
      a,
      b,
    ]);
    assert.deepEqual(recentChoices([a, b, c], other.ranks(), other.visited()), [
      c,
    ]);
  });
  it("takes five visited runnable choices with source-order ties without sorting the source", () => {
    const choices = [
      a,
      b,
      c,
      choice("folder", false),
      choice("d"),
      choice("e"),
      choice("f"),
      choice("g"),
    ];
    const original = [...choices];
    const ranks = JSON.stringify({
      a: 1,
      b: 5,
      c: 5,
      folder: 20,
      d: 9,
      e: 12,
      f: 4,
      g: 30,
    });
    const recent = recentChoices(
      choices,
      ranks,
      '["folder","f","e","d","c","b","a"]',
    );
    assert.deepEqual(
      recent.map((item) => item.id),
      ["e", "d", "b", "c", "f"],
    );
    assert.deepEqual(choices, original);
  });
  it("keeps visited choices with missing ranks after ranked choices", () => {
    assert.deepEqual(
      recentChoices([a, b, c], '{"b":0,"c":null}', '["c","a","b"]'),
      [b, a, c],
    );
  });
  it("treats a broken cache as empty and records the next visit", () => {
    const cache = new Map([
      [key, "{"],
      [visited, "null"],
    ]);
    const history = choiceHistory(cache, "/vault");
    assert.deepEqual(
      recentChoices([a, b], history.ranks(), history.visited()),
      [],
    );
    history.visit(b, now);
    assert.deepEqual(
      recentChoices([a, b], history.ranks(), history.visited()),
      [b],
    );
  });
});
