import type { Cache } from "@raycast/api";
import type { ChoiceSummary } from "./types.ts";

const HALF_LIFE = 10 * 24 * 60 * 60 * 1000;
const VISIT_POINTS = 100;

function parse(raw: string | undefined): unknown {
  try {
    return raw && JSON.parse(raw);
  } catch {
    return undefined;
  }
}

// Utils 2.3.3 ranks by the timestamp at which the decayed score reaches one.
// Convert 2.3.2 scores on read and persist the numeric form on the next visit.
function readRanks(raw: string | undefined) {
  const ranks = new Map<string, number>();
  const entries = parse(raw);
  if (!entries || typeof entries !== "object" || Array.isArray(entries))
    return ranks;
  for (const [id, entry] of Object.entries(entries)) {
    if (typeof entry === "number") {
      ranks.set(id, entry);
    } else if (
      entry &&
      typeof entry === "object" &&
      "lastVisited" in entry &&
      typeof entry.lastVisited === "number" &&
      "frecency" in entry &&
      typeof entry.frecency === "number" &&
      entry.frecency > 0
    ) {
      ranks.set(id, entry.lastVisited + HALF_LIFE * Math.log2(entry.frecency));
    }
  }
  return ranks;
}

function readVisited(raw: string | undefined) {
  const ids = parse(raw);
  return new Set<string>(Array.isArray(ids) ? ids : []);
}

export function choiceHistory(
  cache: Pick<Cache, "get" | "set">,
  vaultPath: string,
) {
  const ranksKey = `raycast_frecency_${vaultPath}`;
  const visitedKey = `visited-choices:${vaultPath}`;
  const ranks = () => cache.get(ranksKey);
  const visited = () => cache.get(visitedKey);

  function visit({ id }: ChoiceSummary, now = Date.now()) {
    const scores = readRanks(ranks());
    const rank = scores.get(id);
    const score = rank === undefined ? 0 : 2 ** ((rank - now) / HALF_LIFE);
    scores.set(id, now + HALF_LIFE * Math.log2(score + VISIT_POINTS));
    cache.set(ranksKey, JSON.stringify(Object.fromEntries(scores)));
    const ids = readVisited(visited());
    if (!ids.has(id)) cache.set(visitedKey, JSON.stringify([...ids, id]));
  }
  return { ranks, visited, visit };
}

export function recentChoices(
  choices: ChoiceSummary[],
  rawRanks: string | undefined,
  rawVisited: string | undefined,
) {
  const ranks = readRanks(rawRanks);
  const visited = readVisited(rawVisited);
  const rank = (choice: ChoiceSummary) => ranks.get(choice.id) ?? -Infinity;
  return choices
    .filter((choice) => choice.runnable && visited.has(choice.id))
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, 5);
}
