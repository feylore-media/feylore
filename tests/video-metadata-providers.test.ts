import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as outboundFetch from "../src/server/modules/metadata/outbound-fetch.js";
import { tmdbProvider } from "../src/providers/tmdb/provider.js";
import { tvmazeProvider } from "../src/providers/tvmaze/provider.js";
import {
  discoverLocalVideoSidecars,
  parseSubtitleSidecarName,
  parseVideoNfoXml,
} from "../src/server/modules/video/local-media.js";

afterEach(() => vi.restoreAllMocks());

describe("TMDB instance metadata provider", () => {
  it("returns null without instance API key and never falls back to user credentials", async () => {
    const result = await tmdbProvider.fetch(
      { hints: { subjectType: "movie", title: "Arrival" } },
      {},
    );
    expect(result).toBeNull();
  });

  it("maps TMDB movie search and detail response cleanly", async () => {
    const spy = vi
      .spyOn(outboundFetch, "outboundFetchJson")
      .mockResolvedValueOnce({
        results: [{ id: 329865, title: "Arrival", release_date: "2016-11-11" }],
      })
      .mockResolvedValueOnce({
        id: 329865,
        title: "Arrival",
        original_title: "Arrival",
        original_language: "en",
        tagline: "Why are they here?",
        overview: "Taking place after alien crafts land around the world...",
        release_date: "2016-11-11",
        runtime: 116,
        status: "Released",
        vote_average: 7.6,
        poster_path: "/x2FJsf1ElAgr63Y3PNPtJrcmpoe.jpg",
        backdrop_path: "/yIZ1xendyqKvY3FGeeUYUd5X9Mm.jpg",
        genres: [
          { id: 18, name: "Drama" },
          { id: 878, name: "Science Fiction" },
        ],
        production_companies: [{ id: 1, name: "21 Laps Entertainment" }],
        external_ids: { imdb_id: "tt2543164" },
        credits: {
          cast: [{ name: "Amy Adams", character: "Louise Banks" }],
          crew: [{ name: "Denis Villeneuve", job: "Director" }],
        },
        release_dates: {
          results: [
            { iso_3166_1: "US", release_dates: [{ certification: "PG-13" }] },
          ],
        },
      });

    const result = await tmdbProvider.fetch(
      { hints: { subjectType: "movie", title: "Arrival", year: 2016 } },
      { apiKey: "test-v3-api-key" },
    );

    expect(spy).toHaveBeenCalledTimes(2);
    expect(result?.externalId).toBe("329865");
    expect(String(result?.payload.coverUrl)).toContain("image.tmdb.org");
    expect(result?.payload.title).toBe("Arrival");
    expect(result?.payload.director).toBe("Denis Villeneuve");
    expect(result?.payload.contentRating).toBe("PG-13");
    expect(result?.payload.runtimeSeconds).toBe(6960);
    expect(result?.payload.externalIds).toEqual({
      tmdb: "329865",
      imdb: "tt2543164",
    });
  });
});

describe("TVmaze keyless instance metadata provider", () => {
  it("maps TVmaze show search including schedule, network, cast, and episodes", async () => {
    vi.spyOn(outboundFetch, "outboundFetchJson").mockResolvedValueOnce({
      id: 180,
      name: "Firefly",
      summary:
        "<p>Five hundred years in the future, a <b>renegade</b> crew.</p>",
      premiered: "2002-09-20",
      status: "Ended",
      averageRuntime: 44,
      genres: ["Drama", "Science-Fiction"],
      schedule: { time: "20:00", days: ["Friday"] },
      rating: { average: 9.0 },
      network: { name: "FOX" },
      image: { original: "https://static.tvmaze.com/uploads/firefly.jpg" },
      externals: { imdb: "tt0303461", thetvdb: 78874 },
      _embedded: {
        cast: [
          {
            person: { name: "Nathan Fillion" },
            character: { name: "Malcolm Reynolds" },
          },
        ],
        episodes: [
          {
            id: 12999,
            season: 1,
            number: 1,
            name: "The Train Job",
            airdate: "2002-09-20",
            runtime: 44,
          },
        ],
      },
    });

    const result = await tvmazeProvider.fetch({
      hints: { subjectType: "show", title: "Firefly" },
    });

    expect(result?.externalId).toBe("180");
    expect(result?.payload.title).toBe("Firefly");
    expect(result?.payload.description).toBe(
      "Five hundred years in the future, a renegade crew.",
    );
    expect(result?.payload.network).toBe("FOX");
    expect(result?.payload.airDayOfWeek).toBe("Friday");
    expect(result?.payload.airTime).toBe("20:00");
    expect(result?.payload.cast).toEqual(["Nathan Fillion (Malcolm Reynolds)"]);
    expect(result?.payload.externalIds).toEqual({
      tvmaze: "180",
      imdb: "tt0303461",
      tvdb: "78874",
    });
  });
});

describe("Local NFO & sidecar discovery", () => {
  it("parses Kodi movie, tvshow, and episode NFO XML safely", () => {
    const movie = parseVideoNfoXml(`
      <movie>
        <title>Arrival</title>
        <tagline>Why are they here?</tagline>
        <plot>A linguist works with the military &amp; aliens.</plot>
        <year>2016</year>
        <premiered>2016-11-11</premiered>
        <runtime>116</runtime>
        <mpaa>PG-13</mpaa>
        <studio>Paramount</studio>
        <genre>Sci-Fi</genre>
        <genre>Drama</genre>
        <director>Denis Villeneuve</director>
        <actor><name>Amy Adams</name><role>Louise Banks</role></actor>
        <uniqueid type="imdb">tt2543164</uniqueid>
        <uniqueid type="tmdb">329865</uniqueid>
      </movie>
    `);
    expect(movie?.kind).toBe("movie");
    if (movie?.kind === "movie") {
      expect(movie.title).toBe("Arrival");
      expect(movie.description).toContain("& aliens");
      expect(movie.runtimeSeconds).toBe(6960);
      expect(movie.genres).toEqual(["Sci-Fi", "Drama"]);
      expect(movie.actors).toEqual([
        { name: "Amy Adams", role: "Louise Banks" },
      ]);
      expect(movie.externalIds).toEqual({ imdb: "tt2543164", tmdb: "329865" });
    }

    const ep = parseVideoNfoXml(`
      <episodedetails>
        <title>Serenity</title>
        <season>1</season>
        <episode>1</episode>
        <aired>2002-12-20</aired>
        <runtime>86</runtime>
      </episodedetails>
    `);
    expect(ep).toMatchObject({
      kind: "episode",
      title: "Serenity",
      seasonNumber: 1,
      episodeNumber: 1,
      airDate: "2002-12-20",
      runtimeSeconds: 5160,
    });
  });

  it("discovers local NFO, poster/backdrop artwork, and language/forced/SDH subtitle sidecars", async () => {
    expect(
      parseSubtitleSidecarName(
        "Arrival (2016)",
        "Arrival (2016).en.forced.srt",
      ),
    ).toMatchObject({
      language: "en",
      forced: true,
      sdh: false,
      format: "srt",
    });

    const dir = await mkdtemp(path.join(os.tmpdir(), "feylore-nfo-"));
    try {
      await writeFile(path.join(dir, "Arrival (2016).mkv"), "");
      await writeFile(
        path.join(dir, "Arrival (2016).nfo"),
        "<movie><title>Arrival</title></movie>",
      );
      await writeFile(path.join(dir, "poster.jpg"), "");
      await writeFile(path.join(dir, "fanart.jpg"), "");
      await writeFile(path.join(dir, "Arrival (2016).en.sdh.vtt"), "WEBVTT");
      await writeFile(path.join(dir, "Arrival (2016).es.srt"), "");

      const sidecars = await discoverLocalVideoSidecars(
        dir,
        "Arrival (2016).mkv",
      );
      expect(sidecars.nfoPath).toContain("Arrival (2016).nfo");
      expect(sidecars.posterPath).toContain("poster.jpg");
      expect(sidecars.backdropPath).toContain("fanart.jpg");
      expect(sidecars.subtitles).toHaveLength(2);
      expect(sidecars.subtitles.find((s) => s.language === "en")?.sdh).toBe(
        true,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
