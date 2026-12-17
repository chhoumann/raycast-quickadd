import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  type Handoff,
  type TrackedSession,
  trackSession,
  sessionStore,
  type SessionState,
  doneMessage,
  driveSession,
  firstEvent,
} from "./interactive.ts";

let server: Server | undefined;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

/** Like QuickAdd's server, one poll parks at a time and a second one gets an idle at once. */
async function promptServer(
  queue: object[] = [],
  {
    rejectPoll = false,
    dropReplies = false,
    rejectReply,
  }: {
    rejectPoll?: boolean;
    dropReplies?: boolean;
    rejectReply?: { status: number; body: object };
  } = {},
) {
  const requests: string[] = [];
  const dropped: string[] = [];
  let parked: ((event: object) => void) | null = null;
  server = createServer(async (req, res) => {
    await text(req);
    const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    requests.push(`${req.method} ${path}`);
    res.on("close", () => {
      if (!res.writableFinished) dropped.push(`${req.method} ${path}`);
    });
    if (dropReplies && path === "/reply") return req.socket.destroy();
    const send = (body: object, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (rejectReply && path === "/reply")
      return send(rejectReply.body, rejectReply.status);
    if (path !== "/poll") return send({ ok: true, interrupted: 0 });
    if (rejectPoll) return send({}, 500);
    const event = queue.shift();
    if (event) return send(event);
    if (parked) return send({ kind: "idle" });
    const waiter = (body: object) => {
      clearTimeout(keepalive);
      if (parked === waiter) parked = null;
      send(body);
    };
    const keepalive = setTimeout(() => waiter({ kind: "idle" }), 200);
    parked = waiter;
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const owner = new AbortController();
  const session = trackSession(
    {
      host: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
      sessionId: "s",
      token: "t",
    },
    owner.signal,
  );
  const emit = (event: object) => (parked ? parked(event) : queue.push(event));
  return { session, owner, requests, dropped, emit };
}

function drive(session: TrackedSession, handoff?: Handoff) {
  const states: SessionState[] = [];
  const driver = driveSession(session, {
    handoff,
    onChange: (state) => states.push(state),
  });
  return { driver, states };
}

describe("firstEvent", () => {
  it("aborts a session that starts after the command closed", async (t) => {
    const { session, owner, requests } = await promptServer();
    session.release();
    owner.abort();
    trackSession(session.session, owner.signal);
    await t.waitFor(() => assert.deepEqual(requests, ["POST /abort"]));
  });
  it("closes a pending poll on unmount before the view takes over", async (t) => {
    const { session, owner, requests, dropped } = await promptServer();
    const first = await firstEvent(session, 50);
    assert.equal(first.kind, "poll");
    await t.waitFor(() => assert.ok(requests.includes("GET /poll")));
    owner.abort();
    await assert.rejects(first.next, { name: "AbortError" });
    await t.waitFor(() => assert.ok(dropped.includes("GET /poll")));
    await t.waitFor(() =>
      assert.deepEqual(requests, ["GET /poll", "POST /abort"]),
    );
  });
  for (const event of [
    { kind: "done", result: {} },
    { kind: "error", error: "Cancelled" },
  ]) {
    it(`does not abort a terminal ${event.kind} before driver takeover`, async () => {
      const { session, owner, requests } = await promptServer([event]);
      assert.deepEqual(await firstEvent(session, 1000), event);
      owner.abort();
      assert.equal(session.signal.aborted, false);
      assert.deepEqual(requests, ["GET /poll"]);
    });
  }

  it("aborts a live run if the first poll fails before handoff", async (t) => {
    const { session, requests } = await promptServer([], { rejectPoll: true });
    await assert.rejects(firstEvent(session, 1000), /poll failed/);
    await t.waitFor(() => assert.ok(requests.includes("POST /abort")));
    assert.deepEqual(
      requests,
      ["GET /poll", "POST /abort"],
      "failed first poll left a live session",
    );
  });
});

describe("driveSession", () => {
  it("aborts the run when the user cancels while no prompt is open", async (t) => {
    const { session, requests } = await promptServer();
    const { driver, states } = drive(session);
    await t.waitFor(() => assert.ok(requests.includes("GET /poll")));

    driver.cancel();

    await t.waitFor(() => assert.ok(requests.includes("POST /abort")));
    assert.deepEqual(states, [{ state: "cancelled" }]);
  });

  it("aborts the run when the view goes away mid-work", async (t) => {
    const { session, requests } = await promptServer();
    const { driver } = drive(session, {
      kind: "prompt",
      pending: {
        requestId: "r1",
        prompt: { type: "confirm", header: "Proceed?" },
      },
    });
    driver.answer(true);
    await t.waitFor(() => assert.ok(requests.includes("POST /reply")));

    driver.cancelQuietly();

    await t.waitFor(() => assert.ok(requests.includes("POST /abort")));
  });

  it("aborts the run and stops polling when a reply cannot be sent", async (t) => {
    const { session, requests } = await promptServer([], { dropReplies: true });
    const { driver, states } = drive(session, {
      kind: "prompt",
      pending: {
        requestId: "r1",
        prompt: { type: "confirm", header: "Proceed?" },
      },
    });
    await t.waitFor(() => assert.ok(requests.includes("GET /poll")));

    driver.answer(true);

    await t.waitFor(() => assert.ok(requests.includes("POST /abort")));
    const pollsAtAbort = requests.filter((r) => r === "GET /poll").length;
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(requests.filter((r) => r === "POST /abort").length, 1);
    assert.equal(
      requests.filter((r) => r === "GET /poll").length,
      pollsAtAbort,
    );
    assert.partialDeepStrictEqual(states.at(-1), { state: "failed" });
  });

  it("fails with the server's reason and aborts when it rejects a reply", async (t) => {
    const { session, requests } = await promptServer([], {
      rejectReply: { status: 400, body: { ok: false, error: "too long" } },
    });
    const { driver, states } = drive(session, {
      kind: "prompt",
      pending: {
        requestId: "r1",
        prompt: { type: "input", header: "Note", multiline: false },
      },
    });
    await t.waitFor(() => assert.ok(requests.includes("GET /poll")));

    driver.answer("draft");

    await t.waitFor(() => assert.ok(requests.includes("POST /abort")));
    const pollsAtAbort = requests.filter((r) => r === "GET /poll").length;
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(requests.filter((r) => r === "POST /abort").length, 1);
    assert.equal(
      requests.filter((r) => r === "GET /poll").length,
      pollsAtAbort,
    );
    assert.deepEqual(states.at(-1), { state: "failed", message: "too long" });
  });

  it("turns a prompt type this version does not know into an unknown prompt", async (t) => {
    const { session } = await promptServer([
      {
        kind: "prompt",
        requestId: "r1",
        prompt: { type: "color", header: "Pick a color" },
      },
    ]);
    const { driver, states } = drive(session);
    await t.waitFor(() =>
      assert.deepEqual(states, [
        {
          state: "prompt",
          pending: {
            requestId: "r1",
            prompt: { type: "unknown", wireType: "color" },
          },
        },
      ]),
    );
    driver.cancelQuietly();
  });

  it("takes over the poll of a run that raised nothing in time", async (t) => {
    const { session, owner, emit } = await promptServer();
    const first = await firstEvent(session, 50);
    if (first.kind !== "poll")
      throw new Error(`expected a poll, got ${first.kind}`);

    emit({
      kind: "prompt",
      requestId: "r1",
      prompt: { type: "confirm", header: "Proceed?" },
    });
    const { driver, states } = drive(session, first);
    owner.abort();
    assert.equal(session.signal.aborted, false);

    await t.waitFor(() =>
      assert.deepEqual(states, [
        {
          state: "prompt",
          pending: {
            requestId: "r1",
            prompt: { type: "confirm", header: "Proceed?" },
          },
        },
      ]),
    );
    driver.cancelQuietly();
  });

  it("closes the handed-over poll and aborts the run on cancel", async (t) => {
    const { session, requests, dropped } = await promptServer();
    const first = await firstEvent(session, 50);
    if (first.kind !== "poll")
      throw new Error(`expected a poll, got ${first.kind}`);
    await t.waitFor(() => assert.ok(requests.includes("GET /poll")));
    const { driver } = drive(session, first);

    driver.cancel();

    await t.waitFor(() => assert.ok(dropped.includes("GET /poll")));
    await t.waitFor(() => assert.ok(requests.includes("POST /abort")));
  });

  it("sends no abort after the run is done", async (t) => {
    const { session, requests } = await promptServer([
      { kind: "done", result: { ok: true } },
    ]);
    const { driver, states } = drive(session);
    await t.waitFor(() =>
      assert.deepEqual(states, [{ state: "done", result: { ok: true } }]),
    );

    driver.cancel();
    driver.cancelQuietly();

    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(requests, ["GET /poll"]);
    assert.deepEqual(states, [{ state: "done", result: { ok: true } }]);
  });
});

describe("doneMessage", () => {
  it("names the file the run created", () => {
    assert.equal(
      doneMessage("New note", { effect: "created", file: "Output/A.md" }),
      "Created Output/A.md",
    );
  });

  it("names the file the run added to", () => {
    assert.equal(
      doneMessage("Log", { effect: "changed", file: "Output/Inbox.md" }),
      "Added to Output/Inbox.md",
    );
  });

  it("names the choice when the file did not change or the effect is unknown", () => {
    assert.equal(
      doneMessage("Log", { effect: "unchanged", file: "Output/Inbox.md" }),
      "Ran Log",
    );
    assert.equal(doneMessage("Macro", { effect: "unknown" }), "Ran Macro");
    assert.equal(
      doneMessage("Old QuickAdd", { file: "Output/A.md" }),
      "Ran Old QuickAdd",
    );
  });
});

describe("session store", () => {
  it("takes over one poll under StrictMode and quietly aborts on pop", async (t) => {
    const { session, owner, requests, dropped } = await promptServer();
    const first = await firstEvent(session, 50);
    assert.equal(first.kind, "poll");
    const ended: SessionState[] = [];
    const store = sessionStore(session, first, (end) => ended.push(end));
    store.subscribe(() => {})();
    const leave = store.subscribe(() => {});
    await Promise.resolve();
    owner.abort();
    assert.equal(session.signal.aborted, false);
    await t.waitFor(() => assert.ok(requests.includes("GET /poll")));
    leave();
    await t.waitFor(() => assert.ok(dropped.includes("GET /poll")));
    await t.waitFor(() =>
      assert.deepEqual(requests, ["GET /poll", "POST /abort"]),
    );
    assert.deepEqual(ended, []);
  });

  it("reports a poll failure that arrives between timeout and driver attachment", async (t) => {
    const { session, requests } = await promptServer();
    const first = await firstEvent(session, 50);
    assert.equal(first.kind, "poll");
    await t.waitFor(() => assert.ok(requests.includes("GET /poll")));
    server?.closeAllConnections();
    await t.waitFor(() => assert.ok(requests.includes("POST /abort")));
    const ended: SessionState[] = [];
    const store = sessionStore(session, first, (end) => ended.push(end));
    const leave = store.subscribe(() => {});
    await t.waitFor(() => assert.equal(store.getSnapshot().state, "failed"));
    leave();
    assert.deepEqual(ended, [store.getSnapshot()]);
    assert.deepEqual(requests, ["GET /poll", "POST /abort"]);
  });
});
