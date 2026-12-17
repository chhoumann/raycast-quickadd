type Listener = () => void;
type Start<T> = (owner: AbortController, publish: (value: T) => void) => void;

/** Start work only for a committed subscription. StrictMode's synchronous
 * subscribe/unsubscribe pair must never open a vault or start a choice. */
export function createStore<T>(initial: T, onSubscribe?: Start<T>) {
  const listeners = new Set<Listener>();
  let snapshot = initial;
  let owner: AbortController | undefined;

  function run(start: Start<T>) {
    if (!listeners.size) return;
    owner?.abort();
    const current = new AbortController();
    owner = current;
    const { signal } = current;
    queueMicrotask(() => {
      if (signal.aborted) return;
      start(current, (value) => {
        if (signal.aborted) return;
        snapshot = value;
        for (const listener of listeners) listener();
      });
    });
  }

  function reload() {
    if (onSubscribe) run(onSubscribe);
  }

  function subscribe(listener: Listener) {
    listeners.add(listener);
    if (listeners.size === 1) reload();
    return () => {
      listeners.delete(listener);
      if (!listeners.size) owner?.abort();
    };
  }
  return { subscribe, getSnapshot: () => snapshot, reload, run };
}

interface LoadState<T> {
  data?: T;
  error?: string;
  isLoading: boolean;
}

export function createLoader<T>(
  load: (signal: AbortSignal) => Promise<T>,
  fallback: string,
  onError?: (message: string, previous?: T) => void,
) {
  let data: T | undefined;
  return createStore<LoadState<T>>(
    { isLoading: true },
    async ({ signal }, publish) => {
      publish({ data, isLoading: true });
      try {
        const result = await load(signal);
        if (signal.aborted) return;
        data = result;
        publish({ data, isLoading: false });
      } catch (error) {
        if (signal.aborted) return;
        const message = error instanceof Error ? error.message : fallback;
        publish({ data, error: message, isLoading: false });
        onError?.(message, data);
      }
    },
  );
}
