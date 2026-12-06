import path from "node:path";
import { stat } from "node:fs/promises";

// The plugin owns package-specific execution and result mapping. It never uses
// the URL source plugin, and explicitly forbids outbound fetches in this process.
globalThis.fetch = async () => {
  throw new Error("Offline validation forbids network requests");
};
process.on("disconnect", () => process.exit(1));
process.on("SIGTERM", () => process.exit(1));
process.once(
  "message",
  async (input: {
    file: string;
    limits: { timeoutMs: number; maxBytes: number };
  }) => {
    const started = performance.now();
    const base = {
      contract: "feylore.publication-validation.v1",
      validator: {
        id: "feylore.validate.epubcheck-standalone",
        version: "5.3.0-build3",
      },
      summary: { fatals: 0, errors: 0, warnings: 0, infos: 0 },
      messages: [],
      truncated: false,
    };
    let engineVersion: string | undefined;
    try {
      const { validate, EPUBCHECK_VERSION } =
        await import("epubcheck-standalone");
      const { fs } = await import("epubcheck-standalone/plugins");
      const pkg = (
        await import("epubcheck-standalone/package.json", {
          with: { type: "json" },
        })
      ).default;
      engineVersion = EPUBCHECK_VERSION;
      if (pkg.version !== base.validator.version || engineVersion !== "5.3.0")
        throw new Error("validator_version_mismatch");
      const info = await stat(input.file);
      if (!info.isFile() || info.size > input.limits.maxBytes)
        throw new Error("validation_input_limit");
      const result = await validate(await fs(input.file), {
        name: path.basename(input.file),
        timeoutMs: input.limits.timeoutMs,
      });
      if (!result.summary || result.exitCode === null)
        throw new Error("validator_result_unavailable");
      const valid =
        result.valid &&
        result.exitCode === 0 &&
        result.summary.fatals === 0 &&
        result.summary.errors === 0;
      const messages = result.messages
        .filter((message) =>
          ["FATAL", "ERROR", "WARNING", "INFO"].includes(message.severity),
        )
        .slice(0, 1000)
        .map((message) => ({
          id: message.id,
          severity: message.severity.toLowerCase(),
          message: message.message
            .replaceAll(input.file, path.basename(input.file))
            .slice(0, 4096),
          ...(message.path
            ? {
                resource: message.path
                  .replaceAll(input.file, path.basename(input.file))
                  .slice(0, 1024),
              }
            : {}),
          line: message.line,
          column: message.column,
        }));
      process.send?.({
        ...base,
        outcome: valid ? "valid" : "invalid",
        valid,
        validator: { ...base.validator, engineVersion },
        summary: result.summary,
        messages,
        truncated: result.messages.length > messages.length,
        durationMs: performance.now() - started,
        peakRssBytes: process.resourceUsage().maxRSS * 1024,
      });
    } catch (error) {
      const missing =
        (error as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND";
      process.send?.({
        ...base,
        outcome: missing ? "unavailable" : "failed",
        valid: false,
        validator: { ...base.validator, engineVersion },
        durationMs: performance.now() - started,
        peakRssBytes: process.resourceUsage().maxRSS * 1024,
        reason: missing
          ? "validator_unavailable"
          : (error as Error).message === "validation_input_limit"
            ? "validation_input_limit"
            : "validator_execution_failed",
      });
    }
    process.disconnect?.();
  },
);
