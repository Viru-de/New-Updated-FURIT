import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { HariKripaSqliteDatabase } from '../electron/database.ts';
import { OfflineAuthService } from '../electron/authService.ts';
import {
  KLYIA_RECOVERY_PUBLIC_KEY_SPKI_PEM,
  signSupportRecoveryToken,
} from '../electron/recoveryVerifier.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function runTests(): Promise<void> {
  const rootTmp = makeTempDir('harikripa-auth-test-');
  const originalFetch = globalThis.fetch;

  // Enforce strict offline guarantee: any network fetch call must fail the test immediately.
  globalThis.fetch = (() => {
    throw new Error('NETWORK_CALL_FORBIDDEN_IN_OFFLINE_AUTH');
  }) as typeof fetch;

  let passed = 0;
  async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  }

  // Generate ephemeral Ed25519 keypair purely in memory for testing (never stored on disk).
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const testPublicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const testPrivateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  let fakeNow = Date.now();
  const clock = () => fakeNow;

  const dbA = new HariKripaSqliteDatabase({ dataDir: path.join(rootTmp, 'pc-a', 'data') });
  const dbB = new HariKripaSqliteDatabase({ dataDir: path.join(rootTmp, 'pc-b', 'data') });

  const authA = new OfflineAuthService(dbA, {
    bcryptRounds: 4, // Fast cost factor strictly for unit test speed; production default is 10.
    sessionTtlMs: 60 * 60 * 1000, // 1 hour
    supportRecoveryPublicKeyPem: testPublicKeyPem,
    now: clock,
    maxFailedAttempts: 5,
    lockoutDurationMs: 15 * 60 * 1000,
  });

  const authB = new OfflineAuthService(dbB, {
    bcryptRounds: 4,
    supportRecoveryPublicKeyPem: testPublicKeyPem,
    now: clock,
  });

  let initialRecoveryCode = '';
  let adminSessionA = '';
  let adminSessionA2 = '';

  try {
    await test('1. No private key or default public key bypass embedded in recoveryVerifier', () => {
      assert.equal(KLYIA_RECOVERY_PUBLIC_KEY_SPKI_PEM, '');
      const verifierSrc = fs.readFileSync(path.resolve('electron/recoveryVerifier.ts'), 'utf8');
      assert.doesNotMatch(verifierSrc, /BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/);
    });

    await test('2. Fresh installation starts uninitialized with zero default users/passwords', async () => {
      const status = await authA.getSetupStatus();
      assert.equal(status.initialized, false);
      assert.equal(status.hasRecoveryCode, false);
      assert.ok(status.installationId.length > 10);

      // Default password "1234" must never log in.
      const loginAttempt = await authA.login('admin', '1234');
      assert.equal(loginAttempt.authenticated, false);
    });

    await test('3. First-time Admin setup validates password policy & stores only bcrypt hashes', async () => {
      // Reject weak / default / mismatched passwords.
      assert.equal(
        (
          await authA.completeInitialSetup({
            name: 'Owner A',
            username: 'owner_a',
            password: '1234',
            confirmPassword: '1234',
          })
        ).ok,
        false
      );
      assert.equal(
        (
          await authA.completeInitialSetup({
            name: 'Owner A',
            username: 'owner_a',
            password: 'abc',
            confirmPassword: 'abc',
          })
        ).ok,
        false
      );
      assert.equal(
        (
          await authA.completeInitialSetup({
            name: 'Owner A',
            username: 'owner_a',
            password: 'StrongPassword#1',
            confirmPassword: 'MismatchPassword#1',
          })
        ).ok,
        false
      );

      // Valid initial setup.
      const setupRes = await authA.completeInitialSetup({
        name: 'Owner A',
        username: 'owner_a',
        password: 'StrongPassword#1',
        confirmPassword: 'StrongPassword#1',
      });
      assert.equal(setupRes.ok, true);
      assert.ok(setupRes.sessionToken);
      assert.ok(setupRes.recoveryCode);
      assert.match(setupRes.recoveryCode!, /^HKR-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
      assert.equal((setupRes.user as unknown as Record<string, unknown>).pin_hash, undefined);

      initialRecoveryCode = setupRes.recoveryCode!;
      adminSessionA = setupRes.sessionToken!;

      // Confirm setup cannot be executed a second time.
      const secondSetup = await authA.completeInitialSetup({
        name: 'Attacker',
        username: 'evil',
        password: 'AnotherPassword#9',
        confirmPassword: 'AnotherPassword#9',
      });
      assert.equal(secondSetup.ok, false);

      // Inspect raw SQLite rows: ONLY salted bcrypt hashes stored, never plaintext.
      dbA.withConnection((conn) => {
        const userRow = conn
          .prepare(`SELECT pin_hash FROM users WHERE username = 'owner_a'`)
          .get() as { pin_hash: string };
        assert.match(userRow.pin_hash, /^\$2[aby]\$/);
        assert.notEqual(userRow.pin_hash, 'StrongPassword#1');
        assert.equal(bcrypt.compareSync('StrongPassword#1', userRow.pin_hash), true);

        const recRow = conn
          .prepare(`SELECT recovery_code_hash FROM installation_recovery WHERE id = 'primary'`)
          .get() as { recovery_code_hash: string };
        assert.match(recRow.recovery_code_hash, /^\$2[aby]\$/);
        assert.ok(!recRow.recovery_code_hash.includes(initialRecoveryCode));

        const sessRow = conn
          .prepare(`SELECT token_hash FROM user_sessions LIMIT 1`)
          .get() as { token_hash: string };
        assert.notEqual(sessRow.token_hash, adminSessionA);
        assert.equal(sessRow.token_hash.length, 64); // SHA-256 hex
      });

      // Plaintext recovery code must NOT work as a login password.
      const recAsPw = await authA.login('owner_a', initialRecoveryCode);
      assert.equal(recAsPw.authenticated, false);
    });

    await test('4. Successful/failed login, session validation, expiration & logout', async () => {
      const badPw = await authA.login('owner_a', 'WrongPassword!');
      assert.equal(badPw.authenticated, false);
      assert.equal(badPw.error, 'Invalid username or password.');

      const badUser = await authA.login('no_such_user', 'WrongPassword!');
      assert.equal(badUser.authenticated, false);
      assert.equal(badUser.error, 'Invalid username or password.');

      const okLogin = await authA.login('OWNER_A', 'StrongPassword#1');
      assert.equal(okLogin.authenticated, true);
      assert.ok(okLogin.sessionToken);
      adminSessionA2 = okLogin.sessionToken!;

      assert.equal((await authA.verifySession(adminSessionA)).authenticated, true);
      assert.equal((await authA.verifySession(adminSessionA2)).authenticated, true);
      assert.equal((await authA.verifySession('forged-token')).authenticated, false);

      // Logout invalidates only that session.
      await authA.logout(adminSessionA2);
      assert.equal((await authA.verifySession(adminSessionA2)).authenticated, false);
      assert.equal((await authA.verifySession(adminSessionA)).authenticated, true);

      // Advance clock past session TTL and confirm expiration.
      const fresh = await authA.login('owner_a', 'StrongPassword#1');
      assert.ok(fresh.sessionToken);
      fakeNow += 2 * 60 * 60 * 1000;
      assert.equal((await authA.verifySession(fresh.sessionToken)).authenticated, false);
      assert.equal((await authA.verifySession(adminSessionA)).authenticated, false);
    });

    await test('5. Change Password updates hash and invalidates ALL prior sessions', async () => {
      const s1 = (await authA.login('owner_a', 'StrongPassword#1')).sessionToken!;
      const s2 = (await authA.login('owner_a', 'StrongPassword#1')).sessionToken!;

      // Reject wrong current password.
      const wrongCur = await authA.changeOwnPassword({
        sessionToken: s1,
        currentPassword: 'WrongCurrentPassword',
        newPassword: 'UpdatedPassword#2',
        confirmPassword: 'UpdatedPassword#2',
      });
      assert.equal(wrongCur.ok, false);

      // Reject reusing same password.
      const samePw = await authA.changeOwnPassword({
        sessionToken: s1,
        currentPassword: 'StrongPassword#1',
        newPassword: 'StrongPassword#1',
        confirmPassword: 'StrongPassword#1',
      });
      assert.equal(samePw.ok, false);

      // Valid password change.
      const changed = await authA.changeOwnPassword({
        sessionToken: s1,
        currentPassword: 'StrongPassword#1',
        newPassword: 'UpdatedPassword#2',
        confirmPassword: 'UpdatedPassword#2',
      });
      assert.equal(changed.ok, true);
      assert.equal(changed.sessionsInvalidated, true);

      // Both prior sessions must be dead immediately.
      assert.equal((await authA.verifySession(s1)).authenticated, false);
      assert.equal((await authA.verifySession(s2)).authenticated, false);

      // Old password fails, new password succeeds.
      assert.equal((await authA.login('owner_a', 'StrongPassword#1')).authenticated, false);
      assert.equal((await authA.login('owner_a', 'UpdatedPassword#2')).authenticated, true);
    });

    let rotatedCodeAfterRec = '';
    await test('6. Forgot Password with valid/invalid recovery code, session invalidation & rotation', async () => {
      const activeSess = (await authA.login('owner_a', 'UpdatedPassword#2')).sessionToken!;

      // Invalid recovery code returns generic error.
      const invalidCodeRes = await authA.resetWithRecoveryCode({
        recoveryCode: 'HKR-AAAA-BBBB-CCCC-DDDD',
        targetUsername: 'owner_a',
        newPassword: 'RecoveredPassword#3',
        confirmPassword: 'RecoveredPassword#3',
      });
      assert.equal(invalidCodeRes.ok, false);
      assert.equal(invalidCodeRes.error, 'Invalid recovery details. Please check and try again.');

      // Wrong username with valid code returns the SAME generic error.
      const wrongUserRes = await authA.resetWithRecoveryCode({
        recoveryCode: initialRecoveryCode,
        targetUsername: 'ghost_user',
        newPassword: 'RecoveredPassword#3',
        confirmPassword: 'RecoveredPassword#3',
      });
      assert.equal(wrongUserRes.ok, false);
      assert.equal(wrongUserRes.error, 'Invalid recovery details. Please check and try again.');

      // Valid code (lowercase & without dashes) resets password and rotates code.
      const okReset = await authA.resetWithRecoveryCode({
        recoveryCode: initialRecoveryCode.toLowerCase().replace(/-/g, ''),
        targetUsername: 'owner_a',
        newPassword: 'RecoveredPassword#3',
        confirmPassword: 'RecoveredPassword#3',
      });
      assert.equal(okReset.ok, true);
      assert.ok(okReset.newRecoveryCode);
      assert.notEqual(okReset.newRecoveryCode, initialRecoveryCode);
      rotatedCodeAfterRec = okReset.newRecoveryCode!;

      // Prior session invalidated.
      assert.equal((await authA.verifySession(activeSess)).authenticated, false);

      // Old recovery code can NEVER be reused.
      const reuseOldCode = await authA.resetWithRecoveryCode({
        recoveryCode: initialRecoveryCode,
        targetUsername: 'owner_a',
        newPassword: 'ShouldNotWork#99',
        confirmPassword: 'ShouldNotWork#99',
      });
      assert.equal(reuseOldCode.ok, false);

      // Login with recovered password works.
      assert.equal((await authA.login('owner_a', 'RecoveredPassword#3')).authenticated, true);
    });

    await test('7. Klyia Technology Ed25519 offline recovery: fail-closed, invalid rejections & single-use', async () => {
      // Unconfigured public key build fails closed safely.
      const unconfiguredAuth = new OfflineAuthService(dbA, { bcryptRounds: 4, now: clock });
      const chUnconf = await unconfiguredAuth.getSupportRecoveryChallenge();
      const validShapeToken = signSupportRecoveryToken(
        {
          v: 1,
          jti: `nonce-${crypto.randomUUID()}`,
          installationId: chUnconf.installationId,
          challengeCode: chUnconf.challengeCode,
          iat: fakeNow,
          exp: fakeNow + 60 * 60 * 1000,
          purpose: 'password_reset',
        },
        testPrivateKeyPem
      );
      const failClosed = await unconfiguredAuth.resetWithSignedSupportToken({
        signedToken: validShapeToken,
        targetUsername: 'owner_a',
        newPassword: 'SupportPassword#4',
        confirmPassword: 'SupportPassword#4',
      });
      assert.equal(failClosed.ok, false);
      assert.match(failClosed.error || '', /not configured/i);

      // Generate fresh challenge for configured verifier.
      const challenge = await authA.getSupportRecoveryChallenge();
      const liveSess = (await authA.login('owner_a', 'RecoveredPassword#3')).sessionToken!;

      // Tampered token rejected.
      const goodPayload = {
        v: 1 as const,
        jti: `jti-${crypto.randomUUID()}`,
        installationId: challenge.installationId,
        challengeCode: challenge.challengeCode,
        iat: fakeNow,
        exp: fakeNow + 60 * 60 * 1000,
        purpose: 'password_reset' as const,
      };
      const validToken = signSupportRecoveryToken(goodPayload, testPrivateKeyPem);
      const tamperedToken = `${validToken.slice(0, -4)}AAAA`;
      assert.equal(
        (
          await authA.resetWithSignedSupportToken({
            signedToken: tamperedToken,
            targetUsername: 'owner_a',
            newPassword: 'SupportPassword#4',
            confirmPassword: 'SupportPassword#4',
          })
        ).ok,
        false
      );

      // Wrong installation ID rejected.
      const wrongInstToken = signSupportRecoveryToken(
        { ...goodPayload, jti: `jti-${crypto.randomUUID()}`, installationId: 'other-machine-id' },
        testPrivateKeyPem
      );
      assert.equal(
        (
          await authA.resetWithSignedSupportToken({
            signedToken: wrongInstToken,
            targetUsername: 'owner_a',
            newPassword: 'SupportPassword#4',
            confirmPassword: 'SupportPassword#4',
          })
        ).ok,
        false
      );

      // Expired token rejected.
      const expiredToken = signSupportRecoveryToken(
        {
          ...goodPayload,
          jti: `jti-${crypto.randomUUID()}`,
          iat: fakeNow - 2 * 60 * 60 * 1000,
          exp: fakeNow - 60 * 1000,
        },
        testPrivateKeyPem
      );
      assert.equal(
        (
          await authA.resetWithSignedSupportToken({
            signedToken: expiredToken,
            targetUsername: 'owner_a',
            newPassword: 'SupportPassword#4',
            confirmPassword: 'SupportPassword#4',
          })
        ).ok,
        false
      );

      // Valid signed token succeeds, rotates recovery code & invalidates live session.
      const okSupport = await authA.resetWithSignedSupportToken({
        signedToken: validToken,
        targetUsername: 'owner_a',
        newPassword: 'SupportPassword#4',
        confirmPassword: 'SupportPassword#4',
      });
      assert.equal(okSupport.ok, true);
      assert.ok(okSupport.newRecoveryCode);
      assert.notEqual(okSupport.newRecoveryCode, rotatedCodeAfterRec);
      assert.equal((await authA.verifySession(liveSess)).authenticated, false);
      assert.equal((await authA.login('owner_a', 'SupportPassword#4')).authenticated, true);

      // Replay of the exact same signed token must fail (single-use enforcement).
      await authA.getSupportRecoveryChallenge();
      const replayRes = await authA.resetWithSignedSupportToken({
        signedToken: validToken,
        targetUsername: 'owner_a',
        newPassword: 'ReplayPassword#9',
        confirmPassword: 'ReplayPassword#9',
      });
      assert.equal(replayRes.ok, false);
    });

    await test('8. Independent authentication across two separate installation databases', async () => {
      const setupB = await authB.completeInitialSetup({
        name: 'Owner B',
        username: 'owner_b',
        password: 'ComputerBPassword#7',
        confirmPassword: 'ComputerBPassword#7',
      });
      assert.equal(setupB.ok, true);
      assert.notEqual(setupB.installationId, dbA.getInstallationId());

      // Computer A session is invalid on Computer B.
      const sessA = (await authA.login('owner_a', 'SupportPassword#4')).sessionToken!;
      assert.equal((await authB.verifySession(sessA)).authenticated, false);

      // Computer A credentials cannot log into Computer B.
      assert.equal((await authB.login('owner_a', 'SupportPassword#4')).authenticated, false);

      // Computer A recovery code cannot reset Computer B.
      assert.equal(
        (
          await authB.resetWithRecoveryCode({
            recoveryCode: rotatedCodeAfterRec,
            targetUsername: 'owner_b',
            newPassword: 'HackedPassword#1',
            confirmPassword: 'HackedPassword#1',
          })
        ).ok,
        false
      );
    });

    await test('9. Admin role-based staff creation, audit listing & brute-force rate limit persistence', async () => {
      const adminTok = (await authA.login('owner_a', 'SupportPassword#4')).sessionToken!;
      const createStaff = await authA.createStaffUser({
        sessionToken: adminTok,
        name: 'Munim Staff',
        username: 'munim1',
        role: 'accountant',
        password: 'StaffPassword#1',
        confirmPassword: 'StaffPassword#1',
      });
      assert.equal(createStaff.ok, true);
      assert.ok(createStaff.user);

      // Staff cannot list users or reset passwords.
      const staffTok = (await authA.login('munim1', 'StaffPassword#1')).sessionToken!;
      assert.equal((await authA.listUsers(staffTok)).ok, false);
      assert.equal(
        (
          await authA.adminResetUserPassword({
            sessionToken: staffTok,
            targetUserId: createStaff.user!.id,
            newPassword: 'StaffPassword#2',
            confirmPassword: 'StaffPassword#2',
          })
        ).ok,
        false
      );

      // Admin can list users with zero password hashes exposed.
      const listed = await authA.listUsers(adminTok);
      assert.equal(listed.ok, true);
      assert.equal(listed.users!.length, 2);
      for (const u of listed.users!) {
        assert.equal((u as unknown as Record<string, unknown>).pin_hash, undefined);
      }

      // Admin resets staff password -> staff session invalidated.
      const resetStaff = await authA.adminResetUserPassword({
        sessionToken: adminTok,
        targetUserId: createStaff.user!.id,
        newPassword: 'StaffPassword#2',
        confirmPassword: 'StaffPassword#2',
      });
      assert.equal(resetStaff.ok, true);
      assert.equal((await authA.verifySession(staffTok)).authenticated, false);
      assert.equal((await authA.login('munim1', 'StaffPassword#2')).authenticated, true);

      // Brute-force lockout persists across service restart.
      for (let i = 0; i < 5; i++) {
        await authA.login('owner_a', `WrongAttempt-${i}`);
      }
      const restartedAuthA = new OfflineAuthService(dbA, {
        bcryptRounds: 4,
        now: clock,
      });
      const lockedAttempt = await restartedAuthA.login('owner_a', 'SupportPassword#4');
      assert.equal(lockedAttempt.authenticated, false);
      assert.match(lockedAttempt.error || '', /too many failed/i);

      // Advance clock past lockout window -> login succeeds again.
      fakeNow += 16 * 60 * 1000;
      assert.equal((await restartedAuthA.login('owner_a', 'SupportPassword#4')).authenticated, true);
    });

    await test('10. Existing business records (Company Bill Profiles) remain completely untouched', () => {
      const profilesA = dbA.getCollection('company_profiles');
      assert.equal(profilesA.length, 2);
      assert.deepEqual(
        profilesA.map((p) => p.name).sort(),
        ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL']
      );
      assert.equal(dbA.getInfo().integrityCheck, 'ok');
      assert.equal(dbB.getInfo().integrityCheck, 'ok');
    });

    await test('11. Unlock Dashboard / admin authorization verifies SQLite bcrypt hash, rejects 1234, and rate-limits across restart', async () => {
      // Unauthenticated / logged-out session must fail closed.
      const unauth = await authA.verifyAdminPassword({
        sessionToken: null,
        password: 'SupportPassword#4',
      });
      assert.equal(unauth.ok, false);

      // Admin session accepts valid password and rejects default PIN 1234 / wrong password.
      const adminLogin = await authA.login('owner_a', 'SupportPassword#4');
      assert.equal(adminLogin.authenticated, true);
      assert.ok(adminLogin.sessionToken);

      assert.equal(
        (await authA.verifyAdminPassword({ sessionToken: adminLogin.sessionToken, password: '1234' })).ok,
        false
      );
      assert.equal(
        (await authA.verifyAdminPassword({ sessionToken: adminLogin.sessionToken, password: 'WrongPassword#9' })).ok,
        false
      );
      assert.equal(
        (await authA.verifyAdminPassword({ sessionToken: adminLogin.sessionToken, password: 'SupportPassword#4' })).ok,
        true
      );

      // Accountant session rejects accountant's own password, accepts active admin's password.
      const staffLogin = await authA.login('munim1', 'StaffPassword#2');
      assert.equal(staffLogin.authenticated, true);
      assert.ok(staffLogin.sessionToken);

      assert.equal(
        (await authA.verifyAdminPassword({ sessionToken: staffLogin.sessionToken, password: 'StaffPassword#2' })).ok,
        false
      );
      assert.equal(
        (await authA.verifyAdminPassword({ sessionToken: staffLogin.sessionToken, password: 'SupportPassword#4' })).ok,
        true
      );

      // Brute-force lockout on verifyAdminPassword persists across auth service restart.
      for (let i = 0; i < 5; i++) {
        await authA.verifyAdminPassword({ sessionToken: adminLogin.sessionToken, password: `Bad#${i}` });
      }
      const restartedAuth = new OfflineAuthService(dbA, {
        bcryptRounds: 4,
        supportRecoveryPublicKeyPem: testPublicKeyPem,
        now: () => fakeNow,
      });
      const locked = await restartedAuth.verifyAdminPassword({
        sessionToken: adminLogin.sessionToken,
        password: 'SupportPassword#4',
      });
      assert.equal(locked.ok, false);
      assert.match(locked.error || '', /too many failed/i);

      // Lockout expires cleanly and password works again without resetting DB.
      fakeNow += 16 * 60 * 1000;
      const unlocked = await restartedAuth.verifyAdminPassword({
        sessionToken: adminLogin.sessionToken,
        password: 'SupportPassword#4',
      });
      assert.equal(unlocked.ok, true);
    });

    console.log(`\nALL ${passed} OFFLINE AUTHENTICATION & RECOVERY TESTS PASSED.`);
  } finally {
    globalThis.fetch = originalFetch;
    dbA.close();
    dbB.close();
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
