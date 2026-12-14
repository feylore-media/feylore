// Playback holds a shared lock for its entire session, including pauses.
// Retention is optional. Skip it if another tab is playing or locks are unavailable.
const lockName = (id: string) => "feylore:playback:" + id;
export async function holdPlayback(id: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!navigator.locks) return;
  await new Promise<void>((resolve, reject) => {
    void navigator.locks
      .request(lockName(id), { mode: "shared", signal }, async () => {
        signal.throwIfAborted();
        resolve();
        await new Promise<void>((release) =>
          signal.addEventListener("abort", () => release(), { once: true }),
        );
      })
      .catch(reject);
  });
}
export async function retireIfIdle(id: string, remove: () => Promise<void>) {
  if (!navigator.locks) return;
  await navigator.locks.request(
    lockName(id),
    { ifAvailable: true },
    async (lock) => {
      if (lock) await remove();
    },
  );
}
