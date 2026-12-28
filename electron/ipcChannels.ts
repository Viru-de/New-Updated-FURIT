/**
 * Strict, centralized IPC channel allowlist shared by electron/main.ts,
 * electron/ipcHandlers.ts, and electron/preload.ts.
 *
 * Pure module with ZERO Node.js or Electron imports so it bundles cleanly
 * inside sandboxed preload scripts (`sandbox: true`).
 */

export const IPC_CHANNELS = {
  // Database operations (collection-allowlisted; zero arbitrary SQL)
  DB_GET_INFO: 'hk:db:getInfo',
  DB_HYDRATE_ALL: 'hk:db:hydrateAll',
  DB_GET_COLLECTION: 'hk:db:getCollection',
  DB_UPSERT_RECORD: 'hk:db:upsertRecord',
  DB_DELETE_RECORD: 'hk:db:deleteRecord',
  DB_REPLACE_COLLECTION: 'hk:db:replaceCollection',
  DB_GET_SP_OB: 'hk:db:getSaleProceedsOpeningBalance',
  DB_SAVE_SP_OB: 'hk:db:saveSaleProceedsOpeningBalance',
  DB_GET_SETTINGS: 'hk:db:getSettings',
  DB_SAVE_SETTINGS: 'hk:db:saveSettings',
  DB_GET_KV: 'hk:db:getKv',
  DB_SET_KV: 'hk:db:setKv',
  DB_EXPORT_SNAPSHOT: 'hk:db:exportSnapshot',
  DB_IMPORT_SNAPSHOT: 'hk:db:importSnapshot',

  // Offline authentication & password recovery
  AUTH_GET_SETUP_STATUS: 'hk:auth:getSetupStatus',
  AUTH_COMPLETE_SETUP: 'hk:auth:completeInitialSetup',
  AUTH_LOGIN: 'hk:auth:login',
  AUTH_VERIFY_SESSION: 'hk:auth:verifySession',
  AUTH_LOGOUT: 'hk:auth:logout',
  AUTH_CHANGE_OWN_PASSWORD: 'hk:auth:changeOwnPassword',
  AUTH_CHECK_STAFF_RECOVERY: 'hk:auth:checkStaffRecovery',
  AUTH_RESET_WITH_RECOVERY_CODE: 'hk:auth:resetWithRecoveryCode',
  AUTH_GET_SUPPORT_CHALLENGE: 'hk:auth:getSupportRecoveryChallenge',
  AUTH_RESET_WITH_SUPPORT_TOKEN: 'hk:auth:resetWithSignedSupportToken',
  AUTH_LIST_USERS: 'hk:auth:listUsers',
  AUTH_CREATE_STAFF_USER: 'hk:auth:createStaffUser',
  AUTH_ADMIN_RESET_PASSWORD: 'hk:auth:adminResetUserPassword',
  AUTH_VERIFY_ADMIN_PASSWORD: 'hk:auth:verifyAdminPassword',

  // Backup & restore (SQLite .db only with integrity verification)
  BACKUP_CREATE: 'hk:backup:create',
  BACKUP_RESTORE: 'hk:backup:restore',
  BACKUP_CHOOSE_AND_CREATE: 'hk:backup:chooseAndCreate',
  BACKUP_CHOOSE_AND_RESTORE: 'hk:backup:chooseAndRestore',
  BACKUP_LIST: 'hk:backup:list',

  // Native Electron printing & PDF export
  PRINT_CURRENT_VIEW: 'hk:print:currentView',
  PRINT_EXPORT_PDF: 'hk:print:exportPdf',

  // Approved system & external link operations
  APP_OPEN_WHATSAPP: 'hk:app:openExternalWhatsApp',
  APP_GET_PATHS: 'hk:app:getPaths',
  APP_GET_INFO: 'hk:app:getInfo',
} as const;

export type ApprovedIpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

const APPROVED_IPC_CHANNEL_SET = new Set<string>(Object.values(IPC_CHANNELS));

export function isApprovedIpcChannel(channel: string): channel is ApprovedIpcChannel {
  return APPROVED_IPC_CHANNEL_SET.has(channel);
}
