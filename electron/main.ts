import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { HariKripaSqliteDatabase, resolveDesktopDatabasePaths } from './database.ts';
import { OfflineAuthService } from './authService.ts';
import {
  APP_PROTOCOL_ORIGIN,
  APP_PROTOCOL_SCHEME,
  createPrintJobStore,
  DESKTOP_CONTENT_SECURITY_POLICY,
  DESKTOP_PRINT_CONTENT_SECURITY_POLICY,
  isAllowedInternalNavigationUrl,
  isPrintJobUrl,
  resolveAppProtocolAsset,
  validateApprovedWhatsAppUrl,
} from './desktopSecurity.ts';
import {
  ElectronPrintService,
  type PrintBrowserWindowLike,
} from './printService.ts';
import {
  registerDesktopIpcHandlers,
  type DialogLike,
  type IpcMainLike,
  type ShellLike,
  type WebContentsLike,
} from './ipcHandlers.ts';

/**
 * Electron Main Process for HariKripa ERP (Stage 4).
 *
 * Lifecycle & guarantees:
 * 1. Single-instance lock prevents duplicate desktop processes on the same PC.
 * 2. Registers privileged `app://` protocol so bundled React + local fonts load 100% offline.
 * 3. Resolves Windows AppData path (%APPDATA%\HariKripaERP\data\harikripa.db) and initializes
 *    SQLite + OfflineAuthService BEFORE creating BrowserWindow / mounting React.
 * 4. Hardens BrowserWindow (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`,
 *    strict CSP, navigation guard, popup blocking).
 * 5. Opens approved WhatsApp HTTPS links externally via `shell.openExternal` only.
 * 6. Closes SQLite cleanly on shutdown.
 */

interface ElectronBrowserWindow extends PrintBrowserWindowLike {
  isMinimized: () => boolean;
  restore: () => void;
  focus: () => void;
  show: () => void;
  on: (event: string, listener: () => void) => void;
  webContents: WebContentsLike & {
    on: (event: string, listener: (e: { preventDefault: () => void }, url: string) => void) => void;
    setWindowOpenHandler: (handler: (details: { url: string }) => { action: 'deny' }) => void;
  };
}

interface ElectronModule {
  app: {
    getName: () => string;
    getVersion: () => string;
    getAppPath: () => string;
    getPath: (name: string) => string;
    setAppUserModelId: (id: string) => void;
    requestSingleInstanceLock: () => boolean;
    quit: () => void;
    whenReady: () => Promise<void>;
    on: (event: string, listener: (...args: unknown[]) => void) => void;
  };
  BrowserWindow: new (options: Record<string, unknown>) => ElectronBrowserWindow;
  ipcMain: IpcMainLike;
  dialog: DialogLike;
  shell: ShellLike;
  protocol: {
    registerSchemesAsPrivileged: (schemes: Array<Record<string, unknown>>) => void;
    handle: (scheme: string, handler: (request: Request) => Promise<Response> | Response) => void;
  };
  session: {
    defaultSession: {
      webRequest: {
        onHeadersReceived: (
          listener: (
            details: { url?: string; responseHeaders?: Record<string, string[]> },
            callback: (res: { responseHeaders?: Record<string, string[]> }) => void
          ) => void
        ) => void;
      };
    };
  };
  Menu: {
    setApplicationMenu: (menu: null) => void;
  };
}

const APP_USER_MODEL_ID = 'com.klyiatechnology.harikripaerp';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow: ElectronBrowserWindow | null = null;
let database: HariKripaSqliteDatabase | null = null;
let authService: OfflineAuthService | null = null;
const printJobStore = createPrintJobStore();

function resolveAppIconPath(appRootDir: string): string | undefined {
  const rawResourcesPath =
    typeof process !== 'undefined'
      ? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
      : undefined;
  const resourcesPath = typeof rawResourcesPath === 'string' ? rawResourcesPath : '';
  const candidates = [
    ...(resourcesPath ? [path.join(resourcesPath, 'icon.ico'), path.join(resourcesPath, 'icon.png')] : []),
    path.join(appRootDir, 'build', 'icon.ico'),
    path.join(appRootDir, 'build', 'icon.png'),
    path.join(appRootDir, 'dist', 'assets', 'hfc_circle_logo.png'),
    path.join(appRootDir, 'public', 'assets', 'hfc_circle_logo.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function resolvePreloadPath(): string {
  const cjsCandidate = path.join(__dirname, 'preload.cjs');
  if (fs.existsSync(cjsCandidate)) return cjsCandidate;
  return path.join(__dirname, 'preload.js');
}

function handleExternalOrBlockedUrl(shell: ShellLike, rawUrl: string): void {
  const check = validateApprovedWhatsAppUrl(rawUrl);
  if (check.ok && check.url) {
    void shell.openExternal(check.url);
  }
}

function createMainWindow(electron: ElectronModule, appRootDir: string): ElectronBrowserWindow {
  const iconPath = resolveAppIconPath(appRootDir);
  const win = new electron.BrowserWindow({
    title: 'HariKripa ERP',
    width: 1366,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    frame: true,
    minimizable: true,
    maximizable: true,
    closable: true,
    backgroundColor: '#f1f5f9',
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  // Prevent arbitrary websites or ephemeral print-job URLs from navigating inside the main ERP window.
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedInternalNavigationUrl(targetUrl) || isPrintJobUrl(targetUrl)) {
      event.preventDefault();
      handleExternalOrBlockedUrl(electron.shell, targetUrl);
    }
  });

  // Deny all in-app popups/windows; allow only approved WhatsApp links externally.
  win.webContents.setWindowOpenHandler(({ url }) => {
    handleExternalOrBlockedUrl(electron.shell, url);
    return { action: 'deny' };
  });

  win.on('ready-to-show', () => {
    win.show();
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  void win.loadURL(`${APP_PROTOCOL_ORIGIN}/`);
  return win;
}

async function runPackagedSmokeTest(electron: ElectronModule): Promise<void> {
  const { app } = electron;
  const smokeDirRaw = (process.env.HARIKRIPA_SMOKE_TEST_DIR || '').trim();
  if (!smokeDirRaw) {
    console.error('SMOKE_TEST_ABORTED: HARIKRIPA_SMOKE_TEST_DIR must be set to an isolated temp directory.');
    process.exit(1);
    return;
  }

  const smokeDir = path.resolve(smokeDirRaw);
  const dataDir = path.join(smokeDir, 'data');
  const backupDir = path.join(smokeDir, 'backups');
  const dbPath = path.join(dataDir, 'harikripa.db');
  const reportPath = path.join(smokeDir, 'smoke-result.json');

  try {
    fs.mkdirSync(smokeDir, { recursive: true });
    const smokeDb = new HariKripaSqliteDatabase({ dataDir, backupDir, dbPath });
    try {
      const info = smokeDb.getInfo();
      if (info.journalMode.toLowerCase() !== 'wal') {
        throw new Error(`Expected WAL mode, got: ${info.journalMode}`);
      }
      if (!info.foreignKeys) {
        throw new Error('Expected SQLite foreign keys ON');
      }
      if (info.integrityCheck !== 'ok') {
        throw new Error(`Integrity check failed: ${info.integrityCheck}`);
      }
      if (info.schemaVersion !== 2) {
        throw new Error(`Expected schemaVersion 2, got: ${info.schemaVersion}`);
      }

      const profiles = smokeDb.getCollection('company_profiles');
      const profileNames = profiles.map((p) => p.name).sort();
      if (
        profileNames.length !== 2 ||
        profileNames[0] !== 'HARIKRIPA FRUIT COMPANY' ||
        profileNames[1] !== 'JAIRAM DHIRUMAL'
      ) {
        throw new Error(`Unexpected seeded Company Bill Profiles: ${JSON.stringify(profileNames)}`);
      }

      // CRUD check inside the packaged Electron binary
      const upsert = smokeDb.upsertRecord('customers', {
        id: 'smoke-cust-1',
        name: 'Smoke Test Buyer',
        mobile: '9999900000',
        openingBalance: 0,
        openingBalanceType: 'debit',
        openingCrateBalance: 0,
        active: true,
        createdAt: new Date().toISOString(),
      });
      if (!upsert.ok) throw new Error(`Customer upsert failed: ${upsert.error}`);

      const customers = smokeDb.getCollection('customers');
      if (customers.length !== 1 || customers[0].id !== 'smoke-cust-1') {
        throw new Error('Customer readback mismatch inside packaged runtime');
      }

      // Offline auth + recovery code check inside the packaged Electron binary
      const smokeAuth = new OfflineAuthService(smokeDb, { bcryptRounds: 4 });
      const setup = await smokeAuth.completeInitialSetup({
        name: 'Smoke Admin',
        username: 'admin',
        password: 'SmokePassword#1',
        confirmPassword: 'SmokePassword#1',
      });
      if (!setup.ok || !setup.recoveryCode) {
        throw new Error(`Initial setup failed: ${setup.error || 'no recovery code'}`);
      }
      const loginOk = await smokeAuth.login('admin', 'SmokePassword#1');
      if (!loginOk.authenticated) throw new Error('Smoke login failed');
      const badDefault = await smokeAuth.login('admin', '1234');
      if (badDefault.authenticated) throw new Error('Default 1234 login must be rejected');
      const resetOk = await smokeAuth.resetWithRecoveryCode({
        recoveryCode: setup.recoveryCode,
        targetUsername: 'admin',
        newPassword: 'SmokePassword#2',
        confirmPassword: 'SmokePassword#2',
      });
      if (!resetOk.ok) throw new Error(`Recovery code reset failed: ${resetOk.error}`);

      // Atomic backup + restore check
      const backupFile = path.join(backupDir, 'smoke_backup.db');
      const backup = await smokeDb.createBackup(backupFile);
      if (!backup.ok || backup.integrityCheck !== 'ok') {
        throw new Error(`Backup failed: ${backup.error || backup.integrityCheck}`);
      }
      smokeDb.deleteRecord('customers', 'smoke-cust-1');
      if (smokeDb.getCollection('customers').length !== 0) {
        throw new Error('Customer delete failed');
      }
      const restore = await smokeDb.restoreBackup(backupFile);
      if (!restore.ok || restore.integrityCheck !== 'ok' || !restore.safetyBackupPath) {
        throw new Error(`Restore failed: ${restore.error || restore.integrityCheck}`);
      }
      if (smokeDb.getCollection('customers').length !== 1) {
        throw new Error('Restored customer missing');
      }

      // Dedicated print-to-PDF check inside the actual packaged Electron Chromium runtime
      const smokePrintService = new ElectronPrintService({
        jobStore: printJobStore,
        createWindow: (options) => new electron.BrowserWindow(options),
      });
      const smokePdfBytes = await smokePrintService.exportHtmlPdf({
        pageSize: 'A5',
        title: 'Smoke Test Bill',
        html: `<!doctype html><html><head><meta charset="utf-8"><style>@page { size: A5 portrait; margin: 4mm; } html,body { margin:0; padding:0; background:#fff; color:#000; font-family: Arial, sans-serif; }</style></head><body><div id="erp-isolated-print-mount" style="display:block;padding:8px;"><h1>HARIKRIPA FRUIT COMPANY</h1><p>Smoke Test Printable Bill</p></div></body></html>`,
      });
      if (!smokePdfBytes || smokePdfBytes.byteLength < 500) {
        throw new Error(`Packaged printToPDF produced unexpectedly small output (${smokePdfBytes?.byteLength ?? 0} bytes)`);
      }

      const report = {
        ok: true,
        platform: process.platform,
        arch: process.arch,
        electronVersion: process.versions.electron,
        nodeVersion: process.versions.node,
        modulesAbi: process.versions.modules,
        journalMode: info.journalMode,
        foreignKeys: info.foreignKeys,
        schemaVersion: info.schemaVersion,
        integrityCheck: info.integrityCheck,
        seededProfiles: profileNames,
        backupRestored: true,
        recoveryVerified: true,
        printToPdfBytes: smokePdfBytes.byteLength,
        appVersion: app.getVersion(),
      };
      fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
      console.log('PACKAGED_SMOKE_TEST_PASSED', JSON.stringify(report));
    } finally {
      smokeDb.close();
    }
    process.exit(0);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    try {
      fs.writeFileSync(
        reportPath,
        JSON.stringify({ ok: false, error: message }, null, 2),
        'utf8'
      );
    } catch {}
    console.error('PACKAGED_SMOKE_TEST_FAILED:', message);
    process.exit(1);
  }
}

export function startElectronDesktopApp(): void {
  const require = createRequire(import.meta.url);
  const electron = require('electron') as ElectronModule;
  const { app, protocol, session, dialog, shell, ipcMain, Menu } = electron;

  // 1. Register privileged `app://` scheme before app is ready (required for smoke test print URL too).
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_PROTOCOL_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);

  // Isolated CI/release verification hook for the actual packaged Electron executable.
  if (process.argv.includes('--smoke-test')) {
    void app.whenReady().then(() => {
      protocol.handle(APP_PROTOCOL_SCHEME, (request) => {
        if (isPrintJobUrl(request.url)) {
          const html = printJobStore.resolveByUrl(request.url);
          if (html === null) {
            return new Response('Print job not found.', { status: 404 });
          }
          return new Response(html, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Security-Policy': DESKTOP_PRINT_CONTENT_SECURITY_POLICY,
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
        return new Response('Not found', { status: 404 });
      });
      return runPackagedSmokeTest(electron);
    });
    return;
  }

  // 1. Single-instance lock prevents two processes corrupting or splitting local state.
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }

  app.setAppUserModelId(APP_USER_MODEL_ID);

  // 2. Single-instance lock verified above; privileged `app://` scheme registered before ready.

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('before-quit', () => {
    if (database) {
      database.close();
      database = null;
    }
    authService = null;
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  void app.whenReady().then(() => {
    const appRootDir = app.getAppPath();
    const distRootDir = path.join(appRootDir, 'dist');
    const appDataDir = app.getPath('appData');

    // 3. Resolve %APPDATA%\HariKripaERP\data\harikripa.db & initialize SQLite + Auth FIRST.
    const dbPaths = resolveDesktopDatabasePaths({
      appDataDir,
      platform: process.platform,
    });

    database = new HariKripaSqliteDatabase({
      dataDir: dbPaths.dataDir,
      backupDir: dbPaths.backupDir,
      dbPath: dbPaths.dbPath,
    });
    authService = new OfflineAuthService(database);

    // 4. Enforce offline CSP headers (strict `script-src 'none'` on ephemeral print job pages).
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      const headers = { ...(details.responseHeaders ?? {}) };
      const csp =
        details.url && isPrintJobUrl(details.url)
          ? DESKTOP_PRINT_CONTENT_SECURITY_POLICY
          : DESKTOP_CONTENT_SECURITY_POLICY;
      headers['Content-Security-Policy'] = [csp];
      callback({ responseHeaders: headers });
    });

    // 5. Serve ephemeral print job HTML & bundled React app / offline fonts via `app://harikripa/...`.
    protocol.handle(APP_PROTOCOL_SCHEME, (request) => {
      if (isPrintJobUrl(request.url)) {
        const html = printJobStore.resolveByUrl(request.url);
        if (html === null) {
          return new Response('Print job not found or expired.', {
            status: 404,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
        return new Response(html, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': DESKTOP_PRINT_CONTENT_SECURITY_POLICY,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      const resolved = resolveAppProtocolAsset(request.url, distRootDir);
      if (!resolved.ok) {
        return new Response(resolved.error, {
          status: resolved.status,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      const data = fs.readFileSync(resolved.filePath);
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': resolved.contentType,
          'Content-Security-Policy': DESKTOP_CONTENT_SECURITY_POLICY,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    });

    // 6. Initialize dedicated print service (renders sanitized bill HTML offscreen before printing/PDF).
    const printService = new ElectronPrintService({
      jobStore: printJobStore,
      createWindow: (options) => new electron.BrowserWindow(options),
      getParentWindow: () => mainWindow,
    });

    // 7. Register strict allowlisted IPC handlers before loading UI.
    registerDesktopIpcHandlers({
      ipcMain,
      db: database,
      auth: authService,
      dialog,
      shell,
      getWebContents: () => mainWindow?.webContents ?? null,
      printService,
      appVersion: app.getVersion() || '1.0.0',
      userDataDir: dbPaths.appDir,
      platform: process.platform,
    });

    // Hide default browser menu bar for clean native Windows ERP chrome.
    Menu.setApplicationMenu(null);

    // 7. Create secure desktop window only after SQLite, auth, protocol & IPC are ready.
    mainWindow = createMainWindow(electron, appRootDir);

    app.on('activate', () => {
      if (!mainWindow && database && authService) {
        mainWindow = createMainWindow(electron, appRootDir);
      }
    });
  });
}

// Start automatically when launched inside Electron runtime (never during Node imports/tests).
if (typeof process !== 'undefined' && process.versions && 'electron' in process.versions) {
  startElectronDesktopApp();
}
