import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { runMovieMetadataResolution } from "../src/server/modules/metadata/movie-metadata-resolution.js";
import {
  mergeMetadataFields,
  type MergeInput,
} from "../src/server/modules/metadata/merge.js";
import type { FileService } from "../src/server/modules/files/service.js";
import type { MoviesService } from "../src/server/modules/movies/service.js";
import type { MetadataService } from "../src/server/modules/metadata/service.js";
import type { MetadataPolicyService } from "../src/server/modules/metadata/policy.js";
import { metadataMatchingRulesSchema } from "../src/shared/metadata-settings.js";

describe("module metadata adoption", () => {
  it("resolves registered video evidence through shared policies before domain persistence", async () => {
    const files = {
      getFile: async () => ({ relativePath: "Fixture Movie (2024).mp4" }),
      getStream: async () => ({
        stream: Readable.from([Buffer.from("no embedded tags")]),
      }),
    };
    const movies = { applyIngestedMetadata: vi.fn() };
    const metadata = {
      refreshMetadata: vi.fn(async () => [
        {
          providerKey: "fixture-video",
          payload: {
            title: "Provider Movie",
            description: "Protected",
            studio: "Fixture Studio",
            genres: ["Fantasy"],
          },
        },
      ]),
      getOverrides: async () => [{ field: "description", value: null }],
      reconcileFields: vi.fn(async (input: MergeInput) =>
        mergeMetadataFields(input),
      ),
    };
    const policy = {
      getMatchingRules: async () => metadataMatchingRulesSchema.parse({}),
      getProviderFieldPriorities: async () =>
        new Map([
          ["title", ["fixture-video"]],
          ["description", ["fixture-video"]],
          ["studio", ["fixture-video"]],
          ["genres", ["fixture-video"]],
          ["releaseDate", []],
        ]),
    };
    await runMovieMetadataResolution(
      files as unknown as FileService,
      movies as unknown as MoviesService,
      metadata as unknown as MetadataService,
      policy as unknown as MetadataPolicyService,
      {
        fileId: "file",
        movieId: "movie",
        representationId: "representation",
        manifestationId: "manifestation",
      },
    );
    expect(metadata.refreshMetadata).toHaveBeenCalledWith(
      "movie",
      "movie",
      expect.objectContaining({
        hints: { title: "Fixture Movie", year: "2024" },
      }),
      "video",
    );
    expect(movies.applyIngestedMetadata).toHaveBeenCalledWith(
      "movie",
      expect.objectContaining({
        merged: expect.objectContaining({
          title: "Provider Movie",
          studio: "Fixture Studio",
          genres: ["Fantasy"],
          releaseDate: "2024",
          description: undefined,
        }),
      }),
    );
  });
});
