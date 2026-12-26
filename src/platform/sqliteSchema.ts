/**
 * Windows Desktop (Electron + SQLite) Database Schema & Migration Contract.
 *
 * Preserves 100% compatibility with current web ERP entities and backup JSON schemas.
 * Used directly by electron/database.ts on Windows desktop installations, while keeping
 * the existing web application completely unaffected.
 *
 * Storage location on Windows:
 *   %APPDATA%\HariKripaERP\data\harikripa.db
 *
 * Each computer maintains its own independent local SQLite database file outside
 * the application installation directory (no cloud, no LAN, no automatic sync).
 */

export const SQLITE_SCHEMA_VERSION = 2;

export const SQLITE_APP_DIR_NAME = 'HariKripaERP';
export const SQLITE_DATA_SUBDIR = 'data';
export const SQLITE_BACKUP_SUBDIR = 'backups';
export const SQLITE_DB_FILENAME = 'harikripa.db';

/**
 * Validated allowlist of entity collection tables that mirror src/services/db.ts collections.
 */
export const SQLITE_COLLECTION_TABLES = [
  'units',
  'crate_types',
  'company_profiles',
  'fruits',
  'customers',
  'vendors',
  'sale_proceeds',
  'credit_sales',
  'cash_sales',
  'receipts',
  'crate_transactions',
  'bills',
  'trash_items',
] as const;

export type SqliteCollectionTable = (typeof SQLITE_COLLECTION_TABLES)[number];

export const SQLITE_SCHEMA_STATEMENTS: readonly string[] = [
  `PRAGMA journal_mode = WAL;`,
  `PRAGMA foreign_keys = ON;`,

  `CREATE TABLE IF NOT EXISTS erp_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS kv_store (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('admin', 'accountant', 'developer')),
    pin_hash TEXT NOT NULL,
    password_version INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'accountant', 'developer')),
    password_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );`,

  `CREATE TABLE IF NOT EXISTS installation_recovery (
    id TEXT PRIMARY KEY DEFAULT 'primary',
    installation_id TEXT NOT NULL,
    recovery_code_hash TEXT NOT NULL,
    used_nonces_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    rotated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS auth_audit_logs (
    id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    actor_user_id TEXT,
    actor_username TEXT,
    target_user_id TEXT,
    target_username TEXT,
    details TEXT,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS developer_credentials (
    id TEXT PRIMARY KEY DEFAULT 'developer',
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    password_version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS developer_sessions (
    token_hash TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    password_version INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS company_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    short_name TEXT,
    short_code TEXT,
    hindi_name TEXT,
    trade_name TEXT,
    address TEXT NOT NULL,
    city TEXT NOT NULL,
    state TEXT NOT NULL,
    pincode TEXT NOT NULL,
    mobile TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS units (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    symbol TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL DEFAULT '{}'
  );`,

  `CREATE TABLE IF NOT EXISTS crate_types (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    default_weight_kg REAL NOT NULL,
    description TEXT,
    payload_json TEXT NOT NULL DEFAULT '{}'
  );`,

  `CREATE TABLE IF NOT EXISTS fruits (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT,
    default_unit TEXT NOT NULL,
    crate_weight_kg REAL NOT NULL DEFAULT 0,
    default_rate REAL,
    active INTEGER NOT NULL DEFAULT 1,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mobile TEXT NOT NULL,
    city TEXT,
    opening_balance REAL NOT NULL DEFAULT 0,
    opening_balance_type TEXT NOT NULL DEFAULT 'debit',
    opening_crate_balance REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS vendors (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    contact TEXT NOT NULL,
    city TEXT,
    opening_balance REAL NOT NULL DEFAULT 0,
    opening_balance_type TEXT NOT NULL DEFAULT 'credit',
    active INTEGER NOT NULL DEFAULT 1,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS sale_proceeds_opening_balance (
    id TEXT PRIMARY KEY DEFAULT 'sp-ob-1',
    amount REAL NOT NULL DEFAULT 0,
    type TEXT NOT NULL DEFAULT 'credit' CHECK (type IN ('credit', 'debit')),
    date TEXT NOT NULL,
    particulars TEXT NOT NULL DEFAULT 'Opening Balance',
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS sale_proceeds (
    id TEXT PRIMARY KEY,
    proceeds_no TEXT NOT NULL,
    sequence_number INTEGER NOT NULL,
    date TEXT NOT NULL,
    vendor_id TEXT,
    customer_id TEXT,
    amount REAL NOT NULL,
    total_expense REAL NOT NULL DEFAULT 0,
    net_amount REAL NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS credit_sales (
    id TEXT PRIMARY KEY,
    credit_sale_no TEXT NOT NULL,
    sequence_number INTEGER NOT NULL,
    customer_id TEXT NOT NULL,
    date TEXT NOT NULL,
    final_amount REAL NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS cash_sales (
    id TEXT PRIMARY KEY,
    cash_sale_no TEXT NOT NULL,
    sequence_number INTEGER NOT NULL,
    customer_id TEXT,
    date TEXT NOT NULL,
    final_amount REAL NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY,
    receipt_no TEXT NOT NULL,
    sequence_number INTEGER NOT NULL,
    customer_id TEXT NOT NULL,
    date TEXT NOT NULL,
    payment_mode TEXT NOT NULL,
    amount REAL NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS crate_transactions (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    date TEXT NOT NULL,
    reference_type TEXT NOT NULL,
    reference_no TEXT NOT NULL,
    crate_type_id TEXT NOT NULL,
    in_quantity REAL NOT NULL DEFAULT 0,
    out_quantity REAL NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS bills (
    id TEXT PRIMARY KEY,
    bill_no TEXT NOT NULL,
    sequence_number INTEGER NOT NULL,
    company_profile_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    date TEXT NOT NULL,
    total_amount REAL NOT NULL,
    status TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS settings (
    id TEXT PRIMARY KEY DEFAULT 'general',
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS trash_items (
    id TEXT PRIMARY KEY,
    item_type TEXT NOT NULL,
    item_id TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  // Query & reporting indexes
  `CREATE INDEX IF NOT EXISTS idx_sale_proceeds_date ON sale_proceeds(date);`,
  `CREATE INDEX IF NOT EXISTS idx_sale_proceeds_customer ON sale_proceeds(customer_id);`,
  `CREATE INDEX IF NOT EXISTS idx_credit_sales_date ON credit_sales(date);`,
  `CREATE INDEX IF NOT EXISTS idx_credit_sales_customer ON credit_sales(customer_id);`,
  `CREATE INDEX IF NOT EXISTS idx_cash_sales_date ON cash_sales(date);`,
  `CREATE INDEX IF NOT EXISTS idx_cash_sales_customer ON cash_sales(customer_id);`,
  `CREATE INDEX IF NOT EXISTS idx_receipts_date ON receipts(date);`,
  `CREATE INDEX IF NOT EXISTS idx_receipts_customer ON receipts(customer_id);`,
  `CREATE INDEX IF NOT EXISTS idx_crate_tx_customer_date ON crate_transactions(customer_id, date);`,
  `CREATE INDEX IF NOT EXISTS idx_bills_date ON bills(date);`,
  `CREATE INDEX IF NOT EXISTS idx_bills_customer ON bills(customer_id);`,
  `CREATE INDEX IF NOT EXISTS idx_trash_deleted_at ON trash_items(deleted_at);`,
  `CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);`,
  `CREATE INDEX IF NOT EXISTS idx_auth_audit_created ON auth_audit_logs(created_at);`,
];

export interface SqliteMigrationStep {
  version: number;
  description: string;
  statements: readonly string[];
}

/**
 * Forward-only, idempotent schema migrations run inside a transaction when upgrading
 * an older SQLite database (e.g. v1 -> v2). Never drops existing business data.
 */
export const SQLITE_MIGRATIONS: readonly SqliteMigrationStep[] = [
  {
    version: 2,
    description:
      'Add user_sessions, installation_recovery, auth_audit_logs, sale_proceeds_opening_balance, kv_store, payload_json columns on units/crate_types, and lookup indexes.',
    statements: [
      `CREATE TABLE IF NOT EXISTS kv_store (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS user_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        username TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'accountant', 'developer')),
        password_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );`,
      `CREATE TABLE IF NOT EXISTS installation_recovery (
        id TEXT PRIMARY KEY DEFAULT 'primary',
        installation_id TEXT NOT NULL,
        recovery_code_hash TEXT NOT NULL,
        used_nonces_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        rotated_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS auth_audit_logs (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        actor_user_id TEXT,
        actor_username TEXT,
        target_user_id TEXT,
        target_username TEXT,
        details TEXT,
        created_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS sale_proceeds_opening_balance (
        id TEXT PRIMARY KEY DEFAULT 'sp-ob-1',
        amount REAL NOT NULL DEFAULT 0,
        type TEXT NOT NULL DEFAULT 'credit' CHECK (type IN ('credit', 'debit')),
        date TEXT NOT NULL,
        particulars TEXT NOT NULL DEFAULT 'Opening Balance',
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_sale_proceeds_date ON sale_proceeds(date);`,
      `CREATE INDEX IF NOT EXISTS idx_sale_proceeds_customer ON sale_proceeds(customer_id);`,
      `CREATE INDEX IF NOT EXISTS idx_credit_sales_date ON credit_sales(date);`,
      `CREATE INDEX IF NOT EXISTS idx_credit_sales_customer ON credit_sales(customer_id);`,
      `CREATE INDEX IF NOT EXISTS idx_cash_sales_date ON cash_sales(date);`,
      `CREATE INDEX IF NOT EXISTS idx_cash_sales_customer ON cash_sales(customer_id);`,
      `CREATE INDEX IF NOT EXISTS idx_receipts_date ON receipts(date);`,
      `CREATE INDEX IF NOT EXISTS idx_receipts_customer ON receipts(customer_id);`,
      `CREATE INDEX IF NOT EXISTS idx_crate_tx_customer_date ON crate_transactions(customer_id, date);`,
      `CREATE INDEX IF NOT EXISTS idx_bills_date ON bills(date);`,
      `CREATE INDEX IF NOT EXISTS idx_bills_customer ON bills(customer_id);`,
      `CREATE INDEX IF NOT EXISTS idx_trash_deleted_at ON trash_items(deleted_at);`,
      `CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);`,
      `CREATE INDEX IF NOT EXISTS idx_auth_audit_created ON auth_audit_logs(created_at);`,
    ],
  },
];

/**
 * Required tables verified before accepting any restored SQLite backup file.
 */
export const REQUIRED_RESTORE_TABLES: readonly string[] = [
  'erp_metadata',
  'company_profiles',
  'settings',
  'customers',
  'fruits',
  'credit_sales',
  'cash_sales',
  'sale_proceeds',
  'receipts',
  'crate_transactions',
  'bills',
];

export interface DesktopBlueprintArea {
  id: string;
  area: string;
  currentWebImplementation: string;
  futureWindowsImplementation: string;
  status: 'ready';
}

export const WINDOWS_DESKTOP_BLUEPRINT: readonly DesktopBlueprintArea[] = [
  {
    id: 'installer',
    area: 'Windows Desktop Installation',
    currentWebImplementation: 'Vite React SPA served by Express on Node 22',
    futureWindowsImplementation:
      'Electron main process + NSIS Windows installer storing app data in %APPDATA%\\HariKripaERP\\data\\harikripa.db',
    status: 'ready',
  },
  {
    id: 'offline',
    area: 'Offline Operation',
    currentWebImplementation: 'Bundled Plus Jakarta Sans & Noto Sans Devanagari fonts with client-side accounting',
    futureWindowsImplementation: 'Bundled renderer assets via custom app:// protocol with zero internet required',
    status: 'ready',
  },
  {
    id: 'database',
    area: 'Secure Local SQLite Storage',
    currentWebImplementation: 'IndexedDB + localStorage via synchronous storage boundary',
    futureWindowsImplementation:
      'SQLite (WAL mode, foreign keys ON) using parameterized prepared statements in electron/database.ts',
    status: 'ready',
  },
  {
    id: 'backup',
    area: 'Database Backup & Restore',
    currentWebImplementation: 'Full JSON snapshot export/restore & Excel ZIP export',
    futureWindowsImplementation:
      'Atomic SQLite online backup, pre-restore safety snapshot, and PRAGMA integrity_check verification',
    status: 'ready',
  },
  {
    id: 'printing',
    area: 'Printing & PDF Generation',
    currentWebImplementation: 'Print stylesheets (A4/A5/B6/B7/Compact) + jsPDF/html2canvas-pro via desktopBridge',
    futureWindowsImplementation: 'Electron webContents.print() silent/dialog + native webContents.printToPDF()',
    status: 'ready',
  },
  {
    id: 'auth',
    area: 'Secure Local Authentication',
    currentWebImplementation: 'Express /api/auth/* & /api/dev-auth/* with bcrypt hashing & server sessions',
    futureWindowsImplementation:
      'Electron IPC auth handler with bcrypt hashing, per-installation hashed recovery code, and offline signed reset',
    status: 'ready',
  },
  {
    id: 'updates',
    area: 'App Updates & Data Protection',
    currentWebImplementation: 'Independent installation storage with no cloud sync or .env requirement',
    futureWindowsImplementation:
      'NSIS installer with deleteAppDataOnUninstall: false preserving %APPDATA%\\HariKripaERP across updates',
    status: 'ready',
  },
];
