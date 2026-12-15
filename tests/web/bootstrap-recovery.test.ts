import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bootstrapFailure,
  createBootstrapRequest,
} from "../../src/web/app/bootstrap-request";
import { api } from "../../src/web/app/api";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const failure = (status: number, retryAt?: number) =>
  Object.assign(new Error("Unavailable"), { status, retryAt });

describe("bootstrap recovery", () => {
  it("distinguishes expired sessions, denial, rate limiting, network and server failure", () => {
    expect(
      [401, 403, 429, 503].map((status) => bootstrapFailure(failure(status))),
    ).toEqual(["expired", "forbidden", "rateLimited", "unavailable"]);
    expect(bootstrapFailure(new TypeError("fetch failed"))).toBe("network");
  });
  it("deduplicates concurrent refreshes including Retry-After and limits retries", async () => {
    vi.useFakeTimers();
    const load = vi
      .fn()
      .mockRejectedValueOnce(failure(429, Date.now() + 5000))
      .mockResolvedValue("account");
    const request = createBootstrapRequest(load);
    const first = request.run();
    expect(request.run()).toBe(first);
    await vi.advanceTimersByTimeAsync(4999);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(first).resolves.toBe("account");
    expect(load).toHaveBeenCalledTimes(2);
    const unavailable = vi.fn().mockRejectedValue(failure(503));
    const result = createBootstrapRequest(unavailable).run();
    const assertion = expect(result).rejects.toMatchObject({ status: 503 });
    await vi.runAllTimersAsync();
    await assertion;
    expect(unavailable).toHaveBeenCalledTimes(3);
  });
  it("does not retry authorization failures or wait indefinitely for long cooldowns", async () => {
    for (const status of [401, 403, 422]) {
      const load = vi.fn().mockRejectedValue(failure(status));
      await expect(createBootstrapRequest(load).run()).rejects.toMatchObject({
        status,
      });
      expect(load).toHaveBeenCalledTimes(1);
    }
    const load = vi.fn().mockRejectedValue(failure(429, Date.now() + 120000));
    const request = createBootstrapRequest(load);
    await expect(request.run()).rejects.toMatchObject({ status: 429 });
    await expect(request.run()).rejects.toMatchObject({ status: 429 });
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("cancels delayed retries on account change without poisoning the next flight", async () => {
    vi.useFakeTimers();
    const load = vi
      .fn()
      .mockRejectedValueOnce(failure(503))
      .mockResolvedValue("new account");
    const request = createBootstrapRequest(load);
    const first = request.run();
    const assertion = expect(first).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.advanceTimersByTimeAsync(1);
    request.cancel();
    await assertion;
    await expect(request.run()).resolves.toBe("new account");
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("retains Retry-After seconds and HTTP dates on API errors", async () => {
    for (const value of ["5", new Date(Date.now() + 5000).toUTCString()]) {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockImplementation(
          async () =>
            new Response(JSON.stringify({ error: { message: "Wait" } }), {
              status: 429,
              headers: {
                "content-type": "application/json",
                "retry-after": value,
              },
            }),
        ),
      );
      const now = Date.now();
      await expect(api("/auth/me")).rejects.toMatchObject({
        status: 429,
        retryAt: expect.any(Number),
      });
      try {
        await api("/auth/me");
      } catch (error) {
        expect((error as Error & { retryAt: number }).retryAt).toBeGreaterThan(
          now + 3000,
        );
      }
    }
  });
  it("rejects a late response from an aborted account flight", async () => {
    let finish!: (value: string) => void;
    const load = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue("new account");
    const request = createBootstrapRequest(load);
    const previous = request.run();
    const rejected = expect(previous).rejects.toMatchObject({
      name: "AbortError",
    });
    request.cancel();
    await expect(request.run()).resolves.toBe("new account");
    finish("old private response");
    await rejected;
  });
});
