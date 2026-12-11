import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import metadata from "../../src/web/locales/en/metadata.json";
import {
  MEDIA_MODULE_IDS,
  MEDIA_MODULES,
} from "../../src/shared/media-modules.js";
import { MetadataModuleTabs } from "../../src/web/app/pages/admin/metadata/MetadataModuleTabs.js";
import { FieldSourceOrderTable } from "../../src/web/components/metadata/FieldSourceOrderTable.js";

it.each(["en", "en-GB", "fr", "de"])(
  "renders all module labels using English fallback for %s",
  async (lng) => {
    const i18n = createInstance();
    await i18n.init({
      lng,
      fallbackLng: "en",
      resources: { en: { metadata } },
    });
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(
          MemoryRouter,
          null,
          createElement(MetadataModuleTabs, {
            enabledModules: [...MEDIA_MODULE_IDS],
            basePath: "/admin/metadata/aggregation",
            activeModuleId: "books",
          }),
        ),
      ),
    );
    for (const module of MEDIA_MODULES) {
      expect(html).toContain(`>${module.name}</a>`);
      expect(html).not.toContain(`>modules.${module.id}<`);
    }
    i18n.removeResourceBundle("en", "metadata");
    const missing = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(
          MemoryRouter,
          null,
          createElement(MetadataModuleTabs, {
            enabledModules: [...MEDIA_MODULE_IDS],
            basePath: "/admin/metadata/aggregation",
            activeModuleId: "books",
          }),
        ),
      ),
    );
    for (const module of MEDIA_MODULES)
      expect(missing).toContain(`>${module.name}</a>`);
  },
);

it("exposes a named native Edit button for source ordering", async () => {
  const i18n = createInstance();
  await i18n.init({ lng: "en", resources: { en: { metadata } } });
  const html = renderToStaticMarkup(
    createElement(
      I18nextProvider,
      { i18n },
      createElement(FieldSourceOrderTable, {
        fields: [
          {
            fieldId: "title",
            label: "Title",
            group: "Identity",
            providerSourceOrder: ["open-library"],
            unorderedEligibleProviders: [],
          },
        ],
        providerName: () => "Open Library",
        onChange: () => {},
      }),
    ),
  );
  expect(html).toMatch(
    /<button[^>]*aria-label="Edit source order for Title"[^>]*aria-expanded="false"[^>]*>Edit<\/button>/,
  );
  expect(html).not.toContain('role="button"');
});
