import { publicationToolSettings } from "./tool-settings.js";
import { runBoundedProcessor } from "../../jobs/processor-process.js";

export async function runPublicationTool(
  request: {
    tool: "storyteller" | "foliate";
    sourceFormat?: "fb2" | "mobi" | "azw" | "azw3";
    source: string;
    output: string;
    sourceMetadata?: { identifiers: { id: string; value: string }[] };
  },
  workspace: string,
  signal: AbortSignal,
) {
  const limits = publicationToolSettings();
  const script = new URL(
    import.meta.url.endsWith(".ts") ? "./tool-host.ts" : "./tool-host.js",
    import.meta.url,
  );
  const result = await runBoundedProcessor<{
    ok: boolean;
    code: number;
    stdout: string;
    reason?: string;
  }>(
    script,
    {
      ...request,
      ...limits,
    },
    workspace,
    limits,
    signal,
  );
  if (!result.ok) throw new Error(result.reason ?? "conversion_process_failed");
  return { code: result.code, stdout: result.stdout };
}
