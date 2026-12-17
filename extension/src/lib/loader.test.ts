import assert from "node:assert/strict";
import { it } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { createLoader, createStore } from "./loader.ts";

function picker() {
  const calls: {
    signal: AbortSignal;
    resolve: (rows: string[]) => void;
    reject: (error: Error) => void;
  }[] = [];
  const store = createLoader<string[]>(
    (signal) =>
      new Promise((resolve, reject) => calls.push({ signal, resolve, reject })),
    "Load failed",
  );
  return { store, calls };
}

it("starts once under StrictMode and aborts when the last subscriber leaves", async () => {
  const { store, calls } = picker();
  store.subscribe(() => {})();
  const leave = store.subscribe(() => {});
  const leaveToo = store.subscribe(() => {});
  await settle();
  assert.equal(calls.length, 1);
  leave();
  assert.equal(calls[0].signal.aborted, false);
  leaveToo();
  assert.equal(
    calls[0].signal.aborted,
    true,
    "unmount left the picker running",
  );
  const snapshot = store.getSnapshot();
  calls[0].resolve(["late"]);
  await settle();
  assert.equal(store.getSnapshot(), snapshot);
});

it("retains rows on reload, aborts the superseded request and ignores its late answer", async () => {
  const { store, calls } = picker();
  const leave = store.subscribe(() => {});
  await settle();
  calls[0].resolve(["Plan"]);
  await settle();
  store.reload();
  await settle();
  assert.deepEqual(
    store.getSnapshot(),
    { data: ["Plan"], isLoading: true },
    "reload blanked the picker",
  );
  store.reload();
  assert.equal(
    calls[1].signal.aborted,
    true,
    "reload left the old request running",
  );
  await settle();
  calls[2].resolve(["Draft"]);
  await settle();
  calls[1].resolve(["Old"]);
  await settle();
  assert.deepEqual(
    store.getSnapshot(),
    { data: ["Draft"], isLoading: false },
    "stale data replaced the latest rows",
  );
  store.reload();
  await settle();
  calls[3].reject(new Error("offline"));
  await settle();
  assert.deepEqual(store.getSnapshot(), {
    data: ["Draft"],
    isLoading: false,
    error: "offline",
  });
  leave();
});

it("cancels the previous list launch and ignores its late completion", async () => {
  const launches = createStore(false);
  const leave = launches.subscribe(() => {});
  const calls: { signal: AbortSignal; finish: () => void }[] = [];
  function launch() {
    launches.run(({ signal }, publish) => {
      publish(true);
      calls.push({ signal, finish: () => publish(false) });
    });
  }
  launch();
  await settle();
  launch();
  await settle();
  assert.equal(calls[0].signal.aborted, true);
  calls[0].finish();
  assert.equal(launches.getSnapshot(), true);
  leave();
  assert.equal(calls[1].signal.aborted, true);
});
