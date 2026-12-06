import { Epub } from "@storyteller/epub";

type Request = {
  tool: "storyteller";
  source: string;
  output: string;
  sourceMetadata?: { identifiers: { id: string; value: string }[] };
};
process.on("disconnect", () => process.exit(1));
process.on("SIGTERM", () => process.exit(1));
process.once("message", async (request: Request) => {
  try {
    const epub = await Epub.upgrade(request.source, {
      outputPath: request.output,
      removeNcx: false,
    });
    try {
      // 1.1.1 normalizes urn: identifiers without updating a retained NCX.
      // Preserve source identifiers through the library's package mutation API.
      if (request.sourceMetadata)
        await epub.withPackage((pkg) => {
          for (const entry of request.sourceMetadata!.identifiers) {
            const item = Array.from(
              pkg.getElementsByTagNameNS(
                "http://purl.org/dc/elements/1.1/",
                "identifier",
              ),
            ).find((node) => node.getAttribute("id") === entry.id);
            if (item) item.textContent = entry.value;
          }
        });
      await epub.saveAndClose();
    } finally {
      epub.discardAndClose();
    }
    process.send?.({ ok: true, stdout: "Storyteller 1.1.1", code: 0 });
  } catch {
    process.send?.({ ok: false, reason: "conversion_failed" });
  }
  process.disconnect?.();
});
