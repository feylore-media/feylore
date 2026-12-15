export type BootstrapFailure =
  "expired" | "forbidden" | "rateLimited" | "network" | "unavailable";

export function bootstrapFailure(error: unknown): BootstrapFailure {
  const status =
    error instanceof Error && "status" in error ? error.status : undefined;
  if (status === 401) return "expired";
  if (status === 403) return "forbidden";
  if (status === 429) return "rateLimited";
  if (
    status === undefined &&
    (error instanceof TypeError ||
      (error instanceof DOMException && error.name === "TimeoutError"))
  )
    return "network";
  return "unavailable";
}

function retryAt(error: unknown) {
  return error instanceof Error &&
    "retryAt" in error &&
    typeof error.retryAt === "number"
    ? error.retryAt
    : 0;
}

/** One flight per bootstrap resource/owner, including its retry delays. No user
 * data or successful response cache survives account changes. */
export function createBootstrapRequest<T>(
  load: (signal: AbortSignal) => Promise<T>,
) {
  let controller: AbortController | undefined;
  let flight: Promise<T> | undefined;
  let cooldownUntil = 0;
  let cooldownError: unknown;
  return {
    run(): Promise<T> {
      if (flight) return flight;
      if (cooldownUntil - Date.now() > 30000)
        return Promise.reject(cooldownError);
      const current = new AbortController();
      controller = current;
      const wait = (ms: number) =>
        new Promise<void>((resolve, reject) => {
          current.signal.throwIfAborted();
          const abort = () => {
            clearTimeout(timer);
            reject(current.signal.reason);
          };
          const timer = setTimeout(() => {
            current.signal.removeEventListener("abort", abort);
            resolve();
          }, ms);
          current.signal.addEventListener("abort", abort, { once: true });
        });
      flight = (async () => {
        if (cooldownUntil > Date.now()) await wait(cooldownUntil - Date.now());
        for (let attempt = 0; ; attempt++) {
          current.signal.throwIfAborted();
          try {
            const result = await load(
              AbortSignal.any([current.signal, AbortSignal.timeout(10000)]),
            );
            current.signal.throwIfAborted();
            return result;
          } catch (error) {
            current.signal.throwIfAborted();
            cooldownUntil = Math.max(cooldownUntil, retryAt(error));
            cooldownError = error;
            const status =
              error instanceof Error && "status" in error
                ? error.status
                : undefined;
            const transient =
              bootstrapFailure(error) === "network" ||
              [408, 425, 429, 500, 502, 503, 504].includes(Number(status));
            const delay = Math.max(
              750 * 2 ** attempt,
              cooldownUntil - Date.now(),
            );
            if (!transient || attempt >= 2 || delay > 30000) throw error;
            await wait(delay);
          }
        }
      })().finally(() => {
        if (controller === current) {
          controller = undefined;
          flight = undefined;
        }
      });
      return flight;
    },
    cancel() {
      controller?.abort();
      controller = undefined;
      flight = undefined;
    },
  };
}
