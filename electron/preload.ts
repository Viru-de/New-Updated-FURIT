import type {
  DesktopPdfExportOptions,
  DesktopPrintOptions,
  ElectronDesktopBridge,
} from '../src/platform/desktopBridge.ts';
import type { SqliteCollectionTable } from '../src/platform/sqliteSchema.ts';
import { IPC_CHANNELS } from './ipcChannels.ts';

/**
 * Sandboxed Electron Preload Bridge for HariKripa ERP (Stage 4).
 *
 * Security guarantees:
 * - Designed for `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
 * - Exposes ONLY the strictly typed `window.hkDesktop` API surface.
 * - Never exposes raw `ipcRenderer`, Node.js APIs, filesystem access, SQLite handles,
 *   arbitrary SQL execution, or recovery private keys.
 * - Every call routes through an explicitly allowlisted IPC channel.
 */

interface PreloadElectronModule {
  contextBridge: {
    exposeInMainWorld: (apiKey: string, api: unknown) => void;
  };
  ipcRenderer: {
    invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  };
}

function getElectronPreloadApi(): PreloadElectronModule {
  // Electron injects `require('electron')` in sandboxed preload scripts.
  // Keeping this module free of Node fs/path/crypto imports guarantees sandbox compatibility.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('electron') as PreloadElectronModule;
}

function assertNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return value;
}

export function createPreloadDesktopBridge(
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>,
  platform: 'win32' | 'darwin' | 'linux',
  appVersion: string
): ElectronDesktopBridge {
  return {
    platform,
    appVersion,

    db: {
      getInfo: () => invoke(IPC_CHANNELS.DB_GET_INFO) as Promise<never>,
      hydrateAll: () => invoke(IPC_CHANNELS.DB_HYDRATE_ALL) as Promise<never>,
      getCollection: <K extends SqliteCollectionTable>(table: K) =>
        invoke(IPC_CHANNELS.DB_GET_COLLECTION, assertNonEmptyString(table, 'Table')) as Promise<never>,
      upsertRecord: (table, record) =>
        invoke(IPC_CHANNELS.DB_UPSERT_RECORD, assertNonEmptyString(table, 'Table'), record) as Promise<never>,
      deleteRecord: (table, id) =>
        invoke(
          IPC_CHANNELS.DB_DELETE_RECORD,
          assertNonEmptyString(table, 'Table'),
          assertNonEmptyString(id, 'Record id')
        ) as Promise<never>,
      replaceCollection: (table, records) =>
        invoke(
          IPC_CHANNELS.DB_REPLACE_COLLECTION,
          assertNonEmptyString(table, 'Table'),
          records
        ) as Promise<never>,
      getSaleProceedsOpeningBalance: () => invoke(IPC_CHANNELS.DB_GET_SP_OB) as Promise<never>,
      saveSaleProceedsOpeningBalance: (ob) =>
        invoke(IPC_CHANNELS.DB_SAVE_SP_OB, ob) as Promise<never>,
      getSettings: () => invoke(IPC_CHANNELS.DB_GET_SETTINGS) as Promise<never>,
      saveSettings: (settings) => invoke(IPC_CHANNELS.DB_SAVE_SETTINGS, settings) as Promise<never>,
      getKv: (key) =>
        invoke(IPC_CHANNELS.DB_GET_KV, assertNonEmptyString(key, 'KV key')) as Promise<string | null>,
      setKv: (key, value) =>
        invoke(
          IPC_CHANNELS.DB_SET_KV,
          assertNonEmptyString(key, 'KV key'),
          String(value ?? '')
        ) as Promise<{ ok: boolean; error?: string }>,
      exportSnapshot: () => invoke(IPC_CHANNELS.DB_EXPORT_SNAPSHOT) as Promise<never>,
      importSnapshot: (snapshot) =>
        invoke(IPC_CHANNELS.DB_IMPORT_SNAPSHOT, snapshot) as Promise<never>,
    },

    userAuth: {
      getSetupStatus: () => invoke(IPC_CHANNELS.AUTH_GET_SETUP_STATUS) as Promise<never>,
      completeInitialSetup: (payload) =>
        invoke(IPC_CHANNELS.AUTH_COMPLETE_SETUP, payload) as Promise<never>,
      login: (username, password) =>
        invoke(IPC_CHANNELS.AUTH_LOGIN, String(username ?? ''), String(password ?? '')) as Promise<never>,
      verifySession: (sessionToken) =>
        invoke(IPC_CHANNELS.AUTH_VERIFY_SESSION, sessionToken ?? null) as Promise<never>,
      logout: (sessionToken) =>
        invoke(IPC_CHANNELS.AUTH_LOGOUT, sessionToken ?? null) as Promise<void>,
      changeOwnPassword: (payload) =>
        invoke(IPC_CHANNELS.AUTH_CHANGE_OWN_PASSWORD, payload) as Promise<never>,
      checkStaffRecovery: (username) =>
        invoke(IPC_CHANNELS.AUTH_CHECK_STAFF_RECOVERY, String(username ?? '')) as Promise<never>,
      resetWithRecoveryCode: (payload) =>
        invoke(IPC_CHANNELS.AUTH_RESET_WITH_RECOVERY_CODE, payload) as Promise<never>,
      getSupportRecoveryChallenge: () =>
        invoke(IPC_CHANNELS.AUTH_GET_SUPPORT_CHALLENGE) as Promise<never>,
      resetWithSignedSupportToken: (payload) =>
        invoke(IPC_CHANNELS.AUTH_RESET_WITH_SUPPORT_TOKEN, payload) as Promise<never>,
      listUsers: (sessionToken) =>
        invoke(IPC_CHANNELS.AUTH_LIST_USERS, sessionToken ?? null) as Promise<never>,
      createStaffUser: (payload) =>
        invoke(IPC_CHANNELS.AUTH_CREATE_STAFF_USER, payload) as Promise<never>,
      adminResetUserPassword: (payload) =>
        invoke(IPC_CHANNELS.AUTH_ADMIN_RESET_PASSWORD, payload) as Promise<never>,
      verifyAdminPassword: (payload) =>
        invoke(IPC_CHANNELS.AUTH_VERIFY_ADMIN_PASSWORD, payload) as Promise<never>,
    },

    backup: {
      createSqliteBackup: (targetPath) =>
        invoke(IPC_CHANNELS.BACKUP_CREATE, targetPath) as Promise<never>,
      restoreSqliteBackup: (sourcePath) =>
        invoke(
          IPC_CHANNELS.BACKUP_RESTORE,
          assertNonEmptyString(sourcePath, 'Backup source path')
        ) as Promise<never>,
      chooseAndCreateBackup: () =>
        invoke(IPC_CHANNELS.BACKUP_CHOOSE_AND_CREATE) as Promise<never>,
      chooseAndRestoreBackup: () =>
        invoke(IPC_CHANNELS.BACKUP_CHOOSE_AND_RESTORE) as Promise<never>,
      listBackups: () => invoke(IPC_CHANNELS.BACKUP_LIST) as Promise<never>,
    },

    print: {
      printCurrentView: (options?: DesktopPrintOptions) => {
        const payload: DesktopPrintOptions = {};
        if (options && typeof options === 'object') {
          if (typeof options.silent === 'boolean') payload.silent = options.silent;
          if (typeof options.pageSize === 'string') payload.pageSize = options.pageSize;
          if (typeof options.widthMm === 'number' && Number.isFinite(options.widthMm)) {
            payload.widthMm = options.widthMm;
          }
          if (typeof options.heightMm === 'number' && Number.isFinite(options.heightMm)) {
            payload.heightMm = options.heightMm;
          }
          if (typeof options.title === 'string') payload.title = options.title;
          if (typeof options.html === 'string') payload.html = options.html;
        }
        return invoke(IPC_CHANNELS.PRINT_CURRENT_VIEW, payload) as Promise<boolean>;
      },
      exportCurrentPdf: (options?: DesktopPdfExportOptions) => {
        const payload: DesktopPdfExportOptions = {
          filename:
            options && typeof options.filename === 'string' && options.filename.trim().length > 0
              ? options.filename
              : 'HariKripa_Document.pdf',
        };
        if (options && typeof options === 'object') {
          if (typeof options.pageSize === 'string') payload.pageSize = options.pageSize;
          if (typeof options.widthMm === 'number' && Number.isFinite(options.widthMm)) {
            payload.widthMm = options.widthMm;
          }
          if (typeof options.heightMm === 'number' && Number.isFinite(options.heightMm)) {
            payload.heightMm = options.heightMm;
          }
          if (typeof options.title === 'string') payload.title = options.title;
          if (typeof options.html === 'string') payload.html = options.html;
          if (typeof options.saveWithDialog === 'boolean') {
            payload.saveWithDialog = options.saveWithDialog;
          }
        }
        return invoke(IPC_CHANNELS.PRINT_EXPORT_PDF, payload) as Promise<Uint8Array | null>;
      },
    },

    app: {
      openExternalWhatsApp: (url) =>
        invoke(
          IPC_CHANNELS.APP_OPEN_WHATSAPP,
          assertNonEmptyString(url, 'WhatsApp URL')
        ) as Promise<{ ok: boolean; error?: string }>,
      getPaths: () => invoke(IPC_CHANNELS.APP_GET_PATHS) as Promise<never>,
    },
  };
}

// Auto-register bridge when executed inside an Electron renderer preload context.
if (typeof process !== 'undefined' && process.versions && 'electron' in process.versions) {
  const { contextBridge, ipcRenderer } = getElectronPreloadApi();
  const hostPlatform: 'win32' | 'darwin' | 'linux' =
    process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux';

  const bridge = createPreloadDesktopBridge(
    (channel, ...args) => ipcRenderer.invoke(channel, ...args),
    hostPlatform,
    '1.0.0'
  );

  contextBridge.exposeInMainWorld('hkDesktop', bridge);
}
