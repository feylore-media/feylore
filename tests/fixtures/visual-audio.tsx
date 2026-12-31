import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../../src/web/app/auth-context";
import type { User } from "../../src/web/app/api";
import { createFeyloreQueryClient } from "../../src/web/query/query-client";
import { MusicArtistsPage } from "../../src/web/app/pages/music/MusicArtistsPage";
import { MusicLayout } from "../../src/web/app/pages/music/MusicLayout";
import { AppShell } from "../../src/web/app/shell";
import { AudioItemRow } from "../../src/web/components/ui/AudioItemRow";
import "../../src/web/i18n";
import "../../src/web/styles/tokens.css";
import "../../src/web/styles/themes/feylore.css";
import "../../src/web/components/ui/audio-item-row.module.css";
import "./visual-audio.css";

const names = Array.from({ length: 125 }, (_, index) => ({
  id: `artist-${String(index + 1).padStart(4, "0")}`,
  slug: `artist-${String(index + 1).padStart(4, "0")}`,
  slugStatus: "canonical" as const,
  name: `Artist ${String(index + 1).padStart(3, "0")}`,
  sortName: null,
  createdAt: new Date(Date.UTC(2025, 0, index + 1)).toISOString(),
  updatedAt: new Date(Date.UTC(2025, 0, index + 1)).toISOString(),
}));

declare global {
  interface Window {
    visualAudioRequests: string[];
  }
}
window.visualAudioRequests = [];
window.fetch = async (input, _init) => {
  const url = new URL(String(input), location.href);
  window.visualAudioRequests.push(url.pathname + url.search);
  if (url.pathname.endsWith("/modules/enabled")) {
    return new Response(
      JSON.stringify({
        data: {
          enabledModules: [
            "books",
            "audiobooks",
            "music",
            "movies",
            "tv",
            "photos",
            "ttrpg",
          ],
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  }
  if (url.pathname.endsWith("/notifications/unread-count")) {
    return new Response(JSON.stringify({ data: { count: 0 } }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  const params = url.searchParams;
  const query = (params.get("q") ?? "").toLowerCase();
  let items = names.filter((artist) =>
    artist.name.toLowerCase().includes(query),
  );
  if (params.get("order") === "desc") items = [...items].reverse();
  const limit = Number(params.get("limit") ?? 50);
  const offset = Number(params.get("cursor") ?? 0);
  const page = items.slice(offset, offset + limit);
  const nextCursor =
    offset + limit < items.length ? String(offset + limit) : null;
  return new Response(JSON.stringify({ data: page, page: { nextCursor } }), {
    headers: { "Content-Type": "application/json" },
  });
};

const user = {
  id: "visual-audio-user",
  discriminator: "2032",
  profileHandle: "listener",
  displayName: "Listener",
  email: "listener@example.invalid",
  permissions: ["music.read"],
  roleNames: [],
} as User;
const queryClient = createFeyloreQueryClient();

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <AuthContext.Provider
      value={{
        user,
        profile: null,
        loading: false,
        offline: false,
        refresh: async () => {},
        setUser: () => {},
      }}
    >
      <MemoryRouter initialEntries={["/music/artists"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/music" element={<MusicLayout />}>
              <Route path="artists" element={<MusicArtistsPage />} />
            </Route>
          </Route>
        </Routes>
        <div className="fixture">
          <section
            className="audioPreview"
            aria-label="Shared audio row examples"
          >
            <h2>Shared audio rows</h2>
            <ul>
              <AudioItemRow
                marker="01"
                title="A Quiet Constellation"
                subtitle="Mira Vale · Evening Signals"
                duration="4:32"
                playbackState={{ state: "playing", label: "Playing" }}
                actions={<button type="button">Pause</button>}
              />
              <AudioItemRow
                title="The Long Way Home"
                subtitle="Northbound Radio · Published 12 Dec 2026"
                duration="38:14"
                progress={0.42}
                actions={<button type="button">Queue</button>}
              />
            </ul>
          </section>
        </div>
      </MemoryRouter>
    </AuthContext.Provider>
  </QueryClientProvider>,
);
