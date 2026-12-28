import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type {
  DesktopAuthAuditEntry,
  DesktopErpUser,
  DesktopUserAuthBridge,
} from '../src/platform/desktopBridge.ts';
import type { HariKripaSqliteDatabase } from './database.ts';
import {
  generateInstallationRecoveryCode,
  generateSupportChallengeCode,
  normalizeRecoveryCode,
  RECOVERY_CHALLENGE_TTL_MS,
  sha256Hex,
  verifySignedSupportRecoveryToken,
} from './recoveryVerifier.ts';

/**
 * HariKripa ERP — Offline Local Authentication & Recovery Service (Stage 3).
 *
 * - Runs exclusively inside the Electron main process.
 * - Uses local SQLite storage from Stage 2 (zero internet, zero cloud, zero LAN).
 * - Hashes passwords and Installation Recovery Codes with bcryptjs (random salt per value).
 * - Stores ONLY SHA-256 hashes of opaque random session tokens in SQLite.
 * - Invalidates all prior sessions on password change or reset (delete + password_version++).
 * - Persists brute-force rate limits in SQLite so restarts do not clear lockouts.
 * - Never exposes raw database handles, password hashes, or recovery hashes to the renderer.
 * - Never accepts universal default passwords such as "1234".
 */

export interface OfflineAuthServiceOptions {
  /** Override bcrypt cost factor (default 10; kept >= 4). */
  bcryptRounds?: number;
  /** Session lifetime in milliseconds (default 24 hours). */
  sessionTtlMs?: number;
  /** Optional Ed25519 SPKI public key override (for testing offline signed recovery). */
  supportRecoveryPublicKeyPem?: string;
  /** Optional clock override for deterministic unit testing. */
  now?: () => number;
  /** Max failed attempts per bucket before lockout (default 5). */
  maxFailedAttempts?: number;
  /** Rate limit window & lockout duration in ms (default 15 minutes). */
  lockoutDurationMs?: number;
}

interface UserRow {
  id: string;
  name: string;
  username: string;
  role: 'admin' | 'accountant' | 'developer';
  pin_hash: string;
  password_version: number;
  active: number;
  created_at: string;
  updated_at: string;
}

interface SessionRow {
  token_hash: string;
  user_id: string;
  username: string;
  role: 'admin' | 'accountant' | 'developer';
  password_version: number;
  created_at: string;
  expires_at: number;
}

interface RecoveryRow {
  id: string;
  installation_id: string;
  recovery_code_hash: string;
  used_nonces_json: string;
  created_at: string;
  rotated_at: string;
}

interface RateLimitBucket {
  attempts: number;
  windowStart: number;
  lockedUntil: number;
}

interface PendingSupportChallenge {
  challengeCode: string;
  challengeHash: string;
  createdAt: number;
  expiresAt: number;
}

const RATE_LIMIT_KV_KEY = 'auth_rate_limits';
const PENDING_CHALLENGE_KV_KEY = 'pending_support_challenge';

const DEFAULT_BCRYPT_ROUNDS = 10;
const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const DEFAULT_MAX_FAILED_ATTEMPTS = 5;
const DEFAULT_LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

const MIN_PASSWORD_LENGTH = 6;
const MAX_PASSWORD_LENGTH = 128;
const USERNAME_PATTERN = /^[a-z0-9._-]{3,40}$/;

const BANNED_DEFAULT_PASSWORDS = new Set(['1234', '123456', '0000', 'password']);

function normalizeUsername(raw: string): string {
  return String(raw || '').trim().toLowerCase();
}

function validatePasswordPolicy(password: string, confirmPassword?: string): string | null {
  if (typeof password !== 'string' || password.length === 0) {
    return 'Password is required.';
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must not exceed ${MAX_PASSWORD_LENGTH} characters.`;
  }
  if (BANNED_DEFAULT_PASSWORDS.has(password.trim().toLowerCase())) {
    return 'Please choose a stronger password instead of a common default value.';
  }
  if (confirmPassword !== undefined && password !== confirmPassword) {
    return 'Password and confirmation do not match.';
  }
  return null;
}

function toSafeUser(row: UserRow): DesktopErpUser {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    role: row.role === 'admin' ? 'admin' : 'accountant',
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class OfflineAuthService implements DesktopUserAuthBridge {
  private readonly db: HariKripaSqliteDatabase;
  private readonly bcryptRounds: number;
  private readonly sessionTtlMs: number;
  private readonly supportRecoveryPublicKeyPem?: string;
  private readonly now: () => number;
  private readonly maxFailedAttempts: number;
  private readonly lockoutDurationMs: number;

  constructor(db: HariKripaSqliteDatabase, options: OfflineAuthServiceOptions = {}) {
    this.db = db;
    this.bcryptRounds = Math.max(4, Math.min(14, options.bcryptRounds ?? DEFAULT_BCRYPT_ROUNDS));
    this.sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.supportRecoveryPublicKeyPem = options.supportRecoveryPublicKeyPem;
    this.now = options.now ?? (() => Date.now());
    this.maxFailedAttempts = options.maxFailedAttempts ?? DEFAULT_MAX_FAILED_ATTEMPTS;
    this.lockoutDurationMs = options.lockoutDurationMs ?? DEFAULT_LOCKOUT_DURATION_MS;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private getRateLimits(): Record<string, RateLimitBucket> {
    const raw = this.db.getKv(RATE_LIMIT_KV_KEY);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, RateLimitBucket>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private saveRateLimits(limits: Record<string, RateLimitBucket>): void {
    this.db.setKv(RATE_LIMIT_KV_KEY, JSON.stringify(limits));
  }

  private checkRateLimit(bucketKey: string): { allowed: boolean; retryAfterSec?: number } {
    const limits = this.getRateLimits();
    const bucket = limits[bucketKey];
    if (!bucket) return { allowed: true };

    const nowMs = this.now();
    if (bucket.lockedUntil > nowMs) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((bucket.lockedUntil - nowMs) / 1000),
      };
    }

    if (nowMs - bucket.windowStart > this.lockoutDurationMs) {
      delete limits[bucketKey];
      this.saveRateLimits(limits);
    }
    return { allowed: true };
  }

  private recordFailedAttempt(bucketKey: string): void {
    const limits = this.getRateLimits();
    const nowMs = this.now();
    const existing = limits[bucketKey];

    let bucket: RateLimitBucket;
    if (!existing || nowMs - existing.windowStart > this.lockoutDurationMs) {
      bucket = { attempts: 1, windowStart: nowMs, lockedUntil: 0 };
    } else {
      bucket = {
        ...existing,
        attempts: existing.attempts + 1,
      };
    }

    if (bucket.attempts >= this.maxFailedAttempts) {
      bucket.lockedUntil = nowMs + this.lockoutDurationMs;
    }

    limits[bucketKey] = bucket;
    this.saveRateLimits(limits);
  }

  private clearRateLimit(bucketKey: string): void {
    const limits = this.getRateLimits();
    if (bucketKey in limits) {
      delete limits[bucketKey];
      this.saveRateLimits(limits);
    }
  }

  private writeAuditLog(entry: {
    eventType: string;
    actorUserId?: string | null;
    actorUsername?: string | null;
    targetUserId?: string | null;
    targetUsername?: string | null;
    details?: string | null;
  }): void {
    this.db.withConnection((conn) => {
      conn
        .prepare(
          `INSERT INTO auth_audit_logs (
             id, event_type, actor_user_id, actor_username, target_user_id, target_username, details, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `audit-${crypto.randomUUID()}`,
          entry.eventType,
          entry.actorUserId ?? null,
          entry.actorUsername ?? null,
          entry.targetUserId ?? null,
          entry.targetUsername ?? null,
          entry.details ?? null,
          this.nowIso()
        );
    });
  }

  private pruneExpiredSessions(): void {
    const nowMs = this.now();
    this.db.withConnection((conn) => {
      conn.prepare(`DELETE FROM user_sessions WHERE expires_at <= ?`).run(nowMs);
    });
  }

  private createSession(user: UserRow): { sessionToken: string; expiresAt: number } {
    this.pruneExpiredSessions();
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(sessionToken);
    const createdAt = this.nowIso();
    const expiresAt = this.now() + this.sessionTtlMs;

    this.db.withConnection((conn) => {
      conn
        .prepare(
          `INSERT INTO user_sessions (
             token_hash, user_id, username, role, password_version, created_at, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(tokenHash, user.id, user.username, user.role, user.password_version, createdAt, expiresAt);
    });

    return { sessionToken, expiresAt };
  }

  private resolveSessionUser(sessionToken?: string | null): UserRow | null {
    if (!sessionToken || typeof sessionToken !== 'string' || sessionToken.trim().length === 0) {
      return null;
    }
    this.pruneExpiredSessions();
    const tokenHash = sha256Hex(sessionToken.trim());
    const nowMs = this.now();

    return this.db.withConnection((conn) => {
      const session = conn
        .prepare(`SELECT * FROM user_sessions WHERE token_hash = ? AND expires_at > ?`)
        .get(tokenHash, nowMs) as SessionRow | undefined;
      if (!session) return null;

      const user = conn
        .prepare(`SELECT * FROM users WHERE id = ? AND active = 1`)
        .get(session.user_id) as UserRow | undefined;
      if (!user) return null;
      if (user.role !== 'admin' && user.role !== 'accountant') return null;
      if (user.password_version !== session.password_version) {
        // Password changed since session issuance — invalidate stale token immediately.
        conn.prepare(`DELETE FROM user_sessions WHERE token_hash = ?`).run(tokenHash);
        return null;
      }
      return user;
    });
  }

  private getRecoveryRow(): RecoveryRow | null {
    return this.db.withConnection((conn) => {
      const row = conn
        .prepare(`SELECT * FROM installation_recovery WHERE id = 'primary'`)
        .get() as RecoveryRow | undefined;
      return row ?? null;
    });
  }

  private parseUsedNonces(raw: string): string[] {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  public async getSetupStatus(): Promise<{
    initialized: boolean;
    installationId: string;
    hasRecoveryCode: boolean;
  }> {
    const installationId = this.db.getInstallationId();
    const adminCount = this.db.withConnection((conn) => {
      const row = conn
        .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND active = 1`)
        .get() as { cnt: number };
      return row.cnt;
    });
    const recovery = this.getRecoveryRow();
    return {
      initialized: adminCount > 0,
      installationId,
      hasRecoveryCode: Boolean(recovery?.recovery_code_hash),
    };
  }

  public async completeInitialSetup(payload: {
    name: string;
    username: string;
    password: string;
    confirmPassword: string;
  }): Promise<{
    ok: boolean;
    user?: DesktopErpUser;
    sessionToken?: string;
    recoveryCode?: string;
    installationId?: string;
    error?: string;
  }> {
    const status = await this.getSetupStatus();
    if (status.initialized) {
      return {
        ok: false,
        error: 'Initial Admin setup has already been completed for this installation.',
      };
    }

    const name = String(payload.name || '').trim();
    const username = normalizeUsername(payload.username);
    if (name.length < 2 || name.length > 80) {
      return { ok: false, error: 'Admin name must be between 2 and 80 characters.' };
    }
    if (!USERNAME_PATTERN.test(username)) {
      return {
        ok: false,
        error: 'Username must be 3–40 characters using letters, numbers, dots, underscores, or hyphens.',
      };
    }

    const passwordErr = validatePasswordPolicy(payload.password, payload.confirmPassword);
    if (passwordErr) {
      return { ok: false, error: passwordErr };
    }

    const recoveryCode = generateInstallationRecoveryCode();
    const normalizedRecovery = normalizeRecoveryCode(recoveryCode);
    const [pinHash, recoveryHash] = await Promise.all([
      bcrypt.hash(payload.password, this.bcryptRounds),
      bcrypt.hash(normalizedRecovery, this.bcryptRounds),
    ]);

    const nowIso = this.nowIso();
    const userId = `u-admin-${crypto.randomUUID()}`;
    const installationId = this.db.getInstallationId();

    let createdUser: UserRow;
    try {
      createdUser = this.db.withConnection((conn) => {
        const tx = conn.transaction(() => {
          const existingAdmin = (
            conn
              .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND active = 1`)
              .get() as { cnt: number }
          ).cnt;
          if (existingAdmin > 0) {
            throw new Error('ALREADY_INITIALIZED');
          }

          conn
            .prepare(
              `INSERT INTO users (id, name, username, role, pin_hash, password_version, active, created_at, updated_at)
               VALUES (?, ?, ?, 'admin', ?, 1, 1, ?, ?)`
            )
            .run(userId, name, username, pinHash, nowIso, nowIso);

          conn
            .prepare(
              `INSERT INTO installation_recovery (id, installation_id, recovery_code_hash, used_nonces_json, created_at, rotated_at)
               VALUES ('primary', ?, ?, '[]', ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 installation_id = excluded.installation_id,
                 recovery_code_hash = excluded.recovery_code_hash,
                 rotated_at = excluded.rotated_at`
            )
            .run(installationId, recoveryHash, nowIso, nowIso);

          conn
            .prepare(
              `INSERT INTO auth_audit_logs (
                 id, event_type, actor_user_id, actor_username, target_user_id, target_username, details, created_at
               ) VALUES (?, 'initial_admin_setup', ?, ?, ?, ?, ?, ?)`
            )
            .run(
              `audit-${crypto.randomUUID()}`,
              userId,
              username,
              userId,
              username,
              'Initial Admin account and Installation Recovery Code created.',
              nowIso
            );

          return conn.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as UserRow;
        });
        return tx();
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_INITIALIZED') {
        return {
          ok: false,
          error: 'Initial Admin setup has already been completed for this installation.',
        };
      }
      return { ok: false, error: 'Failed to complete initial Admin setup.' };
    }

    const session = this.createSession(createdUser);
    return {
      ok: true,
      user: toSafeUser(createdUser),
      sessionToken: session.sessionToken,
      recoveryCode, // Returned once only; SQLite holds only the salted bcrypt hash.
      installationId,
    };
  }

  public async login(
    username: string,
    password: string
  ): Promise<{
    authenticated: boolean;
    sessionToken?: string;
    expiresAt?: number;
    user?: DesktopErpUser;
    error?: string;
  }> {
    const rate = this.checkRateLimit('login');
    if (!rate.allowed) {
      return {
        authenticated: false,
        error: `Too many failed sign-in attempts. Please wait ${Math.max(1, Math.ceil((rate.retryAfterSec ?? 60) / 60))} minute(s) and try again.`,
      };
    }

    const normUser = normalizeUsername(username);
    if (!normUser || typeof password !== 'string' || password.length === 0) {
      this.recordFailedAttempt('login');
      return { authenticated: false, error: 'Invalid username or password.' };
    }

    const userRow = this.db.withConnection((conn) => {
      return conn
        .prepare(`SELECT * FROM users WHERE lower(username) = ? AND active = 1`)
        .get(normUser) as UserRow | undefined;
    });

    if (!userRow || (userRow.role !== 'admin' && userRow.role !== 'accountant')) {
      // Constant-work dummy hash check reduces username enumeration timing leaks.
      await bcrypt.compare(password, '$2b$10$CwTycUXWue0Thq9StjUM0uJ8u4u2nD3z9A7k4Z2eX9C0Y2vG8aB5i');
      this.recordFailedAttempt('login');
      return { authenticated: false, error: 'Invalid username or password.' };
    }

    const match = await bcrypt.compare(password, userRow.pin_hash);
    if (!match) {
      this.recordFailedAttempt('login');
      return { authenticated: false, error: 'Invalid username or password.' };
    }

    this.clearRateLimit('login');
    const session = this.createSession(userRow);
    this.writeAuditLog({
      eventType: 'login_success',
      actorUserId: userRow.id,
      actorUsername: userRow.username,
      targetUserId: userRow.id,
      targetUsername: userRow.username,
      details: 'Offline local sign-in succeeded.',
    });

    return {
      authenticated: true,
      sessionToken: session.sessionToken,
      expiresAt: session.expiresAt,
      user: toSafeUser(userRow),
    };
  }

  public async verifySession(
    sessionToken?: string | null
  ): Promise<{ authenticated: boolean; user?: DesktopErpUser }> {
    const userRow = this.resolveSessionUser(sessionToken);
    if (!userRow) {
      return { authenticated: false };
    }
    return { authenticated: true, user: toSafeUser(userRow) };
  }

  public async logout(sessionToken?: string | null): Promise<void> {
    if (!sessionToken || typeof sessionToken !== 'string' || sessionToken.trim().length === 0) {
      return;
    }
    const tokenHash = sha256Hex(sessionToken.trim());
    this.db.withConnection((conn) => {
      conn.prepare(`DELETE FROM user_sessions WHERE token_hash = ?`).run(tokenHash);
    });
  }

  public async changeOwnPassword(payload: {
    sessionToken?: string | null;
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }): Promise<{
    ok: boolean;
    sessionsInvalidated?: boolean;
    message?: string;
    error?: string;
  }> {
    const userRow = this.resolveSessionUser(payload.sessionToken);
    if (!userRow) {
      return { ok: false, error: 'Your session has expired. Please sign in again.' };
    }

    if (!payload.currentPassword || !payload.newPassword || !payload.confirmPassword) {
      return {
        ok: false,
        error: 'Current password, new password, and confirm password are all required.',
      };
    }

    const passwordErr = validatePasswordPolicy(payload.newPassword, payload.confirmPassword);
    if (passwordErr) {
      return { ok: false, error: passwordErr };
    }

    if (payload.currentPassword === payload.newPassword) {
      return { ok: false, error: 'New password must be different from your current password.' };
    }

    const currentValid = await bcrypt.compare(payload.currentPassword, userRow.pin_hash);
    if (!currentValid) {
      return { ok: false, error: 'Current password is incorrect.' };
    }

    const newHash = await bcrypt.hash(payload.newPassword, this.bcryptRounds);
    const nowIso = this.nowIso();

    this.db.withConnection((conn) => {
      const tx = conn.transaction(() => {
        conn
          .prepare(
            `UPDATE users
             SET pin_hash = ?, password_version = password_version + 1, updated_at = ?
             WHERE id = ?`
          )
          .run(newHash, nowIso, userRow.id);

        conn.prepare(`DELETE FROM user_sessions WHERE user_id = ?`).run(userRow.id);

        conn
          .prepare(
            `INSERT INTO auth_audit_logs (
               id, event_type, actor_user_id, actor_username, target_user_id, target_username, details, created_at
             ) VALUES (?, 'self_password_change', ?, ?, ?, ?, ?, ?)`
          )
          .run(
            `audit-${crypto.randomUUID()}`,
            userRow.id,
            userRow.username,
            userRow.id,
            userRow.username,
            'Password changed and all previous sessions invalidated.',
            nowIso
          );
      });
      tx();
    });

    return {
      ok: true,
      sessionsInvalidated: true,
      message: 'Password updated successfully. All previous sessions have been signed out.',
    };
  }

  public async checkStaffRecovery(username: string): Promise<{
    found: boolean;
    role?: 'admin' | 'accountant';
    message: string;
  }> {
    const rate = this.checkRateLimit('recovery_lookup');
    if (!rate.allowed) {
      return {
        found: false,
        message: 'Too many recovery lookups. Please wait a few minutes and try again.',
      };
    }

    const normUser = normalizeUsername(username);
    if (!normUser) {
      return {
        found: false,
        message: 'Enter your username to view offline recovery instructions.',
      };
    }

    this.recordFailedAttempt('recovery_lookup');
    // Generic message avoids disclosing whether a specific username exists.
    return {
      found: false,
      message:
        'If this is an Admin account, reset your password using your Installation Recovery Code or Klyia Technology offline recovery. Staff accounts can be reset by your Admin in Settings.',
    };
  }

  public async resetWithRecoveryCode(payload: {
    recoveryCode: string;
    targetUsername: string;
    newPassword: string;
    confirmPassword: string;
  }): Promise<{
    ok: boolean;
    newRecoveryCode?: string;
    message?: string;
    error?: string;
  }> {
    const rate = this.checkRateLimit('recovery_code');
    if (!rate.allowed) {
      return {
        ok: false,
        error: `Too many failed recovery attempts. Please wait ${Math.max(1, Math.ceil((rate.retryAfterSec ?? 60) / 60))} minute(s) and try again.`,
      };
    }

    const normalizedCode = normalizeRecoveryCode(payload.recoveryCode);
    const normUser = normalizeUsername(payload.targetUsername);
    if (!normalizedCode || !normUser) {
      this.recordFailedAttempt('recovery_code');
      return { ok: false, error: 'Invalid recovery details. Please check and try again.' };
    }

    const passwordErr = validatePasswordPolicy(payload.newPassword, payload.confirmPassword);
    if (passwordErr) {
      return { ok: false, error: passwordErr };
    }

    const recovery = this.getRecoveryRow();
    if (!recovery?.recovery_code_hash) {
      this.recordFailedAttempt('recovery_code');
      return { ok: false, error: 'Invalid recovery details. Please check and try again.' };
    }

    const codeValid = await bcrypt.compare(normalizedCode, recovery.recovery_code_hash);
    if (!codeValid) {
      this.recordFailedAttempt('recovery_code');
      this.writeAuditLog({
        eventType: 'recovery_code_failed',
        details: 'Invalid Installation Recovery Code attempt.',
      });
      return { ok: false, error: 'Invalid recovery details. Please check and try again.' };
    }

    const targetUser = this.db.withConnection((conn) => {
      return conn
        .prepare(`SELECT * FROM users WHERE lower(username) = ? AND active = 1`)
        .get(normUser) as UserRow | undefined;
    });
    if (!targetUser || (targetUser.role !== 'admin' && targetUser.role !== 'accountant')) {
      this.recordFailedAttempt('recovery_code');
      return { ok: false, error: 'Invalid recovery details. Please check and try again.' };
    }

    const newRecoveryCode = generateInstallationRecoveryCode();
    const [newPinHash, newRecoveryHash] = await Promise.all([
      bcrypt.hash(payload.newPassword, this.bcryptRounds),
      bcrypt.hash(normalizeRecoveryCode(newRecoveryCode), this.bcryptRounds),
    ]);
    const nowIso = this.nowIso();

    this.db.withConnection((conn) => {
      const tx = conn.transaction(() => {
        conn
          .prepare(
            `UPDATE users
             SET pin_hash = ?, password_version = password_version + 1, updated_at = ?
             WHERE id = ?`
          )
          .run(newPinHash, nowIso, targetUser.id);

        conn.prepare(`DELETE FROM user_sessions WHERE user_id = ?`).run(targetUser.id);

        conn
          .prepare(
            `UPDATE installation_recovery
             SET recovery_code_hash = ?, rotated_at = ?
             WHERE id = 'primary'`
          )
          .run(newRecoveryHash, nowIso);

        conn
          .prepare(
            `INSERT INTO auth_audit_logs (
               id, event_type, target_user_id, target_username, details, created_at
             ) VALUES (?, 'recovery_code_password_reset', ?, ?, ?, ?)`
          )
          .run(
            `audit-${crypto.randomUUID()}`,
            targetUser.id,
            targetUser.username,
            'Password reset with Installation Recovery Code; sessions invalidated and recovery code rotated.',
            nowIso
          );
      });
      tx();
    });

    this.clearRateLimit('recovery_code');
    this.clearRateLimit('login');

    return {
      ok: true,
      newRecoveryCode,
      message:
        'Password reset successfully. All previous sessions have been invalidated. Please save your new Installation Recovery Code securely.',
    };
  }

  public async getSupportRecoveryChallenge(): Promise<{
    installationId: string;
    challengeCode: string;
    expiresAt: number;
  }> {
    const installationId = this.db.getInstallationId();
    const challengeCode = generateSupportChallengeCode();
    const createdAt = this.now();
    const expiresAt = createdAt + RECOVERY_CHALLENGE_TTL_MS;

    const record: PendingSupportChallenge = {
      challengeCode,
      challengeHash: sha256Hex(normalizeRecoveryCode(challengeCode)),
      createdAt,
      expiresAt,
    };

    this.db.setKv(PENDING_CHALLENGE_KV_KEY, JSON.stringify(record));
    this.writeAuditLog({
      eventType: 'support_recovery_challenge_created',
      details: 'Generated one-time offline recovery challenge for Klyia Technology.',
    });

    return { installationId, challengeCode, expiresAt };
  }

  public async resetWithSignedSupportToken(payload: {
    signedToken: string;
    targetUsername: string;
    newPassword: string;
    confirmPassword: string;
  }): Promise<{
    ok: boolean;
    newRecoveryCode?: string;
    message?: string;
    error?: string;
  }> {
    const rate = this.checkRateLimit('support_token');
    if (!rate.allowed) {
      return {
        ok: false,
        error: `Too many failed recovery token attempts. Please wait ${Math.max(1, Math.ceil((rate.retryAfterSec ?? 60) / 60))} minute(s) and try again.`,
      };
    }

    const passwordErr = validatePasswordPolicy(payload.newPassword, payload.confirmPassword);
    if (passwordErr) {
      return { ok: false, error: passwordErr };
    }

    const rawChallenge = this.db.getKv(PENDING_CHALLENGE_KV_KEY);
    if (!rawChallenge) {
      this.recordFailedAttempt('support_token');
      return {
        ok: false,
        error: 'No active recovery challenge found. Please generate a new challenge first.',
      };
    }

    let pending: PendingSupportChallenge;
    try {
      pending = JSON.parse(rawChallenge) as PendingSupportChallenge;
    } catch {
      this.recordFailedAttempt('support_token');
      return { ok: false, error: 'Active recovery challenge is invalid. Please generate a new one.' };
    }

    if (!pending.challengeCode || this.now() > pending.expiresAt) {
      this.db.setKv(PENDING_CHALLENGE_KV_KEY, '');
      this.recordFailedAttempt('support_token');
      return {
        ok: false,
        error: 'The active recovery challenge has expired. Please generate a new challenge.',
      };
    }

    const recovery = this.getRecoveryRow();
    const usedNonces = recovery ? this.parseUsedNonces(recovery.used_nonces_json) : [];

    const verification = verifySignedSupportRecoveryToken({
      signedToken: payload.signedToken,
      expectedInstallationId: this.db.getInstallationId(),
      expectedChallengeCode: pending.challengeCode,
      usedNonces,
      publicKeyPem: this.supportRecoveryPublicKeyPem,
      nowMs: this.now(),
    });

    if (!verification.ok || !verification.payload) {
      this.recordFailedAttempt('support_token');
      this.writeAuditLog({
        eventType: 'support_recovery_token_rejected',
        details: verification.error || 'Signed support recovery token failed verification.',
      });
      return { ok: false, error: verification.error || 'Invalid recovery token.' };
    }

    const normUser = normalizeUsername(payload.targetUsername);
    const targetUser = this.db.withConnection((conn) => {
      return conn
        .prepare(`SELECT * FROM users WHERE lower(username) = ? AND active = 1`)
        .get(normUser) as UserRow | undefined;
    });

    if (!targetUser || (targetUser.role !== 'admin' && targetUser.role !== 'accountant')) {
      this.recordFailedAttempt('support_token');
      return { ok: false, error: 'Unable to reset password for the specified account.' };
    }

    const newRecoveryCode = generateInstallationRecoveryCode();
    const [newPinHash, newRecoveryHash] = await Promise.all([
      bcrypt.hash(payload.newPassword, this.bcryptRounds),
      bcrypt.hash(normalizeRecoveryCode(newRecoveryCode), this.bcryptRounds),
    ]);
    const nowIso = this.nowIso();
    const nextUsedNonces = [...usedNonces.slice(-199), verification.payload.jti];

    this.db.withConnection((conn) => {
      const tx = conn.transaction(() => {
        conn
          .prepare(
            `UPDATE users
             SET pin_hash = ?, password_version = password_version + 1, updated_at = ?
             WHERE id = ?`
          )
          .run(newPinHash, nowIso, targetUser.id);

        conn.prepare(`DELETE FROM user_sessions WHERE user_id = ?`).run(targetUser.id);

        conn
          .prepare(
            `INSERT INTO installation_recovery (id, installation_id, recovery_code_hash, used_nonces_json, created_at, rotated_at)
             VALUES ('primary', ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               recovery_code_hash = excluded.recovery_code_hash,
               used_nonces_json = excluded.used_nonces_json,
               rotated_at = excluded.rotated_at`
          )
          .run(
            this.db.getInstallationId(),
            newRecoveryHash,
            JSON.stringify(nextUsedNonces),
            nowIso,
            nowIso
          );

        // Consume active challenge so it cannot be reused.
        conn.prepare(`DELETE FROM kv_store WHERE key = ?`).run(PENDING_CHALLENGE_KV_KEY);

        conn
          .prepare(
            `INSERT INTO auth_audit_logs (
               id, event_type, target_user_id, target_username, details, created_at
             ) VALUES (?, 'klyia_support_token_reset', ?, ?, ?, ?)`
          )
          .run(
            `audit-${crypto.randomUUID()}`,
            targetUser.id,
            targetUser.username,
            `Password reset via signed single-use Klyia Technology token (jti: ${verification.payload!.jti.slice(0, 12)}).`,
            nowIso
          );
      });
      tx();
    });

    this.clearRateLimit('support_token');
    this.clearRateLimit('login');

    return {
      ok: true,
      newRecoveryCode,
      message:
        'Password reset successfully via Klyia Technology offline verification. Please save your new Installation Recovery Code securely.',
    };
  }

  public async listUsers(sessionToken?: string | null): Promise<{
    ok: boolean;
    users?: DesktopErpUser[];
    auditLogs?: DesktopAuthAuditEntry[];
    error?: string;
  }> {
    const actor = this.resolveSessionUser(sessionToken);
    if (!actor) {
      return { ok: false, error: 'Authentication required.' };
    }
    if (actor.role !== 'admin') {
      return { ok: false, error: 'Administrator access is required.' };
    }

    const data = this.db.withConnection((conn) => {
      const userRows = conn
        .prepare(
          `SELECT * FROM users WHERE role IN ('admin', 'accountant') ORDER BY created_at ASC, username ASC`
        )
        .all() as UserRow[];

      const auditRows = conn
        .prepare(`SELECT * FROM auth_audit_logs ORDER BY created_at DESC LIMIT 50`)
        .all() as Array<{
        id: string;
        event_type: string;
        actor_username: string | null;
        target_username: string | null;
        details: string | null;
        created_at: string;
      }>;

      return {
        users: userRows.map(toSafeUser),
        auditLogs: auditRows.map((a) => ({
          id: a.id,
          eventType: a.event_type,
          actorUsername: a.actor_username ?? undefined,
          targetUsername: a.target_username ?? undefined,
          details: a.details ?? undefined,
          createdAt: a.created_at,
        })),
      };
    });

    return { ok: true, users: data.users, auditLogs: data.auditLogs };
  }

  public async createStaffUser(payload: {
    sessionToken?: string | null;
    name: string;
    username: string;
    role: 'admin' | 'accountant';
    password: string;
    confirmPassword: string;
  }): Promise<{
    ok: boolean;
    user?: DesktopErpUser;
    error?: string;
  }> {
    const actor = this.resolveSessionUser(payload.sessionToken);
    if (!actor) {
      return { ok: false, error: 'Authentication required.' };
    }
    if (actor.role !== 'admin') {
      return { ok: false, error: 'Administrator access is required.' };
    }

    const name = String(payload.name || '').trim();
    const username = normalizeUsername(payload.username);
    const role = payload.role === 'admin' ? 'admin' : 'accountant';

    if (name.length < 2 || name.length > 80) {
      return { ok: false, error: 'Name must be between 2 and 80 characters.' };
    }
    if (!USERNAME_PATTERN.test(username)) {
      return {
        ok: false,
        error: 'Username must be 3–40 characters using letters, numbers, dots, underscores, or hyphens.',
      };
    }

    const passwordErr = validatePasswordPolicy(payload.password, payload.confirmPassword);
    if (passwordErr) {
      return { ok: false, error: passwordErr };
    }

    const exists = this.db.withConnection((conn) => {
      return conn.prepare(`SELECT id FROM users WHERE lower(username) = ?`).get(username);
    });
    if (exists) {
      return { ok: false, error: 'That username is already in use.' };
    }

    const pinHash = await bcrypt.hash(payload.password, this.bcryptRounds);
    const userId = `u-${crypto.randomUUID()}`;
    const nowIso = this.nowIso();

    const created = this.db.withConnection((conn) => {
      conn
        .prepare(
          `INSERT INTO users (id, name, username, role, pin_hash, password_version, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)`
        )
        .run(userId, name, username, role, pinHash, nowIso, nowIso);

      conn
        .prepare(
          `INSERT INTO auth_audit_logs (
             id, event_type, actor_user_id, actor_username, target_user_id, target_username, details, created_at
           ) VALUES (?, 'staff_account_created', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `audit-${crypto.randomUUID()}`,
          actor.id,
          actor.username,
          userId,
          username,
          `Created ${role} account.`,
          nowIso
        );

      return conn.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as UserRow;
    });

    return { ok: true, user: toSafeUser(created) };
  }

  public async adminResetUserPassword(payload: {
    sessionToken?: string | null;
    targetUserId: string;
    newPassword: string;
    confirmPassword: string;
  }): Promise<{
    ok: boolean;
    targetUsername?: string;
    message?: string;
    error?: string;
  }> {
    const actor = this.resolveSessionUser(payload.sessionToken);
    if (!actor) {
      return { ok: false, error: 'Authentication required.' };
    }
    if (actor.role !== 'admin') {
      return { ok: false, error: 'Administrator access is required.' };
    }

    const passwordErr = validatePasswordPolicy(payload.newPassword, payload.confirmPassword);
    if (passwordErr) {
      return { ok: false, error: passwordErr };
    }

    const targetUser = this.db.withConnection((conn) => {
      return conn
        .prepare(`SELECT * FROM users WHERE id = ? AND role IN ('admin', 'accountant') AND active = 1`)
        .get(payload.targetUserId) as UserRow | undefined;
    });
    if (!targetUser) {
      return { ok: false, error: 'User account not found.' };
    }

    const newPinHash = await bcrypt.hash(payload.newPassword, this.bcryptRounds);
    const nowIso = this.nowIso();

    this.db.withConnection((conn) => {
      const tx = conn.transaction(() => {
        conn
          .prepare(
            `UPDATE users
             SET pin_hash = ?, password_version = password_version + 1, updated_at = ?
             WHERE id = ?`
          )
          .run(newPinHash, nowIso, targetUser.id);

        conn.prepare(`DELETE FROM user_sessions WHERE user_id = ?`).run(targetUser.id);

        conn
          .prepare(
            `INSERT INTO auth_audit_logs (
               id, event_type, actor_user_id, actor_username, target_user_id, target_username, details, created_at
             ) VALUES (?, 'admin_staff_reset', ?, ?, ?, ?, ?, ?)`
          )
          .run(
            `audit-${crypto.randomUUID()}`,
            actor.id,
            actor.username,
            targetUser.id,
            targetUser.username,
            'Password reset by Administrator; previous sessions invalidated.',
            nowIso
          );
      });
      tx();
    });

    return {
      ok: true,
      targetUsername: targetUser.username,
      message: `Password reset successfully for @${targetUser.username}. All previous sessions were invalidated.`,
    };
  }

  public async verifyAdminPassword(payload: {
    sessionToken?: string | null;
    password: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const actor = this.resolveSessionUser(payload.sessionToken);
    if (!actor) {
      return { ok: false, error: 'Your session has expired. Please sign in again.' };
    }

    const rate = this.checkRateLimit('admin_verify');
    if (!rate.allowed) {
      return {
        ok: false,
        error: `Too many failed authorization attempts. Please wait ${Math.max(1, Math.ceil((rate.retryAfterSec ?? 60) / 60))} minute(s) and try again.`,
      };
    }

    const candidate = typeof payload.password === 'string' ? payload.password : '';
    if (!candidate.trim()) {
      return { ok: false, error: 'Please enter the administrator password.' };
    }

    let matched = false;
    if (actor.role === 'admin') {
      matched = await bcrypt.compare(candidate, actor.pin_hash);
    } else {
      const adminRows = this.db.withConnection((conn) => {
        return conn
          .prepare(`SELECT pin_hash FROM users WHERE role = 'admin' AND active = 1`)
          .all() as Array<{ pin_hash: string }>;
      });
      for (const adminRow of adminRows) {
        if (await bcrypt.compare(candidate, adminRow.pin_hash)) {
          matched = true;
          break;
        }
      }
    }

    if (!matched) {
      this.recordFailedAttempt('admin_verify');
      return { ok: false, error: 'Incorrect administrator password.' };
    }

    this.clearRateLimit('admin_verify');
    return { ok: true };
  }
}
