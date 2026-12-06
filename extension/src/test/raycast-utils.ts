// A stand-in for @raycast/utils with the same observable behavior as the hooks
// the extension uses.
import { useCallback, useEffect, useState } from "react";
import { log } from "./raycast-api";

export function usePromise<T, A extends unknown[]>(
  fn: (...args: A) => Promise<T>,
  args: A,
  options: { onError?: (error: Error) => void } = {},
) {
  const [state, setState] = useState<{
    data?: T;
    error?: Error;
    isLoading: boolean;
  }>({ isLoading: true });
  const [run, setRun] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, isLoading: true }));
    fn(...args).then(
      (data) => !cancelled && setState({ data, isLoading: false }),
      (error: Error) => {
        if (cancelled) return;
        options.onError?.(error);
        setState({ error, isLoading: false });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [run]);
  const revalidate = useCallback(() => setRun((n) => n + 1), []);
  return { ...state, revalidate };
}

export function useCachedState<T>(_key: string, initial: T) {
  return useState(initial);
}

export function useFrecencySorting<T>(data: T[]) {
  return { data, visitItem: async () => {} };
}

export function createDeeplink({
  command,
  context,
}: {
  command: string;
  context?: unknown;
}) {
  const link = `raycast://extensions/author/quickadd/${command}`;
  return context
    ? `${link}?context=${encodeURIComponent(JSON.stringify(context))}`
    : link;
}

export async function showFailureToast(
  error: unknown,
  options: { title: string },
) {
  log.toasts.push({
    style: "Toast.Failure",
    title: options.title,
    message: error instanceof Error ? error.message : String(error),
  });
}
