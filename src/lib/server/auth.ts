import "server-only";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { CastleError, defaultBoards, type Workspace } from "../domain";
import { hasPage, type PageId } from "../page-access";
import { acceptVerifiedInvitation } from "../workspace";
import { database, loadWorkspace, lockWorkspace, saveWorkspace, transaction } from "./database";

const email = z.string().trim().max(254).email().toLowerCase();
const password = z.string().min(12, "Use at least 12 characters.").max(128);
const authSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("login"), email, password: z.string().min(1).max(128) }),
  z.strictObject({ type: z.literal("logout") }),
  z.strictObject({ type: z.literal("setup"), name: z.string().trim().min(1).max(180),
    email, password, code: z.string().trim().min(1).max(256) }),
  z.strictObject({ type: z.literal("invitationLink"), invitationId: z.string().min(1).max(120) }),
  z.strictObject({ type: z.literal("join"), email, password, token: z.string().min(1).max(128) }),
]);

const digest = (value: string) => createHash("sha256").update(value).digest();
const newToken = () => randomBytes(32).toString("base64url");
export const sessionSeconds = 7 * 24 * 60 * 60;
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

async function limitAttempts(key: string, limit: number) {
  // Count attempts outside the login transaction so failures cannot roll back the throttle.
  const result = await database().query(`INSERT INTO auth_attempts(key_hash, attempts, expires_at)
    VALUES ($1, 1, now() + interval '5 minutes') ON CONFLICT (key_hash) DO UPDATE SET
      attempts = CASE WHEN auth_attempts.expires_at <= now() THEN 1 ELSE auth_attempts.attempts + 1 END,
      expires_at = CASE WHEN auth_attempts.expires_at <= now() THEN EXCLUDED.expires_at ELSE auth_attempts.expires_at END
    RETURNING attempts`, [digest(key)]);
  if (result.rows[0].attempts > limit) {
    throw new CastleError("Too many sign-in attempts. Try again in five minutes.", "RATE_LIMITED", 429);
  }
}

export async function sessionViewer(db: PoolClient, session: string, page?: PageId) {
  if (session) {
    // Workspace writers take the workspace lock first. Other routes only need
    // the viewer row to stay active for the duration of this transaction.
    const result = await db.query(`SELECT s.employee_id, e.data FROM sessions s
      JOIN employees e ON e.id = s.employee_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND ${activeEmployeeSql}
      FOR SHARE OF e`, [digest(session)]);
    const viewer = result.rows[0];
    if (viewer) {
      if (page && !hasPage(viewer.data, page)) {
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
  await db.query("DELETE FROM sessions WHERE employee_id = $1", [employeeId]);
  await endMessaging(db, employeeId);
}

// Revoking just Messages ends live chat activity without signing the person out.
export async function endMessaging(db: PoolClient, employeeId: string) {
  await db.query(`WITH offline AS (
      DELETE FROM chat_presence WHERE employee_id = $1
    ), left_meetings AS (
      DELETE FROM chat_meeting_participants WHERE employee_id = $1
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

async function issueLink(db: PoolClient, session: string, invitationId: string) {
  await lockWorkspace(db);
  const employeeId = await sessionViewer(db, session);
  const employee = await db.query("SELECT role FROM employees WHERE id = $1", [employeeId]);
  if (employee.rows[0]?.role !== "Administrator") {
    throw new CastleError("Only an administrator can create an invitation link.", "FORBIDDEN", 403);
  }
  const token = newToken();
  const result = await db.query(`INSERT INTO invitation_tokens(invitation_id, token_hash, expires_at)
    SELECT id, $2, now() + interval '7 days' FROM invitations WHERE id = $1 AND status = 'Pending'
    ON CONFLICT (invitation_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`,
    [invitationId, digest(token)]);
  if (!result.rowCount) throw new CastleError("Select a pending invitation.", "INVITATION_CLOSED", 409);
  return token;
}

type AuthResult = { token: string } | { session: string };

export async function authenticate(input: unknown, oldSession: string): Promise<AuthResult> {
  const action = authSchema.parse(input);
  if (action.type === "logout") {
    if (oldSession) await database().query("DELETE FROM sessions WHERE token_hash = $1", [digest(oldSession)]);
    return { session: "" };
  }
  if (action.type === "invitationLink") {
    return { token: await transaction(db => issueLink(db, oldSession, action.invitationId)) };
  }

  await limitAttempts("all", 150);
  const key = action.type === "setup" ? "setup" : action.type + ":" + action.email;
  await limitAttempts(key, 10);
  let employeeId: string;
  let hash: string;
  if (action.type === "login") {
    const account = await database().query(`SELECT a.employee_id, a.password_hash FROM accounts a
      JOIN employees e ON e.id = a.employee_id WHERE e.email = $1 AND ${activeEmployeeSql}`, [action.email]);
    if (!await verify(action.password, account.rows[0]?.password_hash)) {
      throw invalidCredentials();
    }
    employeeId = account.rows[0].employee_id;
    hash = account.rows[0].password_hash;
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
    if (action.type === "login") {
      const checked = await db.query(`SELECT 1 FROM accounts a JOIN employees e ON e.id = a.employee_id
        WHERE a.employee_id = $1 AND e.email = $2 AND a.password_hash = $3 AND ${activeEmployeeSql}
        FOR SHARE OF e, a`, [employeeId, action.email, hash]);
      if (!checked.rowCount) throw invalidCredentials();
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

    const session = newToken();
    await db.query("DELETE FROM auth_attempts WHERE key_hash = $1 OR expires_at <= now()", [digest(key)]);
    await db.query("DELETE FROM sessions WHERE token_hash = $1 OR expires_at <= now()", [digest(oldSession)]);
    await db.query(`INSERT INTO sessions(token_hash, employee_id, expires_at)
      VALUES ($1, $2, now() + $3 * interval '1 second')`, [digest(session), employeeId, sessionSeconds]);
    return { session };
  });
}
