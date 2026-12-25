import "server-only";
import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import type { PoolClient } from "pg";
import { z } from "zod";
import { CastleError, defaultBoards, type AccessEvent, type Workspace } from "../domain";
import { hasPage, type PageId } from "../page-access";
import { loginPasswordLimits, newPasswordHint, newPasswordLimits } from "../password-policy";
import { acceptVerifiedInvitation } from "../workspace";
import { database, loadWorkspace, lockWorkspace, saveWorkspace, transaction } from "./database";
import { getPasswordMailer } from "./password-mail";

const email = z.string().trim().max(254).email().toLowerCase();
const password = z.string().min(newPasswordLimits.minLength, newPasswordHint).max(newPasswordLimits.maxLength, newPasswordHint);
const authSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("login"), email, password: z.string().min(1).max(loginPasswordLimits.maxLength) }),
  z.strictObject({ type: z.literal("forgotPassword"), email }),
  z.strictObject({ type: z.literal("changePassword"), password }),
  z.strictObject({ type: z.literal("setMemberPassword"), employeeId: z.string().trim().min(1).max(120),
    revision: z.number().int().nonnegative(), password }),
  z.strictObject({ type: z.literal("logout") }),
  z.strictObject({ type: z.literal("setup"), name: z.string().trim().min(1).max(180),
    email, password, code: z.string().trim().min(1).max(256) }),
  z.strictObject({ type: z.literal("invitationLink"), invitationId: z.string().min(1).max(120) }),
  z.strictObject({ type: z.literal("join"), email, password, token: z.string().min(1).max(128) }),
]);

const digest = (value: string) => createHash("sha256").update(value).digest();
const newToken = () => randomBytes(32).toString("base64url");
const sessionSeconds = 7 * 24 * 60 * 60;
const changeSeconds = 15 * 60;
// All queries using this predicate alias the authenticated employee as e.
export const activeEmployeeSql = "COALESCE(e.data->>'accessStatus', 'active') = 'active'";
// Keep people who cannot use Messages out of chat contacts, new conversations and calls.
export const messagingEmployeeSql = `(${activeEmployeeSql} AND
  (e.role = 'Administrator' OR COALESCE(e.data->'pageAccess'->>'messages', 'true') = 'true'))`;
const invalidCredentials = () => new CastleError("Check your email address and password.", "INVALID_CREDENTIALS", 401);

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

async function encode(password: string) {
  const salt = randomBytes(16).toString("hex");
  return "scrypt-v1:" + salt + ":" + (await derive(password, salt)).toString("hex");
}

async function verify(password: string, stored?: string) {
  // Run the same expensive step for an unknown email.
  const [version, salt, expected] = stored?.split(":") ?? ["", "0".repeat(32), "0".repeat(128)];
  const actual = await derive(password, salt);
  return version === "scrypt-v1" && timingSafeEqual(actual, Buffer.from(expected, "hex"));
}

export async function limitAttempts(key: string, limit: number, db: Pick<PoolClient, "query"> = database()) {
  // Login attempts run outside the login transaction so failures cannot roll back the throttle.
  const result = await db.query(`INSERT INTO auth_attempts(key_hash, attempts, expires_at)
    VALUES ($1, 1, now() + interval '5 minutes') ON CONFLICT (key_hash) DO UPDATE SET
      attempts = CASE WHEN auth_attempts.expires_at <= now() THEN 1 ELSE auth_attempts.attempts + 1 END,
      expires_at = CASE WHEN auth_attempts.expires_at <= now() THEN EXCLUDED.expires_at ELSE auth_attempts.expires_at END
    RETURNING attempts`, [digest(key)]);
  if (result.rows[0].attempts > limit) {
    throw new CastleError("Too many attempts. Try again in five minutes.", "RATE_LIMITED", 429);
  }
}

export async function sessionViewer(db: PoolClient, session: string, ...pages: PageId[]) {
  if (session) {
    // Workspace writers take the workspace lock first. Other routes only need
    // the viewer row to stay active for the duration of this transaction.
    const result = await db.query(`SELECT s.employee_id, e.data, s.password_change_hash IS NOT NULL AS restricted FROM sessions s
      JOIN employees e ON e.id = s.employee_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND ${activeEmployeeSql}
      FOR SHARE OF e`, [digest(session)]);
    const viewer = result.rows[0];
    if (viewer) {
      if (viewer.restricted) {
        throw new CastleError("Choose a new password to continue.", "PASSWORD_CHANGE_REQUIRED", 401);
      }
      if (pages.some(page => !hasPage(viewer.data, page))) {
        throw new CastleError("This page is unavailable for your account.", "FORBIDDEN", 403);
      }
      return viewer.employee_id as string;
    }
  }
  if (!(await db.query("SELECT 1 FROM accounts LIMIT 1")).rowCount) {
    if (!process.env.CASTLE_SETUP_CODE) {
      throw new CastleError("Set CASTLE_SETUP_CODE before creating the administrator.", "SETUP_ERROR", 503);
    }
    throw new CastleError("Create your administrator account.", "SETUP_REQUIRED", 401);
  }
  throw new CastleError("Sign in to open Castle.", "SIGN_IN_REQUIRED", 401);
}

// Called in the same transaction that changed the employee's access status.
// Keep past messages, file references and membership for conversation history.
export async function invalidateMemberSessions(db: PoolClient, employeeId: string) {
  await db.query(`UPDATE accounts SET recovery_password_hash = NULL, recovery_expires_at = NULL
    WHERE employee_id = $1 AND recovery_password_hash IS NOT NULL`, [employeeId]);
  await db.query("DELETE FROM sessions WHERE employee_id = $1", [employeeId]);
  await endMessaging(db, employeeId);
}

// Revoking just Messages ends live chat activity without signing the person out.
export async function endMessaging(db: PoolClient, employeeId: string) {
  await db.query(`WITH offline AS (
      DELETE FROM chat_presence WHERE employee_id = $1
    ), left_meetings AS (
      DELETE FROM chat_meeting_participants WHERE employee_id = $1
    ), withdrawn_invitations AS (
      DELETE FROM chat_meeting_invitees WHERE employee_id = $1
    ), stopped AS (
      UPDATE chat_members SET typing_until = NULL WHERE employee_id = $1 AND typing_until IS NOT NULL
    )
    UPDATE chat_calls SET state = 'ended', expires_at = LEAST(expires_at, now() + interval '30 seconds'),
      offer = NULL, answer = NULL, caller_ice = '[]', callee_ice = '[]', caller_camera = false, callee_camera = false,
      caller_sharing = false, callee_sharing = false
    WHERE (caller_id = $1 OR callee_id = $1) AND state IN ('ringing', 'active')`, [employeeId]);
}

function initialWorkspace(name: string, email: string): Workspace {
  const id = randomUUID();
  const initials = name.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  return {
    viewerId: id, projects: [], tasks: [], mistakes: [], invitations: [], boards: defaultBoards(),
    notifications: [], threads: [], activity: [],
    employees: [{ id, name, email, role: "Administrator", title: "Administrator", team: "Team", initials,
      color: "#c5dffa", emailNotifications: true, desktopNotifications: false }],
    settings: { displayName: name, email, organization: "Castle", teamName: "Team",
      emailNotifications: true, desktopNotifications: false },
  };
}

export async function requireAdministrator(db: PoolClient, session: string) {
  const employeeId = await sessionViewer(db, session);
  const employee = await db.query("SELECT role, data->>'name' AS name FROM employees WHERE id = $1", [employeeId]);
  if (employee.rows[0]?.role !== "Administrator") {
    throw new CastleError("Only administrators can manage access.", "FORBIDDEN", 403);
  }
  return { id: employeeId, name: employee.rows[0].name as string };
}

async function issueLink(db: PoolClient, session: string, invitationId: string) {
  await lockWorkspace(db);
  await requireAdministrator(db, session);
  const token = newToken();
  const result = await db.query(`INSERT INTO invitation_tokens(invitation_id, token_hash, expires_at)
    SELECT id, $2, now() + interval '7 days' FROM invitations WHERE id = $1 AND status = 'Pending'
    ON CONFLICT (invitation_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`,
    [invitationId, digest(token)]);
  if (!result.rowCount) throw new CastleError("Select a pending invitation.", "INVITATION_CLOSED", 409);
  return token;
}

async function requestRecovery(address: string) {
  const send = getPasswordMailer();
  await limitAttempts("recovery:all", 30);
  await limitAttempts("recovery:" + address, 2);
  // Use readable characters and omit visually ambiguous ones.
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const temporary = Array.from({ length: newPasswordLimits.maxLength }, () => alphabet[randomInt(alphabet.length)]).join("");
  const hash = await encode(temporary);
  const account = await transaction(async db => {
    await lockWorkspace(db);
    const result = await db.query(`UPDATE accounts a SET recovery_password_hash = $2,
      recovery_expires_at = now() + $3 * interval '1 second'
      FROM employees e WHERE a.employee_id = e.id AND e.email = $1 AND ${activeEmployeeSql}
      RETURNING a.employee_id`, [address, hash, changeSeconds]);
    return result.rows[0];
  });
  // Keep SMTP latency and delivery errors out of the public response. Never
  // hold the workspace lock while waiting for the mail server.
  if (account) after(async () => {
    try {
      await send(address, temporary);
    } catch {
      console.error("Castle could not deliver a recovery email. Check the SMTP settings.");
      // A later request may already have replaced this password.
      await database().query(`UPDATE accounts SET recovery_password_hash = NULL, recovery_expires_at = NULL
        WHERE employee_id = $1 AND recovery_password_hash = $2`, [account.employee_id, hash])
        .catch(() => console.error("Castle could not clear an undelivered recovery password."));
    }
  });
}

type SetMemberPassword = Extract<z.infer<typeof authSchema>, { type: "setMemberPassword" }>;

async function setMemberPassword(session: string, action: SetMemberPassword) {
  // Authorize before the expensive hash, then recheck under the writer lock.
  await transaction(db => requireAdministrator(db, session));
  const hash = await encode(action.password);
  await transaction(async db => {
    await lockWorkspace(db);
    const actor = await requireAdministrator(db, session);
    const { rows: [target] } = await db.query(`SELECT e.role, e.data FROM employees e
      JOIN accounts a ON a.employee_id = e.id WHERE e.id = $1 AND ${activeEmployeeSql}`, [action.employeeId]);
    if (target?.role === "Administrator" || actor.id === action.employeeId) {
      throw new CastleError("Administrator accounts are protected.", "FORBIDDEN", 403);
    }
    if (!target || (target.data.accessRevision ?? 0) !== action.revision) {
      throw new CastleError("Reopen this member's settings and check their access.", "STALE_ACCESS", 409);
    }
    await db.query("UPDATE accounts SET password_hash = $2, must_change_password = true WHERE employee_id = $1",
      [action.employeeId, hash]);
    await invalidateMemberSessions(db, action.employeeId);
    const event: AccessEvent = {
      id: randomUUID(), createdAt: new Date().toISOString(), actor: actor.name, actorId: actor.id,
      target: target.data.name, targetId: action.employeeId, email: target.data.email,
      action: "Password reset", detail: "Signed out on all devices. Password change required at next sign-in.",
    };
    await db.query("INSERT INTO access_events (data) VALUES ($1)", [event]);
  });
}

async function issueSession(db: PoolClient, employeeId: string, oldSession: string, changeHash?: string) {
  const session = newToken();
  const maxAge = changeHash ? changeSeconds : sessionSeconds;
  await db.query("DELETE FROM sessions WHERE token_hash = $1 OR expires_at <= now()", [digest(oldSession)]);
  await db.query(`INSERT INTO sessions(token_hash, employee_id, expires_at, password_change_hash)
    VALUES ($1, $2, now() + $3 * interval '1 second', $4)`, [digest(session), employeeId, maxAge, changeHash]);
  return { session, maxAge };
}

async function changePassword(session: string, nextPassword: string) {
  const expired = () => new CastleError("Your password change session expired. Sign in again.", "SIGN_IN_REQUIRED", 401);
  const token = digest(session);
  const { rows: [pending] } = await database().query(`SELECT s.employee_id, s.password_change_hash, a.password_hash
    FROM sessions s JOIN accounts a ON a.employee_id = s.employee_id JOIN employees e ON e.id = a.employee_id
    WHERE s.token_hash = $1 AND s.expires_at > now() AND s.password_change_hash IS NOT NULL
    AND ${activeEmployeeSql}`, [token]);
  if (!pending) throw expired();
  await limitAttempts("change:" + session, 10);
  if (await verify(nextPassword, pending.password_change_hash) ||
      (pending.password_hash !== pending.password_change_hash && await verify(nextPassword, pending.password_hash))) {
    throw new CastleError("Choose a different password from your current or temporary password.", "PASSWORD_REUSED");
  }
  const hash = await encode(nextPassword);
  return transaction(async db => {
    await lockWorkspace(db);
    const consumed = await db.query(`DELETE FROM sessions s USING employees e
      WHERE s.token_hash = $1 AND s.employee_id = $2 AND s.password_change_hash IS NOT NULL
      AND s.expires_at > now() AND e.id = s.employee_id AND ${activeEmployeeSql}`, [token, pending.employee_id]);
    if (!consumed.rowCount) throw expired();
    await db.query("UPDATE accounts SET password_hash = $2, must_change_password = false WHERE employee_id = $1",
      [pending.employee_id, hash]);
    await invalidateMemberSessions(db, pending.employee_id);
    return issueSession(db, pending.employee_id, session);
  });
}

type AuthResult = { token: string } | { session: string; maxAge: number } | { ok: true };

export async function authenticate(input: unknown, oldSession: string): Promise<AuthResult> {
  const action = authSchema.parse(input);
  if (action.type === "logout") {
    if (oldSession) await database().query("DELETE FROM sessions WHERE token_hash = $1", [digest(oldSession)]);
    return { session: "", maxAge: 0 };
  }
  if (action.type === "invitationLink") {
    return { token: await transaction(db => issueLink(db, oldSession, action.invitationId)) };
  }
  if (action.type === "forgotPassword") {
    await requestRecovery(action.email);
    return { ok: true };
  }
  if (action.type === "setMemberPassword") {
    await setMemberPassword(oldSession, action);
    return { ok: true };
  }
  if (action.type === "changePassword") return changePassword(oldSession, action.password);

  await limitAttempts("all", 150);
  const key = action.type === "setup" ? "setup" : action.type + ":" + action.email;
  await limitAttempts(key, 10);
  let employeeId: string;
  let hash: string;
  let recovery = false;
  if (action.type === "login") {
    const { rows: [account] } = await database().query(`SELECT a.employee_id, a.password_hash,
      CASE WHEN a.recovery_expires_at > now() THEN a.recovery_password_hash END AS recovery_hash FROM accounts a
      JOIN employees e ON e.id = a.employee_id WHERE e.email = $1 AND ${activeEmployeeSql}`, [action.email]);
    if (!await verify(action.password, account?.password_hash)) {
      if (!await verify(action.password, account?.recovery_hash)) throw invalidCredentials();
      recovery = true;
    }
    employeeId = account.employee_id;
    hash = recovery ? account.recovery_hash : account.password_hash;
  } else {
    if (action.type === "setup") {
      const code = process.env.CASTLE_SETUP_CODE;
      if (!code || !timingSafeEqual(digest(code), digest(action.code))) {
        throw new CastleError("Check your administrator setup code.", "INVALID_SETUP_CODE", 403);
      }
    }
    hash = await encode(action.password);
  }

  // Derive password hashes before locking. Redeem tokens, add members and
  // issue the session atomically, rechecking all conditions under the lock.
  return transaction(async db => {
    await lockWorkspace(db);
    let changeHash: string | undefined;
    if (action.type === "login") {
      const checked = await db.query(recovery
        ? `UPDATE accounts a SET recovery_password_hash = NULL, recovery_expires_at = NULL FROM employees e
            WHERE e.id = a.employee_id AND a.employee_id = $1 AND e.email = $2 AND a.recovery_password_hash = $3
            AND a.recovery_expires_at > now() AND ${activeEmployeeSql} RETURNING true AS must_change_password`
        : `SELECT a.must_change_password FROM accounts a JOIN employees e ON e.id = a.employee_id
            WHERE a.employee_id = $1 AND e.email = $2 AND a.password_hash = $3 AND ${activeEmployeeSql}
            FOR SHARE OF e, a`, [employeeId, action.email, hash]);
      if (!checked.rowCount) throw invalidCredentials();
      if (checked.rows[0].must_change_password) changeHash = hash;
    } else {
      if (action.type === "setup") {
        if ((await db.query("SELECT 1 FROM accounts LIMIT 1")).rowCount) {
          throw new CastleError("Castle already has an administrator.", "ALREADY_CONFIGURED", 409);
        }
        const initial = initialWorkspace(action.name, action.email);
        await saveWorkspace(db, null, initial);
        employeeId = initial.viewerId;
      } else {
        const redeemed = await db.query(`DELETE FROM invitation_tokens t USING invitations i
          WHERE t.invitation_id = i.id AND i.status = 'Pending' AND i.email = $1
            AND t.token_hash = $2 AND t.expires_at > now() RETURNING t.invitation_id`,
          [action.email, digest(action.token)]);
        if (!redeemed.rowCount) {
          throw new CastleError("Check the invitation link and email, or request a new link.", "INVALID_INVITATION", 403);
        }
        const previous = await loadWorkspace(db);
        const joined = acceptVerifiedInvitation(previous, redeemed.rows[0].invitation_id);
        await saveWorkspace(db, previous, joined);
        employeeId = joined.viewerId;
      }
      await db.query("INSERT INTO accounts(employee_id, password_hash) VALUES ($1, $2)", [employeeId, hash]);
    }

    await db.query("DELETE FROM auth_attempts WHERE key_hash = $1 OR expires_at <= now()", [digest(key)]);
    return issueSession(db, employeeId, oldSession, changeHash);
  });
}
