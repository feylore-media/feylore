import { fork } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

export interface ProcessorLimits {
  timeoutMs: number;
  memoryMiB: number;
  maxBytes: number;
}
/** Built-in processor workers share bounded subprocess ownership. No client can
 * choose a script or executable. IPC disconnect terminates orphaned processors. */
export async function runBoundedProcessor<T>(
  script: URL,
  input: object,
  workspace: string,
  limits: ProcessorLimits,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  const memoryFlag = `--max-old-space-size=${limits.memoryMiB}`;
  // Source-mode workers need the same TypeScript loader as their caller.
  // Production workers use emitted JavaScript and do not load a dev dependency.
  const loader = script.pathname.endsWith(".ts")
    ? [
        "--import",
        pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href,
      ]
    : [];
  const child = fork(fileURLToPath(script), [], {
    execArgv:
      process.platform === "linux"
        ? [
            `--cpu=${Math.ceil(limits.timeoutMs / 1000)}`,
            `--fsize=${limits.maxBytes}`,
            "--",
            process.execPath,
            memoryFlag,
            ...loader,
          ]
        : [memoryFlag, ...loader],
    ...(process.platform === "linux" ? { execPath: "/usr/bin/prlimit" } : {}),
    cwd: workspace,
    windowsHide: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: {
      PATH: process.env.PATH,
      LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
      SystemRoot: process.env.SystemRoot,
      WINDIR: process.env.WINDIR,
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      TMPDIR: workspace,
      TMP: workspace,
      TEMP: workspace,
      LANG: "C.UTF-8",
      TSX_DISABLE_CACHE: "1",
    },
  });
  let failure: Error | undefined, diskWork: Promise<void> | undefined;
  const stop = (reason: string) => {
    failure = new Error(reason);
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 1000).unref();
  };
  const abort = () => stop("processor_cancelled");
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(
    () => stop("processor_time_limit"),
    limits.timeoutMs,
  );
  const disk = setInterval(() => {
    if (diskWork) return;
    diskWork = (async () => {
      let bytes = 0,
        entries = 0;
      const pending = [workspace];
      while (pending.length) {
        let directory;
        try {
          directory = await fs.opendir(pending.pop()!);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
          throw error;
        }
        for await (const entry of directory) {
          if (++entries > 10000) throw new Error("processor_entry_limit");
          const full = path.join(entry.parentPath, entry.name);
          if (entry.isSymbolicLink())
            throw new Error("processor_link_rejected");
          if (entry.isDirectory()) pending.push(full);
          else {
            try {
              bytes += (await fs.lstat(full)).size;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                throw error;
            }
          }
          if (bytes > limits.maxBytes) throw new Error("processor_temp_limit");
        }
      }
    })()
      .catch((error) => stop(error.message))
      .finally(() => {
        diskWork = undefined;
      });
  }, 250);
  try {
    return await new Promise<T>((resolve, reject) => {
      let response: T | undefined;
      child.on("message", (message) => {
        response = message as T;
      });
      child.on("error", () => {
        failure = new Error("processor_unavailable");
      });
      child.on("exit", () => {
        if (failure) reject(failure);
        else if (response === undefined)
          reject(new Error("processor_execution_failed"));
        else resolve(response);
      });
      child.send(input, (error) => {
        if (error) stop("processor_unavailable");
      });
    });
  } finally {
    clearTimeout(timeout);
    clearInterval(disk);
    signal.removeEventListener("abort", abort);
    await diskWork;
  }
}
