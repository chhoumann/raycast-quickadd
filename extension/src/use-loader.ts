import { useState, useSyncExternalStore } from "react";
import { createLoader } from "./lib/loader.ts";

/** Each mounted view owns one request, including its retries. */
export function useLoader<T>(...args: Parameters<typeof createLoader<T>>) {
  const [store] = useState(() => createLoader(...args));
  return {
    ...useSyncExternalStore(store.subscribe, store.getSnapshot),
    reload: store.reload,
  };
}
