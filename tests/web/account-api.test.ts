import { afterEach, expect, it, vi } from "vitest";
import { accountApi } from "../../src/web/app/useAccountApi";
afterEach(() => vi.unstubAllGlobals());
it("binds requests to the originating tab and preserves JSON and multipart headers", async () => {
  const calls: Headers[] = [];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    calls.push(new Headers(init.headers));
    return Response.json({ data: null });
  });
  const request = accountApi("owner");
  const init = { method: "POST", headers: { "X-Trace": "check" }, body: "{}" };
  await request("/downloads", init);
  await accountApi("next")("/downloads", {
    method: "POST",
    body: new FormData(),
  });
  await request("/search/tags", init);
  expect(calls.map((h) => h.get("x-feylore-expected-user-id"))).toEqual([
    "owner",
    "next",
    "owner",
  ]);
  expect(calls[0]?.get("x-trace")).toBe("check");
  expect(calls[0]?.get("content-type")).toBe("application/json");
  expect(calls[1]?.has("content-type")).toBe(false);
  expect(init.headers).toEqual({ "X-Trace": "check" });
});
