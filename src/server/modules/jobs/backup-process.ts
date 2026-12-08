import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

// Fixed bundled PostgreSQL tool; the caller cannot select an executable or shell.
let child: ReturnType<typeof spawn> | undefined;
process.on("disconnect", () => {
  child?.kill("SIGTERM");
  setTimeout(() => {
    child?.kill("SIGKILL");
    process.exit(1);
  }, 1000).unref();
});
process.once(
  "message",
  async (value: {
    mode: "dump" | "verify";
    databaseUrl?: string;
    minimumFreeBytes?: number;
  }) => {
    let guardFailure = false,
      checking: Promise<void> | undefined;
    const guard = setInterval(() => {
      if (checking || value.mode !== "dump") return;
      checking = fs
        .statfs(".")
        .then((space) => {
          if (space.bavail * space.bsize < (value.minimumFreeBytes ?? 0)) {
            guardFailure = true;
            child?.kill("SIGTERM");
            setTimeout(() => child?.kill("SIGKILL"), 1000).unref();
          }
        })
        .catch(() => {
          guardFailure = true;
          child?.kill("SIGTERM");
        })
        .finally(() => {
          checking = undefined;
        });
    }, 500);
    try {
      const connection = value.databaseUrl
        ? new URL(value.databaseUrl)
        : undefined;
      const args =
        value.mode === "dump"
          ? ["--format=custom", "--no-owner", "--no-acl"]
          : ["--file=/dev/null", "database.dump"];
      child = spawn(value.mode === "dump" ? "pg_dump" : "pg_restore", args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
        env: {
          PATH: process.env.PATH,
          LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
          PGHOST: connection?.hostname.replace(/^\[|\]$/g, ""),
          PGPORT: connection?.port || "5432",
          PGUSER: connection
            ? decodeURIComponent(connection.username)
            : undefined,
          PGPASSWORD: connection
            ? decodeURIComponent(connection.password)
            : undefined,
          PGDATABASE: connection
            ? decodeURIComponent(connection.pathname.slice(1))
            : undefined,
          PGSSLMODE: connection?.searchParams.get("sslmode") ?? undefined,
          PGSSLROOTCERT:
            connection?.searchParams.get("sslrootcert") ?? undefined,
          PGCONNECT_TIMEOUT: "15",
          LANG: "C.UTF-8",
        },
      });
      const result = new Promise<void>((resolve, reject) => {
        child!.once("error", () =>
          reject(new Error("postgres_tool_unavailable")),
        );
        child!.once("close", (code) =>
          code === 0 ? resolve() : reject(new Error("postgres_tool_failed")),
        );
      });
      await Promise.all([
        result,
        value.mode === "dump"
          ? pipeline(
              child.stdout!,
              createWriteStream("database.partial", { flags: "r+" }),
            )
          : Promise.resolve(),
      ]);
      if (value.mode === "dump") {
        const handle = await fs.open("database.partial", "r+");
        try {
          await handle.sync();
        } finally {
          await handle.close();
        }
      }
      process.send?.({ ok: true }, () => process.disconnect?.());
    } catch {
      child?.kill("SIGKILL");
      process.send?.(
        {
          ok: false,
          reason: guardFailure ? "backup_free_space" : "backup_creation_failed",
        },
        () => process.disconnect?.(),
      );
    } finally {
      clearInterval(guard);
      await checking;
    }
  },
);
