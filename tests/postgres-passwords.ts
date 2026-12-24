import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import type { Command, Workspace } from "../src/lib/domain";
import { startTestInbox } from "./smtp-inbox";

type Fixture = {
  admin: string; ownerId: string;
  get: (cookie: string, path?: "workspace" | "notifications/status") => Promise<Response>;
  post: (path: "auth" | "commands", body: unknown, cookie?: string) => Promise<Response>;
  workspace: (cookie: string, command?: Command) => Promise<Workspace>;
  session: (response: Response) => Promise<string>;
  rejected: (response: Response, status: number, code?: string) => Promise<void>;
  invitationLink: (cookie: string, invitationId: string) => Promise<string>;
};

export const testPassword = (length = 12) => randomBytes(length).toString("base64url").slice(0, length);

export async function verifyPasswords({ admin, ownerId, get, post, workspace, session, rejected, invitationLink }: Fixture) {
  const connectionString = process.env.DATABASE_URL!;
  assert(["localhost", "127.0.0.1", "[::1]"].includes(new URL(connectionString).hostname));
  const db = new Client({ connectionString });
  await db.connect();
  try {
    // Expiry checks may edit only the runner's disposable schema.
    assert.match((await db.query("SELECT current_schema() AS name")).rows[0].name, /^castle_test_[a-f0-9]{24}$/);
    const inbox = await startTestInbox();
    try {
      const email = "recover@castle.example";
      const password = testPassword();
      const state = await workspace(admin, { type: "inviteUser", input: { name: "Recovery Test", email, role: "Employee" } });
      const token = await invitationLink(admin, state.invitations.find(item => item.email === email)!.id);
      const original = await session(await post("auth", { type: "join", email, password, token }));
      const employeeId = (await workspace(original)).viewerId;
      const login = (password: string) => post("auth", { type: "login", email, password });
      const change = (cookie: string, password: string) => post("auth", { type: "changePassword", password }, cookie);
      async function ok(body: unknown, cookie?: string) {
        const response = await post("auth", body, cookie);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("set-cookie"), null);
        assert.deepEqual(await response.json(), { ok: true });
      }
      async function temporary(index: number) {
        await ok({ type: "forgotPassword", email: email.toUpperCase() });
        for (let i = 0; i < 100 && !inbox.messages[index]; i++) await delay(50);
        const message = inbox.messages[index];
        assert(message && message.to === email && /^[a-zA-Z0-9]{15}$/.test(message.password));
        return message.password;
      }
      async function restricted(cookie: string) {
        await rejected(await get(cookie), 401, "PASSWORD_CHANGE_REQUIRED");
        await rejected(await get(cookie, "notifications/status"), 401, "PASSWORD_CHANGE_REQUIRED");
        await rejected(await post("commands", { type: "readAll" }, cookie), 401, "PASSWORD_CHANGE_REQUIRED");
        await rejected(await post("auth", { type: "invitationLink", invitationId: "test" }, cookie), 401, "PASSWORD_CHANGE_REQUIRED");
      }
      const reset = { type: "setMemberPassword", employeeId, revision: 0, password: testPassword() };
      await rejected(await post("auth", reset), 401);
      await rejected(await post("auth", reset, original), 403);
      await rejected(await post("auth", { ...reset, employeeId: ownerId }, admin), 403);
      await rejected(await post("auth", { ...reset, revision: 100 }, admin), 409, "STALE_ACCESS");
      for (const length of [7, 16]) {
        await rejected(await post("auth", { ...reset, password: testPassword(length) }, admin), 400, "VALIDATION_ERROR");
      }
      await rejected(await change(original, testPassword()), 401);
      await ok(reset, admin);
      await rejected(await get(original), 401);
      await rejected(await login(password), 401, "INVALID_CREDENTIALS");
      const pending = await session(await login(reset.password));
      await restricted(pending);
      await rejected(await change(pending, testPassword(16)), 400, "VALIDATION_ERROR");
      await rejected(await change(pending, reset.password), 400, "PASSWORD_REUSED");
      const chosen = testPassword(8);
      const current = await session(await change(pending, chosen));
      assert.equal((await workspace(current)).viewerId, employeeId);
      await rejected(await change(pending, testPassword()), 401);
      await rejected(await login(reset.password), 401, "INVALID_CREDENTIALS");
      console.log("Administrator reset, protected accounts, session revocation and mandatory password change passed.");

      await ok({ type: "forgotPassword", email: "unknown@castle.example" });
      const first = await temporary(0);
      await db.query("UPDATE accounts SET recovery_expires_at = now() - interval '1 minute' WHERE employee_id = $1", [employeeId]);
      await rejected(await login(first), 401, "INVALID_CREDENTIALS");
      const second = await temporary(1);
      assert(first !== second);
      await rejected(await post("auth", { type: "forgotPassword", email }), 429, "RATE_LIMITED");
      const stillValid = await session(await login(chosen));
      assert.equal((await workspace(current)).viewerId, employeeId);
      const attempts = await Promise.all([login(second), login(second)]);
      assert.deepEqual(attempts.map(r => r.status).sort(), [200, 401]);
      const response = attempts.find(r => r.ok)!;
      assert.match(response.headers.get("set-cookie") ?? "", /Max-Age=900/i);
      const limited = await session(response);
      await restricted(limited);
      await rejected(await change(limited, second), 400, "PASSWORD_REUSED");
      await rejected(await change(limited, chosen), 400, "PASSWORD_REUSED");
      const next = testPassword(15);
      const fresh = await session(await change(limited, next));
      for (const old of [current, stillValid, limited]) await rejected(await get(old), 401, "SIGN_IN_REQUIRED");
      await rejected(await login(chosen), 401, "INVALID_CREDENTIALS");
      await rejected(await login(second), 401, "INVALID_CREDENTIALS");
      await session(await login(next));
      const snapshot = JSON.stringify(await workspace(fresh));
      const history = JSON.stringify((await db.query("SELECT data FROM access_events WHERE data->>'targetId' = $1", [employeeId])).rows);
      assert(history.includes("Password reset"));
      for (const value of [reset.password, chosen, first, second, next, "scrypt-v1"]) {
        assert(!snapshot.includes(value) && !history.includes(value));
      }
      const inactive = await workspace(admin, { type: "deactivateMember", employeeId, revision: 0 });
      const revision = inactive.employees.find(p => p.id === employeeId)!.accessRevision!;
      await rejected(await post("auth", { ...reset, revision }, admin), 409, "STALE_ACCESS");
      await db.query("UPDATE auth_attempts SET expires_at = now() WHERE key_hash = $1",
        [createHash("sha256").update("recovery:" + email).digest()]);
      await ok({ type: "forgotPassword", email });
      await workspace(admin, { type: "removeMember", employeeId, revision });
      await ok({ type: "forgotPassword", email });
      await delay(200);
      assert.equal(inbox.messages.length, 2);
      console.log("Recovery mail, expiry, one-time login, inactive accounts, throttling and password privacy passed.");
    } finally { await inbox.close(); }
  } finally { await db.end(); }
}
