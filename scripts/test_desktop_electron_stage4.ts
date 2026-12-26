import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HariKripaSqliteDatabase } from '../electron/database.ts';
import { OfflineAuthService } from '../electron/authService.ts';
import { signSupportRecoveryToken } from '../electron/recoveryVerifier.ts';
import { IPC_CHANNELS, isApprovedIpcChannel } from '../electron/ipcChannels.ts';
import {
  APP_PROTOCOL_ORIGIN,
  DESKTOP_CONTENT_SECURITY_POLICY,
  isAllowedInternalNavigationUrl,
  resolveAppProtocolAsset,
  resolvePrintPageSize,
  sanitizeExportFilename,
  validateApprovedWhatsAppUrl,
  validateBackupDbPath,
} from '../electron/desktopSecurity.ts';
import { registerDesktopIpcHandlers } from '../electron/ipcHandlers.ts';
import { createPreloadDesktopBridge } from '../electron/preload.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function runTests(): Promise<void> {
  const rootTmp = makeTempDir('harikripa-stage4-test-');
  const originalFetch = globalThis.fetch;

  // Enforce offline requirement: zero HTTP calls permitted during desktop startup/operations.
  globalThis.fetch = (() => {
    throw new Error('NETWORK_FORBIDDEN_IN_OFFLINE_ELECTRON_TEST');
  }) as typeof fetch;

  let passed = 0;
  async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  }

  // Ephemeral Ed25519 keypair in memory for Klyia support recovery verification.
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const dataDir = path.join(rootTmp, 'HariKripaERP', 'data');
  const db = new HariKripaSqliteDatabase({ dataDir });
  const auth = new OfflineAuthService(db, {
    bcryptRounds: 4,
    supportRecoveryPublicKeyPem: publicKeyPem,
  });

  // In-memory IPC bus simulating Electron ipcMain.handle <-> ipcRenderer.invoke
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const openedExternalUrls: string[] = [];
  const printCalls: Array<Record<string, unknown>> = [];
  const pdfCalls: Array<Record<string, unknown>> = [];
  let nextSaveDialog: { canceled: boolean; filePath?: string } = { canceled: true };
  let nextOpenDialog: { canceled: boolean; filePaths: string[] } = { canceled: true, filePaths: [] };

  const registeredChannels = registerDesktopIpcHandlers({
    ipcMain: {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    db,
    auth,
    dialog: {
      showSaveDialog: async () => nextSaveDialog,
      showOpenDialog: async () => nextOpenDialog,
    },
    shell: {
      openExternal: async (url) => {
        openedExternalUrls.push(url);
      },
    },
    getWebContents: () => ({
      print: (options, callback) => {
        printCalls.push(options);
        callback?.(true);
      },
      printToPDF: async (options) => {
        pdfCalls.push(options);
        return Buffer.from('%PDF-1.4\n%HariKripaOfflineTest\n%%EOF', 'utf8');
      },
    }),
    appVersion: '1.0.0',
    userDataDir: path.dirname(dataDir),
    platform: 'win32',
  });

  const invoke = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (!handler) {
      throw new Error(`Unauthorized or unregistered IPC channel: ${channel}`);
    }
    return handler({}, ...args);
  };

  const bridge = createPreloadDesktopBridge(invoke, 'win32', '1.0.0');

  try {
    await test('1. All registered IPC channels belong strictly to IPC_CHANNELS allowlist', async () => {
      assert.ok(registeredChannels.length >= 30);
      for (const ch of registeredChannels) {
        assert.equal(isApprovedIpcChannel(ch), true, `Channel not allowlisted: ${ch}`);
      }
      assert.equal(isApprovedIpcChannel('hk:db:rawSql'), false);
      await assert.rejects(() => invoke('hk:db:rawSql', 'SELECT * FROM users'));
      assert.equal(handlers.has('hk:db:exec'), false);
    });

    await test('2. SQLite initialized before React mount & exposed safely via preload bridge', async () => {
      const info = await bridge.db!.getInfo();
      assert.equal(info.journalMode.toLowerCase(), 'wal');
      assert.equal(info.foreignKeys, true);
      assert.equal(info.schemaVersion, 2);
      assert.equal(info.integrityCheck, 'ok');
      assert.equal(info.tableCounts.company_profiles, 2);

      const paths = await bridge.app!.getPaths!();
      assert.equal(paths.dbPath, db.paths.dbPath);
    });

    await test('3. Offline auth, First-Time Setup, Change Password, Recovery Code & Klyia token via IPC bridge', async () => {
      const status = await bridge.userAuth!.getSetupStatus();
      assert.equal(status.initialized, false);

      const setup = await bridge.userAuth!.completeInitialSetup({
        name: 'Desktop Owner',
        username: 'owner',
        password: 'DesktopPassword#1',
        confirmPassword: 'DesktopPassword#1',
      });
      assert.equal(setup.ok, true);
      assert.ok(setup.sessionToken);
      assert.ok(setup.recoveryCode);

      // Login rejects wrong password & accepts valid password.
      assert.equal((await bridge.userAuth!.login('owner', '1234')).authenticated, false);
      const loginOk = await bridge.userAuth!.login('owner', 'DesktopPassword#1');
      assert.equal(loginOk.authenticated, true);
      assert.ok(loginOk.sessionToken);

      // Change password invalidates old session.
      const changed = await bridge.userAuth!.changeOwnPassword({
        sessionToken: loginOk.sessionToken,
        currentPassword: 'DesktopPassword#1',
        newPassword: 'DesktopPassword#2',
        confirmPassword: 'DesktopPassword#2',
      });
      assert.equal(changed.ok, true);
      assert.equal((await bridge.userAuth!.verifySession(loginOk.sessionToken)).authenticated, false);

      // Forgot password with Installation Recovery Code.
      const rec = await bridge.userAuth!.resetWithRecoveryCode({
        recoveryCode: setup.recoveryCode!,
        targetUsername: 'owner',
        newPassword: 'DesktopPassword#3',
        confirmPassword: 'DesktopPassword#3',
      });
      assert.equal(rec.ok, true);
      assert.ok(rec.newRecoveryCode);

      // Klyia Support Recovery token over IPC.
      const ch = await bridge.userAuth!.getSupportRecoveryChallenge();
      const now = Date.now();
      const signed = signSupportRecoveryToken(
        {
          v: 1,
          jti: `ipc-jti-${crypto.randomUUID()}`,
          installationId: ch.installationId,
          challengeCode: ch.challengeCode,
          iat: now,
          exp: now + 3600 * 1000,
          purpose: 'password_reset',
        },
        privateKeyPem
      );
      const supportReset = await bridge.userAuth!.resetWithSignedSupportToken({
        signedToken: signed,
        targetUsername: 'owner',
        newPassword: 'DesktopPassword#4',
        confirmPassword: 'DesktopPassword#4',
      });
      assert.equal(supportReset.ok, true);
      assert.equal((await bridge.userAuth!.login('owner', 'DesktopPassword#4')).authenticated, true);
    });

    await test('4. DB CRUD works through preload bridge; unauthorized tables & protected KV keys blocked', async () => {
      const up = await bridge.db!.upsertRecord('customers', {
        id: 'ipc-c1',
        name: 'IPC Mandi Buyer',
        mobile: '9876543210',
        openingBalance: 1000,
        openingBalanceType: 'debit',
        openingCrateBalance: 2,
        active: true,
        createdAt: '2026-12-26T00:00:00.000Z',
      });
      assert.equal(up.ok, true);
      assert.equal((await bridge.db!.getCollection('customers')).length, 1);

      // Normal KV works.
      assert.equal((await bridge.db!.setKv('ui_sidebar_collapsed', '1')).ok, true);
      assert.equal(await bridge.db!.getKv('ui_sidebar_collapsed'), '1');

      // Protected auth/security KV keys strictly blocked.
      await assert.rejects(() => bridge.db!.getKv('auth_rate_limits'));
      assert.equal((await bridge.db!.setKv('auth_rate_limits', '{}')).ok, false);
      assert.equal((await bridge.db!.setKv('pending_support_challenge', '{}')).ok, false);

      // Unauthorized collection table rejected.
      await assert.rejects(() => bridge.db!.getCollection('users' as never));
      await assert.rejects(() => bridge.db!.deleteRecord('user_sessions' as never, 'x'));
    });

    await test('5. Backup & restore via native dialogs, cancellation, and .db extension restriction', async () => {
      const dialogBackupPath = path.join(rootTmp, 'dialog_backup.db');

      // Cancelled dialog returns cleanly.
      nextSaveDialog = { canceled: true };
      assert.equal((await bridge.backup!.chooseAndCreateBackup!()).ok, false);

      // Non-.db path rejected.
      assert.equal((await bridge.backup!.createSqliteBackup!(path.join(rootTmp, 'evil.exe'))).ok, false);
      assert.equal(validateBackupDbPath(path.join(rootTmp, 'notes.txt')).ok, false);

      // Successful backup via Save dialog.
      nextSaveDialog = { canceled: false, filePath: dialogBackupPath };
      const bRes = await bridge.backup!.chooseAndCreateBackup!();
      assert.equal(bRes.ok, true);
      assert.equal(bRes.integrityCheck, 'ok');
      assert.equal(fs.existsSync(dialogBackupPath), true);

      // Mutate live DB, then restore via Open dialog.
      assert.equal((await bridge.db!.deleteRecord('customers', 'ipc-c1')).ok, true);
      assert.equal((await bridge.db!.getCollection('customers')).length, 0);

      nextOpenDialog = { canceled: false, filePaths: [dialogBackupPath] };
      const rRes = await bridge.backup!.chooseAndRestoreBackup!();
      assert.equal(rRes.ok, true);
      assert.equal(rRes.integrityCheck, 'ok');
      assert.ok(rRes.safetyBackupPath && fs.existsSync(rRes.safetyBackupPath));
      assert.equal((await bridge.db!.getCollection('customers')).length, 1);
    });

    await test('6. Printing and PDF export preserve A4, A5, B6, B7 & Compact layouts', async () => {
      for (const fmt of ['A4', 'A5', 'B6', 'B7', 'Compact'] as const) {
        const printed = await bridge.print!.printCurrentView!({ pageSize: fmt, silent: true });
        assert.equal(printed, true);
        const pdfBytes = await bridge.print!.exportCurrentPdf!({
          filename: `bill_${fmt}.pdf`,
          pageSize: fmt,
        });
        assert.ok(pdfBytes && pdfBytes.byteLength > 10);
      }

      assert.equal(printCalls.length, 5);
      assert.equal(pdfCalls.length, 5);
      assert.equal(resolvePrintPageSize('A4').pageSize, 'A4');
      assert.equal(resolvePrintPageSize('A5').pageSize, 'A5');
      assert.deepEqual(resolvePrintPageSize('B6').pageSize, { width: 125000, height: 176000 });
      assert.deepEqual(resolvePrintPageSize('B7').pageSize, { width: 88000, height: 125000 });
      assert.deepEqual(resolvePrintPageSize('Compact').pageSize, { width: 140000, height: 210000 });
      assert.equal(pdfCalls[0]?.printBackground, true);
      assert.equal(pdfCalls[0]?.preferCSSPageSize, true);
      assert.equal(sanitizeExportFilename('..\\..\\bad:name?.pdf'), 'bad_name_.pdf');
    });

    await test('7. External WhatsApp URL allowlist accepts WhatsApp & blocks arbitrary URLs', async () => {
      const ok1 = await bridge.app!.openExternalWhatsApp!('https://wa.me/917566996333?text=Hello');
      const ok2 = await bridge.app!.openExternalWhatsApp!('https://api.whatsapp.com/send?phone=917566996333');
      const ok3 = await bridge.app!.openExternalWhatsApp!('https://web.whatsapp.com/');
      assert.equal(ok1.ok, true);
      assert.equal(ok2.ok, true);
      assert.equal(ok3.ok, true);
      assert.equal(openedExternalUrls.length, 3);

      const blockedUrls = [
        'http://wa.me/917566996333',
        'https://evil.example.com/',
        'https://wa.me.evil.com/917566996333',
        'https://user:pass@wa.me/917566996333',
        'https://wa.me:8443/917566996333',
        'javascript:alert(1)',
        'file:///C:/Windows/win.ini',
      ];
      for (const bad of blockedUrls) {
        const res = await bridge.app!.openExternalWhatsApp!(bad);
        assert.equal(res.ok, false, `Should reject URL: ${bad}`);
        assert.equal(validateApprovedWhatsAppUrl(bad).ok, false);
      }
      assert.equal(openedExternalUrls.length, 3);
    });

    await test('8. app:// protocol asset resolver serves dist/ offline & blocks path traversal', () => {
      const distRoot = path.resolve('dist');
      const indexRes = resolveAppProtocolAsset(`${APP_PROTOCOL_ORIGIN}/`, distRoot);
      assert.equal(indexRes.ok, true);
      if (indexRes.ok) {
        assert.match(indexRes.contentType, /text\/html/);
      }

      const spaRoute = resolveAppProtocolAsset(`${APP_PROTOCOL_ORIGIN}/customers/ledger`, distRoot);
      assert.equal(spaRoute.ok, true);

      const traversal1 = resolveAppProtocolAsset(`${APP_PROTOCOL_ORIGIN}/../../package.json`, distRoot);
      const traversal2 = resolveAppProtocolAsset(`${APP_PROTOCOL_ORIGIN}/%2e%2e%2fpackage.json`, distRoot);
      const badOrigin = resolveAppProtocolAsset('https://example.com/index.html', distRoot);
      assert.equal(traversal1.ok, false);
      assert.equal(traversal2.ok, false);
      assert.equal(badOrigin.ok, false);

      assert.equal(isAllowedInternalNavigationUrl(`${APP_PROTOCOL_ORIGIN}/billing`), true);
      assert.equal(isAllowedInternalNavigationUrl('https://google.com'), false);
      assert.match(DESKTOP_CONTENT_SECURITY_POLICY, /default-src 'self' app:\/\/harikripa/);
    });

    await test('9. Main & preload security settings + sandboxed preload CJS bundle check', () => {
      const mainSrc = fs.readFileSync(path.resolve('electron/main.ts'), 'utf8');
      const preloadSrc = fs.readFileSync(path.resolve('electron/preload.ts'), 'utf8');

      assert.match(mainSrc, /requestSingleInstanceLock\(\)/);
      assert.match(mainSrc, /contextIsolation:\s*true/);
      assert.match(mainSrc, /nodeIntegration:\s*false/);
      assert.match(mainSrc, /sandbox:\s*true/);
      assert.match(mainSrc, /webviewTag:\s*false/);
      assert.match(mainSrc, /will-navigate/);
      assert.match(mainSrc, /setWindowOpenHandler/);
      assert.doesNotMatch(preloadSrc, /node:fs|node:path|node:crypto|better-sqlite3/);

      // Bundle preload with esbuild as CJS (matching Electron sandbox: true requirement).
      const preloadOut = path.join(rootTmp, 'preload.cjs');
      execFileSync(
        'npx',
        [
          'esbuild',
          'electron/preload.ts',
          '--bundle',
          '--platform=node',
          '--format=cjs',
          '--external:electron',
          `--outfile=${preloadOut}`,
        ],
        { stdio: 'pipe' }
      );
      assert.ok(fs.existsSync(preloadOut) && fs.statSync(preloadOut).size > 500);

      // Bundle main with esbuild as ESM (externalizing native better-sqlite3 and electron).
      const mainOut = path.join(rootTmp, 'main.mjs');
      execFileSync(
        'npx',
        [
          'esbuild',
          'electron/main.ts',
          '--bundle',
          '--platform=node',
          '--format=esm',
          '--external:electron',
          '--external:better-sqlite3',
          `--outfile=${mainOut}`,
        ],
        { stdio: 'pipe' }
      );
      assert.ok(fs.existsSync(mainOut) && fs.statSync(mainOut).size > 1000);
    });

    await test('10. Existing Company Bill Profiles remain intact', async () => {
      const profiles = await bridge.db!.getCollection('company_profiles');
      assert.equal(profiles.length, 2);
      assert.deepEqual(
        profiles.map((p) => p.name).sort(),
        ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL']
      );
    });

    console.log(`\nALL ${passed} STAGE 4 ELECTRON SHELL, PRELOAD & IPC TESTS PASSED.`);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
