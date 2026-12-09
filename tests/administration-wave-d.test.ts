import { beforeAll, afterAll, afterEach, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  createIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { ALL_PERMISSIONS, PERMISSIONS } from "../src/shared/permissions.js";
import * as outbound from "../src/server/modules/metadata/outbound-fetch.js";
import { taskEligibility } from "../src/server/modules/jobs/eligibility.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
import { TaskOperations } from "../src/server/modules/jobs/operations.js";
import { executionScope } from "../src/server/db/execution-fence.js";

it("preserves baseline Member creation without allowing a modified Member role to bypass grant ceilings", async () => {
  const name = await role([PERMISSIONS.USERS_WRITE]),
    id = await create([name]),
    cookie = await login(id),
    before = await test.ctx.roleAdmin.getRole("member");
  const input = {
    email: `${prefix}baseline@test.local`,
    username: prefix + "baseline",
    displayName: "Baseline",
  };
  expect((await request("/users", "POST", input, cookie)).statusCode).toBe(200);
  try {
    await test.ctx.roleAdmin.setRolePermissions(
      "member",
      [...before.permissions, PERMISSIONS.SYSTEM_SETTINGS_WRITE],
      test.userId,
    );
    expect(
      (
        await request(
          "/users",
          "POST",
          {
            ...input,
            email: `${prefix}unsafe@test.local`,
            username: prefix + "unsafe",
          },
          cookie,
        )
      ).statusCode,
    ).toBe(403);
  } finally {
    await test.ctx.roleAdmin.setRolePermissions(
      "member",
      before.permissions,
      test.userId,
    );
  }
});
let test: IngestTestContext;
const prefix = "d" + randomUUID().replaceAll("-", "").slice(0, 10);
const userIds: string[] = [],
  roleNames: string[] = [];
beforeAll(async () => {
  test = await createIngestTestContext(`${prefix}@test.local`);
  // Exercise enqueue/scheduling boundaries separately from mocked release checks.
  // No delivery handler may race those checks or make an unmocked network call.
  await test.ctx.jobs.execution.stop();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  if (!test) return;
  await test.pool.query(
    "DELETE FROM task_schedules WHERE preset_key='builtin:update-check'",
  );
  await test.pool.query(
    "DELETE FROM system_settings WHERE key LIKE 'system.updates.%'",
  );
  await test.pool.query("DELETE FROM ingest_roots WHERE id=$1", [
    test.ingestRootId,
  ]);
  await test.app.close();
  await fs.rm(test.libraryRoot, { recursive: true, force: true });
  await fs.rm(test.ingestRoot, { recursive: true, force: true });
});
const request = (
  url: string,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "GET",
  payload?: unknown,
  cookie = test.cookie,
) =>
  test.app.inject({
    method,
    url: "/api/v1" + url,
    headers: { cookie, "content-type": "application/json" },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
async function create(roles = ["member"]) {
  const name = prefix + userIds.length;
  const data = await test.ctx.userAdmin.createUser(
    {
      email: `${name}@test.local`,
      username: name,
      displayName: name,
      password: "password123",
      roleNames: roles,
    },
    test.userId,
  );
  userIds.push(data.id);
  return data.id;
}
async function role(permissions: string[]) {
  const name = prefix + "-role-" + roleNames.length;
  await test.ctx.roleAdmin.create({ name, permissions }, test.userId);
  roleNames.push(name);
  return name;
}
async function login(id: string) {
  const user = await test.ctx.userAdmin.getUser(id);
  const r = await request("/auth/login", "POST", {
    email: user.email,
    password: "password123",
  });
  expect(r.statusCode, r.body).toBe(200);
  return String(r.headers["set-cookie"]).split(";")[0];
}
async function resetCheck() {
  await test.pool.query(
    "DELETE FROM system_settings WHERE key='system.updates.observation.v1'",
  );
}
const release = (tag = "v99.0.0", extra = {}) => ({
  id: 990,
  tag_name: tag,
  draft: false,
  prerelease: tag.includes("-"),
  html_url: `https://github.com/feylore-media/feylore/releases/tag/${tag}`,
  body: "<script>not executable</script>",
  published_at: "2026-12-01T00:00:00Z",
  ...extra,
});
function feed(body: unknown, status = 200, headers = new Headers()) {
  return vi
    .spyOn(outbound, "outboundFetch")
    .mockResolvedValue({ status, headers, body: JSON.stringify(body) });
}
it("creates accounts, validates roles and searches bounded pages without exposing secrets", async () => {
  const id = await create();
  const page = await request(`/users?q=${prefix}&limit=1`);
  expect(page.statusCode, page.body).toBe(200);
  expect(page.json().data).toHaveLength(1);
  expect(page.json().nextCursor).toBeTruthy();
  const next = await request(
    `/users?q=${prefix}&limit=1&cursor=${page.json().nextCursor}`,
  );
  expect(next.json().data[0].id).not.toBe(page.json().data[0].id);
  const detail = await request(`/users/${id}`);
  expect(detail.json().data.hasPassword).toBe(true);
  expect(detail.json().data.effectivePermissions).toContain(
    PERMISSIONS.BOOKS_READ,
  );
  expect(detail.body).not.toMatch(/passwordHash|password123|tokenEncrypted/);
  const repeated = await request(`/users/${id}/roles`, "PUT", {
    roleNames: ["member", "member"],
  });
  expect(repeated.statusCode, repeated.body).toBe(200);
  expect(repeated.json().data.user.roleNames).toEqual(["member"]);
  await expect(
    test.ctx.userAdmin.createUser(
      {
        email: prefix + "unknown@test.local",
        username: prefix + "unknown",
        displayName: "Unknown",
        roleNames: ["does-not-exist"],
      },
      test.userId,
    ),
  ).rejects.toThrow("Unknown role");
  expect((await request("/users?limit=1000")).statusCode).toBe(400);
});
it("previews deletion, deletes an empty account and preserves shared ownership", async () => {
  const empty = await create();
  expect((await test.ctx.userAdmin.impact(empty)).deletionBlocked).toBe(false);
  expect(
    (await request(`/users/${empty}`, "DELETE", { confirm: true })).statusCode,
  ).toBe(200);
  const owner = await create(),
    shelf = randomUUID();
  await test.pool.query(
    "INSERT INTO shelves(id,owner_user_id,name,visibility) VALUES($1,$2,'private fixture','private')",
    [shelf, owner],
  );
  expect((await test.ctx.userAdmin.impact(owner)).deletionBlocked).toBe(true);
  expect(
    (await request(`/users/${owner}`, "DELETE", { confirm: true })).statusCode,
  ).toBe(409);
  expect(
    (await test.pool.query("SELECT id FROM shelves WHERE id=$1", [shelf]))
      .rowCount,
  ).toBe(1);
  await test.pool.query("DELETE FROM shelves WHERE id=$1", [shelf]);
});
it("revokes sessions on disable and password reset, and reactivates without restoring sessions", async () => {
  const id = await create(),
    cookie = await login(id);
  expect(
    (await request(`/users/${id}/disable`, "POST", { disabled: true }))
      .statusCode,
  ).toBe(200);
  expect(
    (await request("/auth/me", "GET", undefined, cookie)).json().data.user,
  ).toBeNull();
  expect(
    (await request(`/users/${id}/disable`, "POST", { disabled: false }))
      .statusCode,
  ).toBe(200);
  const fresh = await login(id);
  expect(
    (await request(`/users/${id}`, "PATCH", { password: "changed123" }))
      .statusCode,
  ).toBe(200);
  expect(
    (await request("/auth/me", "GET", undefined, fresh)).json().data.user,
  ).toBeNull();
});
it("rejects stale account edits without discarding the newer account state", async () => {
  const id = await create(),
    before = await test.ctx.userAdmin.getUser(id);
  await test.ctx.userAdmin.updateUser(
    id,
    { displayName: "Changed" },
    test.userId,
    before.token,
  );
  expect(
    (
      await request(`/users/${id}`, "PATCH", {
        displayName: "Overwritten",
        token: before.token,
      })
    ).statusCode,
  ).toBe(409);
  expect((await test.ctx.userAdmin.getUser(id)).displayName).toBe("Changed");
});
it("blocks direct access, assignment, credential takeover and role grant escalation", async () => {
  const limitedRole = await role([
    PERMISSIONS.USERS_READ,
    PERMISSIONS.USERS_WRITE,
    PERMISSIONS.USERS_ROLES_ASSIGN,
    PERMISSIONS.ROLES_READ,
    PERMISSIONS.ROLES_WRITE,
  ]);
  const id = await create([limitedRole]),
    cookie = await login(id);
  for (const path of ["/audit", "/audit/export", "/admin/system/updates"])
    expect((await request(path, "GET", undefined, cookie)).statusCode).toBe(
      403,
    );
  expect(
    (
      await request(
        `/users/${id}/roles`,
        "PUT",
        { roleNames: ["admin"] },
        cookie,
      )
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await request(
        `/users/${test.userId}`,
        "PATCH",
        { password: "takeover123" },
        cookie,
      )
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await request(
        "/roles",
        "POST",
        {
          name: prefix + "-escalate",
          permissions: [PERMISSIONS.SYSTEM_SETTINGS_WRITE],
        },
        cookie,
      )
    ).statusCode,
  ).toBe(403);
});
it("changes effective session and queued-task authorization immediately", async () => {
  const name = await role([
      PERMISSIONS.USERS_READ,
      PERMISSIONS.SYSTEM_SETTINGS_WRITE,
    ]),
    id = await create([name]),
    cookie = await login(id);
  expect((await request("/users", "GET", undefined, cookie)).statusCode).toBe(
    200,
  );
  expect(
    await taskEligibility(
      test.pool,
      test.ctx.jobs.execution.registry,
      "system.updates.check",
      {},
      [],
      id,
    ),
  ).toBeNull();
  await test.ctx.roleAdmin.setRolePermissions(name, [], test.userId);
  expect((await request("/users", "GET", undefined, cookie)).statusCode).toBe(
    403,
  );
  expect(
    await taskEligibility(
      test.pool,
      test.ctx.jobs.execution.registry,
      "system.updates.check",
      {},
      [],
      id,
    ),
  ).toBe("actor_permission_revoked");
  await test.ctx.userAdmin.setDisabled(id, true, test.userId);
  expect(
    await taskEligibility(
      test.pool,
      test.ctx.jobs.execution.registry,
      "system.updates.check",
      {},
      [],
      id,
    ),
  ).toBe("actor_permission_revoked");
});
it("clones a role, previews affected accounts, rejects stale edits and removes only unused custom roles", async () => {
  const name = await role([PERMISSIONS.USERS_READ]);
  const id = await create([name]),
    impact = await test.ctx.roleAdmin.impact(name);
  expect(impact.assignedUsers).toBe(1);
  const clone = await role(
    (await test.ctx.roleAdmin.getRole(name)).permissions,
  );
  expect((await test.ctx.roleAdmin.getRole(clone)).permissions).toEqual([
    PERMISSIONS.USERS_READ,
  ]);
  await test.ctx.roleAdmin.setRolePermissions(
    name,
    [PERMISSIONS.BOOKS_READ],
    test.userId,
    impact.token,
  );
  await expect(
    test.ctx.roleAdmin.setRolePermissions(name, [], test.userId, impact.token),
  ).rejects.toThrow("preview again");
  await expect(
    test.ctx.roleAdmin.remove(
      name,
      test.userId,
      (await test.ctx.roleAdmin.impact(name)).token,
    ),
  ).rejects.toThrow("Reassign");
  await test.ctx.userAdmin.setUserRoles(id, ["member"], test.userId);
  await test.ctx.roleAdmin.remove(
    name,
    test.userId,
    (await test.ctx.roleAdmin.impact(name)).token,
  );
  await expect(
    test.ctx.roleAdmin.remove(
      "member",
      test.userId,
      (await test.ctx.roleAdmin.impact("member")).token,
    ),
  ).rejects.toThrow("Built-in");
});
it("protects the final effective custom administrator under concurrent role mutations and ignores disabled administrators", async () => {
  const full = await role([...ALL_PERMISSIONS]),
    a = await create([full]),
    b = await create([full]);
  const active = (
    await test.pool.query(
      "SELECT id FROM users WHERE disabled_at IS NULL AND id<>ALL($1::uuid[])",
      [[a, b]],
    )
  ).rows.map((r) => r.id);
  await test.pool.query(
    "UPDATE users SET disabled_at=now() WHERE id=ANY($1::uuid[])",
    [active],
  );
  try {
    const results = await Promise.allSettled([
      test.ctx.userAdmin.setUserRoles(a, ["member"], a),
      test.ctx.userAdmin.setUserRoles(b, ["member"], b),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected");
    expect(failed?.status === "rejected" && failed.reason.message).toContain(
      "final active effective",
    );
    const admin = (await test.ctx.userAdmin.getUser(a)).roleNames.includes(full)
      ? a
      : b;
    await expect(
      test.ctx.roleAdmin.setRolePermissions(full, [], admin),
    ).rejects.toThrow("final active effective");
  } finally {
    await test.pool.query(
      "UPDATE users SET disabled_at=NULL WHERE id=ANY($1::uuid[])",
      [active],
    );
  }
});
it("audits successful and denied admin changes with filters, bounded redacted export and legacy redaction", async () => {
  const id = randomUUID();
  await test.pool.query(
    "INSERT INTO audit_events(id,type,payload) VALUES($1,'fixture.legacy',$2)",
    [
      id,
      {
        password: "audit-secret",
        journal: "privatejournal",
        nested: { credential: "hidden" },
      },
    ],
  );
  const legacy = await request("/audit/export?action=fixture.legacy&limit=1");
  expect(legacy.statusCode, legacy.body).toBe(200);
  expect(legacy.json().data[0].outcome).toBe("recorded");
  expect(legacy.body).not.toMatch(/audit-secret|privatejournal|hidden/);
  expect(legacy.headers["cache-control"]).toBe("private, no-store");
  const denied = await request(`/users/${test.userId}/disable`, "POST", {
    disabled: true,
  });
  expect(denied.statusCode).toBe(403);
  const page = await request(
    `/audit?actor=${test.userId}&outcome=denied&limit=1`,
  );
  expect(page.json().data).toHaveLength(1);
  expect(page.json().data[0]).toMatchObject({
    actorUserId: test.userId,
    outcome: "denied",
    resourceType: "/api/v1/users/:id/disable",
  });
  expect(page.json().data[0].payload.requestId).toBeTruthy();
  const before = (await test.pool.query("SELECT count(*) FROM audit_events"))
    .rows[0].count;
  await test.pool.query("DELETE FROM operational_logs");
  expect(
    (await test.pool.query("SELECT count(*) FROM audit_events")).rows[0].count,
  ).toBe(before);
  await applyStartupMigrations(test.pool);
  expect(
    (await request("/audit?action=fixture.legacy")).json().data[0].id,
  ).toBe(id);
});
it("persists update settings through shared schedules, validates invalid configuration and rejects stale settings", async () => {
  const before = await test.ctx.updates.settings();
  const saved = await test.ctx.updates.save(
    { ...before, scheduleEnabled: true, notifications: true },
    test.userId,
  );
  expect(saved.revision).toBe(before.revision + 1);
  const schedules = (
    await test.pool.query(
      "SELECT * FROM task_schedules WHERE preset_key='builtin:update-check'",
    )
  ).rows;
  expect(schedules).toHaveLength(1);
  expect(schedules[0]).toMatchObject({
    task: "system.updates.check",
    enabled: true,
    actor_user_id: test.userId,
  });
  await expect(test.ctx.updates.save(before, test.userId)).rejects.toThrow(
    "changed",
  );
  await expect(
    test.ctx.updates.save({ ...saved, cron: "invalid" }, test.userId),
  ).rejects.toThrow();
  expect((await test.ctx.updates.settings()).revision).toBe(saved.revision);
});
it("compares releases, uses only the official outbound source and deduplicates optional notifications", async () => {
  vi.stubEnv("FEYLORE_VERSION", "1.0.0");
  await resetCheck();
  const mock = feed([release()]);
  const first = await test.ctx.updates.check(new AbortController().signal);
  expect(first).toMatchObject({
    available: true,
    failure: null,
    latest: { version: "99.0.0" },
  });
  expect(mock.mock.calls[0][0]).toBe(
    "https://api.github.com/repos/feylore-media/feylore/releases?per_page=30&page=1",
  );
  const count = () =>
    test.pool.query(
      "SELECT count(*)::int n FROM notifications WHERE dedupe_key='application-update:990:stable'",
    );
  const before = (await count()).rows[0].n;
  expect(before).toBeGreaterThan(0);
  await resetCheck();
  await test.ctx.updates.check(new AbortController().signal);
  expect((await count()).rows[0].n).toBe(before);
});
it("handles prerelease channel, development versions, no release and bounded retry budgets", async () => {
  const settings = await test.ctx.updates.settings();
  await test.ctx.updates.save(
    { ...settings, channel: "prerelease", notifications: false },
    test.userId,
  );
  await resetCheck();
  feed([release("v99.1.0-rc.1")]);
  vi.stubEnv("FEYLORE_VERSION", "development");
  expect(
    await test.ctx.updates.check(new AbortController().signal),
  ).toMatchObject({
    available: null,
    channel: "prerelease",
    latest: { version: "99.1.0-rc.1" },
  });
  vi.restoreAllMocks();
  await resetCheck();
  const mock = feed([]);
  expect(
    await test.ctx.updates.check(new AbortController().signal),
  ).toMatchObject({ latest: null, failure: null });
  await test.ctx.updates.check(new AbortController().signal);
  expect(mock).toHaveBeenCalledTimes(1);
});
it.each([
  [404, "repository_unavailable"],
  [403, "rate_limited"],
  [429, "rate_limited"],
  [503, "upstream_unavailable"],
] as const)(
  "records failed release response %i without losing cached release information",
  async (status, failure) => {
    await resetCheck();
    feed([release()]);
    await test.ctx.updates.check(new AbortController().signal);
    await test.pool.query(
      "UPDATE system_settings SET value=jsonb_set(value,'{retryAt}','\"2000-01-01T00:00:00Z\"') WHERE key='system.updates.observation.v1'",
    );
    vi.restoreAllMocks();
    feed({}, status, new Headers({ "retry-after": "1200" }));
    const value = await test.ctx.updates.check(new AbortController().signal);
    expect(value).toMatchObject({
      failure,
      available: null,
      latest: { version: "99.0.0" },
    });
    expect(value?.lastSuccessAt).toBeTruthy();
  },
);
it("records offline failure and exposes no private build or credential data", async () => {
  await resetCheck();
  vi.spyOn(outbound, "outboundFetch").mockRejectedValue(
    new Error("secret network detail"),
  );
  expect(
    await test.ctx.updates.check(new AbortController().signal),
  ).toMatchObject({ failure: "offline_or_invalid_response" });
  const r = await request("/admin/system/updates");
  expect(r.statusCode, r.body).toBe(200);
  expect(r.body).not.toContain("secret network detail");
});
it("enqueues manual checks through the shared durable task boundary", async () => {
  await test.ctx.jobs.execution.stop();
  const prior = (
    await test.pool.query(
      "SELECT id,actor_user_id FROM job_runs WHERE type='system.updates.check' AND status IN ('queued','running') LIMIT 1",
    )
  ).rows[0];
  const r = await request("/admin/system/updates/check", "POST", {});
  expect(r.statusCode, r.body).toBe(202);
  expect(
    (
      await test.pool.query(
        "SELECT type,actor_user_id FROM job_runs WHERE id=$1",
        [r.json().data.id],
      )
    ).rows[0],
  ).toMatchObject({
    type: "system.updates.check",
    actor_user_id: prior?.actor_user_id ?? test.userId,
  });
  const coalesced = await request("/admin/system/updates/check", "POST", {});
  expect(coalesced.json().data.id).toBe(r.json().data.id);
});

it("uses interval schedules edited through the shared service as the effective update configuration", async () => {
  const current = await test.ctx.updates.settings();
  await test.ctx.updates.save(
    { ...current, scheduleTrigger: "interval", intervalMinutes: 1440 },
    test.userId,
  );
  const row = (
    await test.pool.query(
      "SELECT * FROM task_schedules WHERE preset_key='builtin:update-check'",
    )
  ).rows[0];
  expect(row).toMatchObject({
    trigger_kind: "interval",
    interval_minutes: 1440,
    cron: null,
  });
  expect(await test.ctx.updates.settings()).toMatchObject({
    scheduleTrigger: "interval",
    intervalMinutes: 1440,
  });
  const operations = new TaskOperations(test.ctx.db, test.ctx.jobs);
  const accepted = await operations.runSchedule(row.id, test.userId);
  expect(accepted).toBeTruthy();
  const schedule = await test.ctx.updates.settings();
  await test.pool.query(
    "UPDATE task_schedules SET interval_minutes=2880,revision=revision+1 WHERE id=$1",
    [row.id],
  );
  expect(await test.ctx.updates.settings()).toMatchObject({
    intervalMinutes: 2880,
  });
  await expect(test.ctx.updates.save(schedule, test.userId)).rejects.toThrow(
    "changed",
  );
});

it("offers assignment choices without requiring permission to administer the role catalog", async () => {
  const name = await role([
    PERMISSIONS.USERS_READ,
    PERMISSIONS.USERS_ROLES_ASSIGN,
  ]);
  const id = await create([name]),
    cookie = await login(id);
  const response = await request(
    "/users/role-options",
    "GET",
    undefined,
    cookie,
  );
  expect(response.statusCode, response.body).toBe(200);
  expect(
    response.json().data.some((r: { name: string }) => r.name === name),
  ).toBe(true);
  expect(
    response.json().data.some((r: { name: string }) => r.name === "admin"),
  ).toBe(false);
  expect((await request("/roles", "GET", undefined, cookie)).statusCode).toBe(
    403,
  );
});

it("fences cancelled update observation writes, releases the check lock and correlates successful worker audit", async () => {
  const run = randomUUID(),
    attempt = randomUUID(),
    controller = new AbortController();
  await test.pool.query(
    "INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,status,execution_id,lease_until,actor_user_id) VALUES($1::uuid,'system.updates.check',$1::text,$1::text,$1::uuid,'running',$2,now()+interval '1 minute',$3)",
    [run, attempt, test.userId],
  );
  try {
    await resetCheck();
    vi.spyOn(outbound, "outboundFetch").mockImplementation(async () => {
      await test.pool.query(
        "UPDATE job_runs SET cancel_requested_at=now() WHERE id=$1",
        [run],
      );
      return { status: 200, body: "[]", headers: new Headers() };
    });
    await expect(
      executionScope.run(
        { runId: run, attemptId: attempt, correlationId: run, controller },
        () => test.ctx.updates.check(controller.signal),
      ),
    ).rejects.toThrow("ownership");
    expect(await test.ctx.updates.observation()).toBeNull();
    expect(controller.signal.aborted).toBe(true);
    vi.restoreAllMocks();
    feed([]);
    await test.pool.query(
      "UPDATE job_runs SET cancel_requested_at=NULL WHERE id=$1",
      [run],
    );
    const nextController = new AbortController();
    expect(
      await executionScope.run(
        {
          runId: run,
          attemptId: attempt,
          correlationId: run,
          controller: nextController,
        },
        () => test.ctx.updates.check(nextController.signal),
      ),
    ).toMatchObject({ failure: null });
    const audit = (
      await test.pool.query(
        "SELECT actor_user_id,payload FROM audit_events WHERE type='system.updates.checked' AND payload->>'runId'=$1",
        [run],
      )
    ).rows[0];
    expect(audit).toMatchObject({
      actor_user_id: test.userId,
      payload: { runId: run, attemptId: attempt, correlationId: run },
    });
  } finally {
    await test.pool.query("DELETE FROM job_runs WHERE id=$1", [run]);
  }
});
