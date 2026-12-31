import type {
  Bill,
  CashSale,
  CompanyProfile,
  CrateTransaction,
  CrateType,
  CreditSale,
  Customer,
  Fruit,
  GeneralSettings,
  Receipt,
  SaleProceeds,
  SaleProceedsOpeningBalance,
  TrashItem,
  Unit,
  Vendor,
} from '../types';
import {
  SQLITE_SCHEMA_STATEMENTS,
  WINDOWS_DESKTOP_BLUEPRINT,
  type SqliteCollectionTable,
} from './sqliteSchema';

/**
 * Runtime & Platform Abstraction Layer for HariKripa ERP.
 *
 * Today: runs cleanly in the existing Web Application (Express + Vite + Browser Storage).
 * Windows Desktop (Electron + React + SQLite): Electron preload exposes `window.hkDesktop`
 * via contextBridge without requiring changes to UI components, ledgers, or calculations.
 */

export type RuntimeHost = 'web' | 'electron-desktop';

export interface DesktopCollectionMap {
  units: Unit;
  crate_types: CrateType;
  company_profiles: CompanyProfile;
  fruits: Fruit;
  customers: Customer;
  vendors: Vendor;
  sale_proceeds: SaleProceeds;
  credit_sales: CreditSale;
  cash_sales: CashSale;
  receipts: Receipt;
  crate_transactions: CrateTransaction;
  bills: Bill;
  trash_items: TrashItem;
}

export interface DesktopDatabaseSnapshot {
  version: string;
  schemaVersion: number;
  installationId: string;
  exportedAt: string;
  units: Unit[];
  crateTypes: CrateType[];
  companyProfiles: CompanyProfile[];
  fruits: Fruit[];
  customers: Customer[];
  vendors: Vendor[];
  saleProceedsOB: SaleProceedsOpeningBalance;
  saleProceeds: SaleProceeds[];
  creditSales: CreditSale[];
  cashSales: CashSale[];
  receipts: Receipt[];
  crateTransactions: CrateTransaction[];
  bills: Bill[];
  trash: TrashItem[];
  settings: GeneralSettings;
  kv?: Record<string, string>;
}

export interface DesktopDatabaseInfo {
  dbPath: string;
  dataDir: string;
  backupDir: string;
  schemaVersion: number;
  installationId: string;
  journalMode: string;
  foreignKeys: boolean;
  integrityCheck: string;
  fileSizeBytes: number;
  tableCounts: Record<SqliteCollectionTable, number>;
}

export interface DesktopDbBridge {
  getInfo: () => Promise<DesktopDatabaseInfo>;
  hydrateAll: () => Promise<DesktopDatabaseSnapshot>;
  getCollection: <K extends SqliteCollectionTable>(
    table: K
  ) => Promise<Array<DesktopCollectionMap[K]>>;
  upsertRecord: <K extends SqliteCollectionTable>(
    table: K,
    record: DesktopCollectionMap[K]
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteRecord: <K extends SqliteCollectionTable>(
    table: K,
    id: string
  ) => Promise<{ ok: boolean; error?: string }>;
  replaceCollection: <K extends SqliteCollectionTable>(
    table: K,
    records: Array<DesktopCollectionMap[K]>
  ) => Promise<{ ok: boolean; error?: string }>;
  getSaleProceedsOpeningBalance: () => Promise<SaleProceedsOpeningBalance>;
  saveSaleProceedsOpeningBalance: (
    ob: SaleProceedsOpeningBalance
  ) => Promise<{ ok: boolean; error?: string }>;
  getSettings: () => Promise<GeneralSettings>;
  saveSettings: (settings: GeneralSettings) => Promise<{ ok: boolean; error?: string }>;
  getKv: (key: string) => Promise<string | null>;
  setKv: (key: string, value: string) => Promise<{ ok: boolean; error?: string }>;
  exportSnapshot: () => Promise<DesktopDatabaseSnapshot>;
  importSnapshot: (snapshot: Partial<DesktopDatabaseSnapshot>) => Promise<{
    ok: boolean;
    safetyBackupPath?: string;
    error?: string;
  }>;
}

export interface DesktopErpUser {
  id: string;
  name: string;
  username: string;
  role: 'admin' | 'accountant';
  active?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface DesktopAuthAuditEntry {
  id: string;
  eventType: string;
  actorUsername?: string;
  targetUsername?: string;
  details?: string;
  createdAt: string;
}

export interface DesktopUserAuthBridge {
  getSetupStatus: () => Promise<{
    initialized: boolean;
    installationId: string;
    hasRecoveryCode: boolean;
  }>;
  completeInitialSetup: (payload: {
    name: string;
    username: string;
    password: string;
    confirmPassword: string;
  }) => Promise<{
    ok: boolean;
    user?: DesktopErpUser;
    sessionToken?: string;
    recoveryCode?: string; // Shown once during setup; only its salted hash is stored.
    installationId?: string;
    error?: string;
  }>;
  login: (username: string, password: string) => Promise<{
    authenticated: boolean;
    sessionToken?: string;
    expiresAt?: number;
    user?: DesktopErpUser;
    error?: string;
  }>;
  verifySession: (sessionToken?: string | null) => Promise<{
    authenticated: boolean;
    user?: DesktopErpUser;
  }>;
  logout: (sessionToken?: string | null) => Promise<void>;
  changeOwnPassword: (payload: {
    sessionToken?: string | null;
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) => Promise<{
    ok: boolean;
    sessionsInvalidated?: boolean;
    message?: string;
    error?: string;
  }>;
  checkStaffRecovery: (username: string) => Promise<{
    found: boolean;
    role?: 'admin' | 'accountant';
    message: string;
  }>;
  resetWithRecoveryCode: (payload: {
    recoveryCode: string;
    targetUsername: string;
    newPassword: string;
    confirmPassword: string;
  }) => Promise<{
    ok: boolean;
    newRecoveryCode?: string;
    message?: string;
    error?: string;
  }>;
  getSupportRecoveryChallenge: () => Promise<{
    installationId: string;
    challengeCode: string;
    expiresAt: number;
  }>;
  resetWithSignedSupportToken: (payload: {
    signedToken: string;
    targetUsername: string;
    newPassword: string;
    confirmPassword: string;
  }) => Promise<{
    ok: boolean;
    newRecoveryCode?: string;
    message?: string;
    error?: string;
  }>;
  listUsers: (sessionToken?: string | null) => Promise<{
    ok: boolean;
    users?: DesktopErpUser[];
    auditLogs?: DesktopAuthAuditEntry[];
    error?: string;
  }>;
  createStaffUser: (payload: {
    sessionToken?: string | null;
    name: string;
    username: string;
    role: 'admin' | 'accountant';
    password: string;
    confirmPassword: string;
  }) => Promise<{
    ok: boolean;
    user?: DesktopErpUser;
    error?: string;
  }>;
  adminResetUserPassword: (payload: {
    sessionToken?: string | null;
    targetUserId: string;
    newPassword: string;
    confirmPassword: string;
  }) => Promise<{
    ok: boolean;
    targetUsername?: string;
    message?: string;
    error?: string;
  }>;
  verifyAdminPassword: (payload: {
    sessionToken?: string | null;
    password: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
  }>;
}

export interface DesktopAuthBridge {
  getStatus: () => Promise<{ configured: boolean }>;
  login: (username: string, password: string) => Promise<{
    authenticated: boolean;
    sessionToken?: string;
    user?: { id: string; name: string; username: string; role: 'developer' };
    error?: string;
  }>;
  verifySession: (sessionToken?: string | null) => Promise<{
    authenticated: boolean;
    user?: { id: string; name: string; username: string; role: 'developer' };
  }>;
  logout: (sessionToken?: string | null) => Promise<void>;
  changePassword: (payload: {
    sessionToken?: string | null;
    currentPassword: string;
    newPassword: string;
    confirmNewPassword: string;
  }) => Promise<{
    success: boolean;
    sessionsInvalidated?: boolean;
    message?: string;
    error?: string;
  }>;
}

export interface DesktopPrintOptions {
  silent?: boolean;
  pageSize?: string;
  widthMm?: number;
  heightMm?: number;
  title?: string;
  html?: string;
}

export interface DesktopPdfExportOptions {
  filename: string;
  pageSize?: string;
  widthMm?: number;
  heightMm?: number;
  title?: string;
  html?: string;
  saveWithDialog?: boolean;
}

export interface DesktopPrintBridge {
  printCurrentView?: (options?: DesktopPrintOptions) => Promise<boolean>;
  exportCurrentPdf?: (options?: DesktopPdfExportOptions) => Promise<Uint8Array | null>;
}

export interface DesktopBackupEntry {
  filename: string;
  path: string;
  sizeBytes: number;
  createdAt: string;
}

export interface DesktopBackupResult {
  ok: boolean;
  path?: string;
  sizeBytes?: number;
  integrityCheck?: string;
  error?: string;
}

export interface DesktopRestoreResult {
  ok: boolean;
  restoredFrom?: string;
  safetyBackupPath?: string;
  integrityCheck?: string;
  schemaVersion?: number;
  error?: string;
}

export interface DesktopBackupBridge {
  createSqliteBackup?: (targetPath?: string) => Promise<DesktopBackupResult>;
  restoreSqliteBackup?: (sourcePath: string) => Promise<DesktopRestoreResult>;
  chooseAndCreateBackup?: () => Promise<DesktopBackupResult>;
  chooseAndRestoreBackup?: () => Promise<DesktopRestoreResult>;
  listBackups?: () => Promise<DesktopBackupEntry[]>;
  checkForUpdates?: () => Promise<{ available: boolean; version?: string }>;
}

export interface DesktopAppBridge {
  openExternalWhatsApp?: (url: string) => Promise<{ ok: boolean; error?: string }>;
  getPaths?: () => Promise<{ userData: string; dataDir: string; backupDir: string; dbPath: string }>;
}

export interface ElectronDesktopBridge {
  platform: 'win32' | 'darwin' | 'linux';
  appVersion: string;
  db?: DesktopDbBridge;
  userAuth?: DesktopUserAuthBridge;
  auth?: DesktopAuthBridge;
  print?: DesktopPrintBridge;
  backup?: DesktopBackupBridge;
  app?: DesktopAppBridge;
}

declare global {
  interface Window {
    hkDesktop?: ElectronDesktopBridge;
  }
}

export function detectRuntimeHost(): RuntimeHost {
  if (typeof window !== 'undefined' && window.hkDesktop) {
    return 'electron-desktop';
  }
  return 'web';
}

export function getDesktopBridge(): ElectronDesktopBridge | null {
  if (typeof window !== 'undefined' && window.hkDesktop) {
    return window.hkDesktop;
  }
  return null;
}

export function getPlatformCapabilities() {
  const host = detectRuntimeHost();
  const bridge = getDesktopBridge();
  return {
    runtimeHost: host,
    platform: bridge?.platform || 'browser',
    appVersion: bridge?.appVersion || 'web-1.0',
    supportsNativeSqlite: host === 'electron-desktop' && Boolean(bridge?.db),
    supportsNativePrintToPdf: Boolean(bridge?.print?.exportCurrentPdf),
    supportsAutoUpdater: Boolean(bridge?.backup?.checkForUpdates),
    sqliteTablesCount: SQLITE_SCHEMA_STATEMENTS.filter((s) =>
      s.trimStart().toUpperCase().startsWith('CREATE TABLE')
    ).length,
    blueprintAreas: WINDOWS_DESKTOP_BLUEPRINT,
  };
}
