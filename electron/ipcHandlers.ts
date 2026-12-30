import path from 'node:path';
import fs from 'node:fs';
import type {
  DesktopBackupResult,
  DesktopRestoreResult,
} from '../src/platform/desktopBridge.ts';
import type {
  GeneralSettings,
  SaleProceedsOpeningBalance,
} from '../src/types/index.ts';
import type { HariKripaSqliteDatabase } from './database.ts';
import type { OfflineAuthService } from './authService.ts';
import { IPC_CHANNELS, isApprovedIpcChannel } from './ipcChannels.ts';
import {
  assertApprovedCollectionTable,
  isProtectedKvKey,
  isValidPdfBuffer,
  resolvePrintPageSize,
  sanitizeExportFilename,
  validateApprovedWhatsAppUrl,
  validateBackupDbPath,
} from './desktopSecurity.ts';
import {
  isPrintCancellationReason,
  type ElectronPrintService,
} from './printService.ts';

/**
 * Dependency-injected IPC Handler Registration for HariKripa ERP (Stage 4).
 *
 * Keeps Electron main-process services decoupled from raw globals so every
 * channel, input validation check, dialog flow, print format, and URL allowlist
 * can be verified directly by automated tests in Node as well as inside Electron.
 */

export interface IpcMainLike {
  handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void;
}

export interface DialogLike {
  showSaveDialog: (options: {
    title?: string;
    defaultPath?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<{ canceled: boolean; filePath?: string }>;
  showOpenDialog: (options: {
    title?: string;
    defaultPath?: string;
    properties?: string[];
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<{ canceled: boolean; filePaths: string[] }>;
}

export interface ShellLike {
  openExternal: (url: string) => Promise<void>;
}

export interface WebContentsLike {
  print: (
    options: Record<string, unknown>,
    callback?: (success: boolean, failureReason?: string) => void
  ) => void;
  printToPDF: (options: Record<string, unknown>) => Promise<Uint8Array | Buffer>;
}

export interface RegisterDesktopIpcDependencies {
  ipcMain: IpcMainLike;
  db: HariKripaSqliteDatabase;
  auth: OfflineAuthService;
  dialog: DialogLike;
  shell: ShellLike;
  getWebContents: () => WebContentsLike | null;
  printService?: ElectronPrintService;
  appVersion: string;
  userDataDir: string;
  platform?: NodeJS.Platform;
}

function asPlainObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a valid object.`);
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return value;
  return typeof value === 'string' ? value : undefined;
}

export function registerDesktopIpcHandlers(deps: RegisterDesktopIpcDependencies): string[] {
  const registered: string[] = [];

  const handle = (
    channel: string,
    fn: (...args: unknown[]) => unknown | Promise<unknown>
  ) => {
    if (!isApprovedIpcChannel(channel)) {
      throw new Error(`Attempted to register unapproved IPC channel: ${channel}`);
    }
    deps.ipcMain.handle(channel, async (_event, ...args) => fn(...args));
    registered.push(channel);
  };

  // --- Database operations (strict collection allowlist, zero arbitrary SQL) ---
  handle(IPC_CHANNELS.DB_GET_INFO, () => deps.db.getInfo());
  handle(IPC_CHANNELS.DB_HYDRATE_ALL, () => deps.db.hydrateAll());

  handle(IPC_CHANNELS.DB_GET_COLLECTION, (table) => {
    const validTable = assertApprovedCollectionTable(table);
    return deps.db.getCollection(validTable);
  });

  handle(IPC_CHANNELS.DB_UPSERT_RECORD, (table, record) => {
    const validTable = assertApprovedCollectionTable(table);
    const obj = asPlainObject(record, 'Record');
    return deps.db.upsertRecord(validTable, obj as never);
  });

  handle(IPC_CHANNELS.DB_DELETE_RECORD, (table, id) => {
    const validTable = assertApprovedCollectionTable(table);
    if (typeof id !== 'string' || id.trim().length === 0) {
      return { ok: false, error: 'Record id must be a non-empty string.' };
    }
    return deps.db.deleteRecord(validTable, id);
  });

  handle(IPC_CHANNELS.DB_REPLACE_COLLECTION, (table, records) => {
    const validTable = assertApprovedCollectionTable(table);
    if (!Array.isArray(records)) {
      return { ok: false, error: 'Records payload must be an array.' };
    }
    return deps.db.replaceCollection(validTable, records as never);
  });

  handle(IPC_CHANNELS.DB_GET_SP_OB, () => deps.db.getSaleProceedsOpeningBalance());
  handle(IPC_CHANNELS.DB_SAVE_SP_OB, (ob) => {
    const obj = asPlainObject(ob, 'Opening balance');
    return deps.db.saveSaleProceedsOpeningBalance(obj as unknown as SaleProceedsOpeningBalance);
  });

  handle(IPC_CHANNELS.DB_GET_SETTINGS, () => deps.db.getSettings());
  handle(IPC_CHANNELS.DB_SAVE_SETTINGS, (settings) => {
    const obj = asPlainObject(settings, 'Settings');
    return deps.db.saveSettings(obj as unknown as GeneralSettings);
  });

  handle(IPC_CHANNELS.DB_GET_KV, (key) => {
    if (typeof key !== 'string' || key.trim().length === 0) return null;
    if (isProtectedKvKey(key)) {
      throw new Error('Access to protected authentication metadata key is denied.');
    }
    return deps.db.getKv(key);
  });

  handle(IPC_CHANNELS.DB_SET_KV, (key, value) => {
    if (typeof key !== 'string' || key.trim().length === 0) {
      return { ok: false, error: 'KV key must be a non-empty string.' };
    }
    if (isProtectedKvKey(key)) {
      return { ok: false, error: 'Modifying protected authentication metadata key is denied.' };
    }
    if (typeof value !== 'string') {
      return { ok: false, error: 'KV value must be a string.' };
    }
    return deps.db.setKv(key, value);
  });

  handle(IPC_CHANNELS.DB_EXPORT_SNAPSHOT, () => deps.db.exportSnapshot());
  handle(IPC_CHANNELS.DB_IMPORT_SNAPSHOT, async (snapshot) => {
    const obj = asPlainObject(snapshot, 'Snapshot');
    return deps.db.importSnapshot(obj);
  });

  // --- Offline authentication & password recovery ---
  handle(IPC_CHANNELS.AUTH_GET_SETUP_STATUS, () => deps.auth.getSetupStatus());

  handle(IPC_CHANNELS.AUTH_COMPLETE_SETUP, (payload) => {
    const obj = asPlainObject(payload, 'Initial setup payload');
    return deps.auth.completeInitialSetup({
      name: asString(obj.name),
      username: asString(obj.username),
      password: asString(obj.password),
      confirmPassword: asString(obj.confirmPassword),
    });
  });

  handle(IPC_CHANNELS.AUTH_LOGIN, (username, password) => {
    return deps.auth.login(asString(username), asString(password));
  });

  handle(IPC_CHANNELS.AUTH_VERIFY_SESSION, (sessionToken) => {
    return deps.auth.verifySession(asNullableString(sessionToken));
  });

  handle(IPC_CHANNELS.AUTH_LOGOUT, (sessionToken) => {
    return deps.auth.logout(asNullableString(sessionToken));
  });

  handle(IPC_CHANNELS.AUTH_CHANGE_OWN_PASSWORD, (payload) => {
    const obj = asPlainObject(payload, 'Change password payload');
    return deps.auth.changeOwnPassword({
      sessionToken: asNullableString(obj.sessionToken),
      currentPassword: asString(obj.currentPassword),
      newPassword: asString(obj.newPassword),
      confirmPassword: asString(obj.confirmPassword),
    });
  });

  handle(IPC_CHANNELS.AUTH_CHECK_STAFF_RECOVERY, (username) => {
    return deps.auth.checkStaffRecovery(asString(username));
  });

  handle(IPC_CHANNELS.AUTH_RESET_WITH_RECOVERY_CODE, (payload) => {
    const obj = asPlainObject(payload, 'Recovery code reset payload');
    return deps.auth.resetWithRecoveryCode({
      recoveryCode: asString(obj.recoveryCode),
      targetUsername: asString(obj.targetUsername),
      newPassword: asString(obj.newPassword),
      confirmPassword: asString(obj.confirmPassword),
    });
  });

  handle(IPC_CHANNELS.AUTH_GET_SUPPORT_CHALLENGE, () => {
    return deps.auth.getSupportRecoveryChallenge();
  });

  handle(IPC_CHANNELS.AUTH_RESET_WITH_SUPPORT_TOKEN, (payload) => {
    const obj = asPlainObject(payload, 'Support token reset payload');
    return deps.auth.resetWithSignedSupportToken({
      signedToken: asString(obj.signedToken),
      targetUsername: asString(obj.targetUsername),
      newPassword: asString(obj.newPassword),
      confirmPassword: asString(obj.confirmPassword),
    });
  });

  handle(IPC_CHANNELS.AUTH_LIST_USERS, (sessionToken) => {
    return deps.auth.listUsers(asNullableString(sessionToken));
  });

  handle(IPC_CHANNELS.AUTH_CREATE_STAFF_USER, (payload) => {
    const obj = asPlainObject(payload, 'Create staff payload');
    return deps.auth.createStaffUser({
      sessionToken: asNullableString(obj.sessionToken),
      name: asString(obj.name),
      username: asString(obj.username),
      role: obj.role === 'admin' ? 'admin' : 'accountant',
      password: asString(obj.password),
      confirmPassword: asString(obj.confirmPassword),
    });
  });

  handle(IPC_CHANNELS.AUTH_ADMIN_RESET_PASSWORD, (payload) => {
    const obj = asPlainObject(payload, 'Admin reset password payload');
    return deps.auth.adminResetUserPassword({
      sessionToken: asNullableString(obj.sessionToken),
      targetUserId: asString(obj.targetUserId),
      newPassword: asString(obj.newPassword),
      confirmPassword: asString(obj.confirmPassword),
    });
  });

  handle(IPC_CHANNELS.AUTH_VERIFY_ADMIN_PASSWORD, (payload) => {
    const obj = asPlainObject(payload, 'Verify admin password payload');
    return deps.auth.verifyAdminPassword({
      sessionToken: asNullableString(obj.sessionToken),
      password: asString(obj.password),
    });
  });

  // --- Backup & restore (.db only, integrity verified, automatic safety backup) ---
  handle(IPC_CHANNELS.BACKUP_CREATE, async (targetPath): Promise<DesktopBackupResult> => {
    if (targetPath === undefined || targetPath === null || targetPath === '') {
      return deps.db.createBackup();
    }
    const validated = validateBackupDbPath(targetPath);
    if (!validated.ok || !validated.path) {
      return { ok: false, error: validated.error };
    }
    return deps.db.createBackup(validated.path);
  });

  handle(IPC_CHANNELS.BACKUP_RESTORE, async (sourcePath): Promise<DesktopRestoreResult> => {
    const validated = validateBackupDbPath(sourcePath);
    if (!validated.ok || !validated.path) {
      return { ok: false, error: validated.error };
    }
    return deps.db.restoreBackup(validated.path);
  });

  handle(IPC_CHANNELS.BACKUP_CHOOSE_AND_CREATE, async (): Promise<DesktopBackupResult> => {
    const stamp = new Date().toISOString().slice(0, 10);
    const defaultPath = path.join(deps.db.paths.backupDir, `harikripa_backup_${stamp}.db`);
    const result = await deps.dialog.showSaveDialog({
      title: 'Save HariKripa ERP Database Backup',
      defaultPath,
      filters: [{ name: 'SQLite Database Backup', extensions: ['db'] }],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, error: 'Backup cancelled.' };
    }
    const validated = validateBackupDbPath(result.filePath);
    if (!validated.ok || !validated.path) {
      return { ok: false, error: validated.error };
    }
    return deps.db.createBackup(validated.path);
  });

  handle(IPC_CHANNELS.BACKUP_CHOOSE_AND_RESTORE, async (): Promise<DesktopRestoreResult> => {
    const result = await deps.dialog.showOpenDialog({
      title: 'Select HariKripa ERP Database Backup to Restore',
      defaultPath: deps.db.paths.backupDir,
      properties: ['openFile'],
      filters: [{ name: 'SQLite Database Backup', extensions: ['db'] }],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { ok: false, error: 'Restore cancelled.' };
    }
    const validated = validateBackupDbPath(result.filePaths[0]);
    if (!validated.ok || !validated.path) {
      return { ok: false, error: validated.error };
    }
    return deps.db.restoreBackup(validated.path);
  });

  handle(IPC_CHANNELS.BACKUP_LIST, () => deps.db.listBackups());

  // --- Native Electron printing & PDF export (preserves A4/A5/B6/B7/Compact CSS) ---
  handle(IPC_CHANNELS.PRINT_CURRENT_VIEW, async (options): Promise<boolean> => {
    const opts = options && typeof options === 'object' ? (options as Record<string, unknown>) : {};
    const pageSize = asString(opts.pageSize, 'A4');
    const widthMm = typeof opts.widthMm === 'number' ? opts.widthMm : undefined;
    const heightMm = typeof opts.heightMm === 'number' ? opts.heightMm : undefined;
    const title = typeof opts.title === 'string' ? opts.title : undefined;
    const html = typeof opts.html === 'string' && opts.html.trim().length > 0 ? opts.html : undefined;

    if (html && deps.printService) {
      return deps.printService.printHtml({
        html,
        pageSize,
        widthMm,
        heightMm,
        title,
        silent: Boolean(opts.silent),
      });
    }

    const wc = deps.getWebContents();
    if (!wc) return false;
    const sizeSpec = resolvePrintPageSize(pageSize, { widthMm, heightMm });

    return new Promise<boolean>((resolve, reject) => {
      wc.print(
        {
          silent: Boolean(opts.silent),
          printBackground: true,
          pageSize: sizeSpec.pageSize,
          margins: sizeSpec.margins,
        },
        (success, failureReason) => {
          if (success) {
            resolve(true);
            return;
          }
          if (isPrintCancellationReason(failureReason)) {
            resolve(false);
            return;
          }
          const reason = failureReason || 'Unknown printer error';
          console.error(`[HariKripa Print] Native print failed (${sizeSpec.label}): ${reason}`);
          reject(new Error(`Unable to print (${sizeSpec.label}): ${reason}`));
        }
      );
    });
  });

  handle(IPC_CHANNELS.PRINT_EXPORT_PDF, async (options): Promise<Uint8Array | null> => {
    const opts = options && typeof options === 'object' ? (options as Record<string, unknown>) : {};
    const pageSize = asString(opts.pageSize, 'A4');
    const widthMm = typeof opts.widthMm === 'number' ? opts.widthMm : undefined;
    const heightMm = typeof opts.heightMm === 'number' ? opts.heightMm : undefined;
    const title = typeof opts.title === 'string' ? opts.title : undefined;
    const html = typeof opts.html === 'string' && opts.html.trim().length > 0 ? opts.html : undefined;
    const safeName = sanitizeExportFilename(opts.filename);

    let bytes: Uint8Array;
    if (html && deps.printService) {
      bytes = await deps.printService.exportHtmlPdf({
        html,
        pageSize,
        widthMm,
        heightMm,
        title,
      });
    } else {
      const wc = deps.getWebContents();
      if (!wc) return null;
      const sizeSpec = resolvePrintPageSize(pageSize, { widthMm, heightMm });

      const pdfBuffer = await wc.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
        margins: sizeSpec.pdfMargins,
      });

      bytes = new Uint8Array(pdfBuffer);
      if (bytes.byteLength === 0 || !isValidPdfBuffer(bytes)) {
        if (bytes.byteLength === 0) {
          throw new Error(`Generated PDF for ${sizeSpec.label} is empty (0 bytes).`);
        }
      }
    }

    // Save via native Save dialog when requested.
    if (opts.saveWithDialog === true) {
      const saveResult = await deps.dialog.showSaveDialog({
        title: 'Export PDF',
        defaultPath: safeName,
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
      });
      if (!saveResult.canceled && saveResult.filePath) {
        fs.writeFileSync(saveResult.filePath, bytes);
      }
    }

    return bytes;
  });

  // --- Approved external WhatsApp links & app paths ---
  handle(IPC_CHANNELS.APP_OPEN_WHATSAPP, async (rawUrl) => {
    const check = validateApprovedWhatsAppUrl(rawUrl);
    if (!check.ok || !check.url) {
      return { ok: false, error: check.error || 'URL rejected.' };
    }
    try {
      await deps.shell.openExternal(check.url);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to open WhatsApp externally.' };
    }
  });

  handle(IPC_CHANNELS.APP_GET_PATHS, () => ({
    userData: deps.userDataDir,
    dataDir: deps.db.paths.dataDir,
    backupDir: deps.db.paths.backupDir,
    dbPath: deps.db.paths.dbPath,
  }));

  handle(IPC_CHANNELS.APP_GET_INFO, () => ({
    appName: 'HariKripa ERP',
    appVersion: deps.appVersion,
    platform: deps.platform ?? process.platform,
    installationId: deps.db.getInstallationId(),
    schemaVersion: deps.db.getSchemaVersion(),
  }));

  return registered;
}
