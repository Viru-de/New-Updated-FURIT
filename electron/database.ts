import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database, { type Database as BetterSqliteDatabase } from 'better-sqlite3';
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
} from '../src/types/index.ts';
import type {
  DesktopBackupEntry,
  DesktopBackupResult,
  DesktopCollectionMap,
  DesktopDatabaseInfo,
  DesktopDatabaseSnapshot,
  DesktopRestoreResult,
} from '../src/platform/desktopBridge.ts';
import {
  REQUIRED_RESTORE_TABLES,
  SQLITE_APP_DIR_NAME,
  SQLITE_BACKUP_SUBDIR,
  SQLITE_COLLECTION_TABLES,
  SQLITE_DATA_SUBDIR,
  SQLITE_DB_FILENAME,
  SQLITE_MIGRATIONS,
  SQLITE_SCHEMA_STATEMENTS,
  SQLITE_SCHEMA_VERSION,
  type SqliteCollectionTable,
} from '../src/platform/sqliteSchema.ts';

/**
 * HariKripa ERP — Local SQLite Database & Atomic Backup Engine (Stage 2).
 *
 * - Default Windows path: %APPDATA%\HariKripaERP\data\harikripa.db
 * - Stored outside the installation directory so updates/uninstalls preserve data.
 * - Independent per-machine local file (no cloud, no LAN, no automatic sync).
 * - WAL mode + foreign keys ON + busy_timeout for safe local concurrency.
 * - All queries use parameterized prepared statements and a strict table allowlist.
 * - Online atomic backups and pre-restore safety backups verified via PRAGMA integrity_check.
 */

export interface DesktopDatabasePaths {
  appDir: string;
  dataDir: string;
  backupDir: string;
  dbPath: string;
}

export interface ResolveDatabasePathsOptions {
  /** Override exact SQLite file path (useful for automated tests). */
  dbPath?: string;
  /** Override data directory containing harikripa.db. */
  dataDir?: string;
  /** Override backup directory. */
  backupDir?: string;
  /** Override platform base directory (e.g. Electron app.getPath('appData')). */
  appDataDir?: string;
  /** Override OS platform for cross-platform path resolution & unit testing. */
  platform?: NodeJS.Platform;
  /** Override environment variables for path testing. */
  env?: Record<string, string | undefined>;
}

const COLLECTION_TABLE_SET = new Set<string>(SQLITE_COLLECTION_TABLES);

const DEFAULT_UNITS: readonly Unit[] = [
  { id: 'u1', name: 'Crate', symbol: 'Crate', isDefault: true },
  { id: 'u2', name: 'Kilogram', symbol: 'Kg', isDefault: false },
  { id: 'u_piece', name: 'Piece', symbol: 'Piece', isDefault: false },
  { id: 'u_bag', name: 'Bag', symbol: 'Bag', isDefault: false },
  { id: 'u3', name: 'Peti', symbol: 'Peti', isDefault: false },
  { id: 'u4', name: 'Box', symbol: 'Box', isDefault: false },
  { id: 'u5', name: 'Nag', symbol: 'Nag', isDefault: false },
  { id: 'u6', name: 'Dozen', symbol: 'Dzn', isDefault: false },
];

const DEFAULT_CRATE_TYPES: readonly CrateType[] = [
  { id: 'ct2', name: '10 KG Crate', defaultWeightKg: 10, description: 'Telescopic carton' },
  { id: 'ct1', name: '20 KG Crate', defaultWeightKg: 20, description: 'Standard plastic fruit crate' },
  { id: 'ct_10', name: '10kg Crate', defaultWeightKg: 10, description: '10kg Crate' },
  { id: 'ct_20', name: '20kg Crate', defaultWeightKg: 20, description: '20kg Crate' },
];

/**
 * Preserved Company Bill Profiles mirrored verbatim from src/services/db.ts.
 * Seeded ONLY when initializing a brand-new empty desktop database.
 */
const DEFAULT_COMPANY_PROFILES: readonly CompanyProfile[] = [
  {
    id: 'cp1',
    name: 'HARIKRIPA FRUIT COMPANY',
    tradeName: 'HARIKRIPA FRUIT COMPANY',
    shortCode: 'HFC',
    shortName: 'HFC',
    hindiName: 'हरिकृपा फ्रूट कंपनी',
    address: 'Shop-A/6 Wholesale Fruit Market, Camp 2, Power House',
    city: 'Bhilai (C.G.)',
    state: '',
    pincode: '',
    mobile: '7566996333',
    primaryContactName: 'Vishal',
    alternate1ContactName: 'Ranjeet',
    alternate1Mobile: '9329599950',
    alternateMobile: '9329599950',
    alternate2ContactName: 'Dhirumal',
    alternate2Mobile: '9300910015',
    email: 'accounts@harikripafruits.com',
    aadhaarNo: '2345 6789 0123',
    gstin: '27AABCH1234F1Z5',
    pan: 'AABCH1234F',
    bankName: 'HDFC Bank',
    accountNumber: '50200012345678',
    ifsc: 'HDFC0000123',
    branch: 'APMC Vashi Branch',
    termsAndConditions:
      '1. Goods once sold will not be taken back.\n2. Crate return due within 15 days.\n3. Subject to local mandi jurisdiction.',
    footerText: 'Thank you for your business with HARIKRIPA FRUIT COMPANY!',
    signatureTitle: 'FOR, HARIKRIPA FRUIT COMPANY',
    softwareDevelopedBy: 'Klyia Technology',
    logo: '/assets/hfc_circle_logo.png',
    isDefault: true,
    createdAt: '2026-10-01T00:00:00.000Z',
  },
  {
    id: 'cp_jd',
    name: 'JAIRAM DHIRUMAL',
    tradeName: 'Jairam Dhirumal Fruit Commission Agent',
    shortCode: 'JD',
    shortName: 'JD',
    hindiName: 'जय राम घीशूमल',
    address: 'A-6, Vijay Complex, Camp-2',
    city: 'Bhilai',
    state: 'Durg (CG)',
    pincode: '490001',
    mobile: '1234',
    gstin: '22AAAAA0000A1Z5',
    termsAndConditions: '* E & O.E.',
    footerText: 'Fresh Mandi Fruits',
    signatureTitle: 'FOR, JAIRAM DHIRUMAL',
    softwareDevelopedBy: 'Klyia Technology',
    isDefault: false,
    createdAt: '2026-10-01T00:00:00.000Z',
  },
];

const DEFAULT_SETTINGS: GeneralSettings = {
  businessName: 'HariKripa Fruit Company',
  businessNameHindi: 'श्री हरि कृपा फ्रूट ईआरपी',
  mainAccountName: 'HariKripa Fruit Company',
  financialYear: '2026-2027',
  currencySymbol: '₹',
  defaultCrateWeightKg: 20,
  allowManualAmounts: true,
  defaultPaymentMode: 'Cash',
  enableTermsOnAllBills: false,
  globalTermsAndConditions: DEFAULT_COMPANY_PROFILES[0]?.termsAndConditions || '',
};

function assertSafePathString(rawPath: string, label: string): string {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new Error(`${label} must be a non-empty path string.`);
  }
  if (rawPath.includes('\0')) {
    throw new Error(`${label} contains invalid null characters.`);
  }
  return rawPath.trim();
}

function assertCollectionTable(table: string): asserts table is SqliteCollectionTable {
  if (!COLLECTION_TABLE_SET.has(table)) {
    throw new Error(`Unsupported SQLite collection table: ${table}`);
  }
}

function formatBackupTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function runIntegrityCheck(sqlite: BetterSqliteDatabase): string {
  const row = sqlite.pragma('integrity_check', { simple: true });
  return typeof row === 'string' ? row : String(row ?? 'unknown');
}

function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort cleanup of temp/WAL sidecar files.
  }
}

function listTableColumns(sqlite: BetterSqliteDatabase, tableName: string): Set<string> {
  const rows = sqlite.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function hasTable(sqlite: BetterSqliteDatabase, tableName: string): boolean {
  const row = sqlite
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName) as { name?: string } | undefined;
  return Boolean(row?.name);
}

/**
 * Resolves the independent local SQLite storage paths.
 * On Windows, resolves to:
 *   %APPDATA%\HariKripaERP\data\harikripa.db
 */
export function resolveDesktopDatabasePaths(
  options: ResolveDatabasePathsOptions = {}
): DesktopDatabasePaths {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const useWin32 = platform === 'win32';
  const pathImpl = useWin32 ? path.win32 : path;

  if (options.dbPath) {
    const cleanDbPath = path.resolve(assertSafePathString(options.dbPath, 'Database path'));
    const dataDir = options.dataDir
      ? path.resolve(assertSafePathString(options.dataDir, 'Data directory'))
      : path.dirname(cleanDbPath);
    const appDir = path.dirname(dataDir);
    const backupDir = options.backupDir
      ? path.resolve(assertSafePathString(options.backupDir, 'Backup directory'))
      : path.join(appDir, SQLITE_BACKUP_SUBDIR);
    return { appDir, dataDir, backupDir, dbPath: cleanDbPath };
  }

  if (options.dataDir) {
    const dataDir = path.resolve(assertSafePathString(options.dataDir, 'Data directory'));
    const appDir = path.dirname(dataDir);
    const backupDir = options.backupDir
      ? path.resolve(assertSafePathString(options.backupDir, 'Backup directory'))
      : path.join(appDir, SQLITE_BACKUP_SUBDIR);
    return {
      appDir,
      dataDir,
      backupDir,
      dbPath: path.join(dataDir, SQLITE_DB_FILENAME),
    };
  }

  let appDataBase: string;
  if (options.appDataDir) {
    appDataBase = assertSafePathString(options.appDataDir, 'AppData directory');
  } else if (useWin32) {
    appDataBase =
      env.APPDATA || pathImpl.join(env.USERPROFILE || os.homedir(), 'AppData', 'Roaming');
  } else if (platform === 'darwin') {
    appDataBase = pathImpl.join(os.homedir(), 'Library', 'Application Support');
  } else {
    appDataBase = env.XDG_DATA_HOME || pathImpl.join(os.homedir(), '.local', 'share');
  }

  const appDir = pathImpl.join(appDataBase, SQLITE_APP_DIR_NAME);
  const dataDir = pathImpl.join(appDir, SQLITE_DATA_SUBDIR);
  const backupDir = options.backupDir
    ? assertSafePathString(options.backupDir, 'Backup directory')
    : pathImpl.join(appDir, SQLITE_BACKUP_SUBDIR);
  const dbPath = pathImpl.join(dataDir, SQLITE_DB_FILENAME);

  return { appDir, dataDir, backupDir, dbPath };
}

/**
 * Verifies a candidate SQLite database file read-only without modifying it.
 */
export function verifySqliteDatabaseFile(
  candidatePath: string,
  requiredTables: readonly string[] = REQUIRED_RESTORE_TABLES
): { ok: boolean; integrityCheck: string; schemaVersion: number | null; missingTables: string[]; error?: string } {
  let absPath: string;
  try {
    absPath = path.resolve(assertSafePathString(candidatePath, 'Backup file path'));
  } catch (err) {
    return {
      ok: false,
      integrityCheck: 'invalid-path',
      schemaVersion: null,
      missingTables: [],
      error: err instanceof Error ? err.message : 'Invalid backup file path.',
    };
  }

  if (!fs.existsSync(absPath)) {
    return {
      ok: false,
      integrityCheck: 'missing',
      schemaVersion: null,
      missingTables: [],
      error: 'Backup file does not exist.',
    };
  }

  const stat = fs.statSync(absPath);
  if (!stat.isFile() || stat.size === 0) {
    return {
      ok: false,
      integrityCheck: 'empty',
      schemaVersion: null,
      missingTables: [],
      error: 'Backup file is empty or is not a regular file.',
    };
  }

  let roDb: BetterSqliteDatabase | null = null;
  try {
    roDb = new Database(absPath, { readonly: true, fileMustExist: true });
    const integrityCheck = runIntegrityCheck(roDb);
    if (integrityCheck !== 'ok') {
      return {
        ok: false,
        integrityCheck,
        schemaVersion: null,
        missingTables: [],
        error: `SQLite integrity check failed: ${integrityCheck}`,
      };
    }

    const existingTables = new Set<string>(
      (
        roDb
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
          .all() as Array<{ name: string }>
      ).map((r) => r.name)
    );

    const missingTables = requiredTables.filter((t) => !existingTables.has(t));
    if (missingTables.length > 0) {
      return {
        ok: false,
        integrityCheck,
        schemaVersion: null,
        missingTables,
        error: `Backup database is missing required tables: ${missingTables.join(', ')}`,
      };
    }

    let schemaVersion: number | null = null;
    if (existingTables.has('erp_metadata')) {
      const row = roDb
        .prepare(`SELECT value FROM erp_metadata WHERE key = 'schema_version'`)
        .get() as { value?: string } | undefined;
      if (row?.value) {
        const parsed = Number.parseInt(row.value, 10);
        if (Number.isFinite(parsed)) schemaVersion = parsed;
      }
    }

    return { ok: true, integrityCheck, schemaVersion, missingTables: [] };
  } catch (err) {
    return {
      ok: false,
      integrityCheck: 'error',
      schemaVersion: null,
      missingTables: [],
      error: err instanceof Error ? err.message : 'Unable to read SQLite backup file.',
    };
  } finally {
    if (roDb) {
      try {
        roDb.close();
      } catch {
        // ignore close errors on invalid file
      }
    }
  }
}

export class HariKripaSqliteDatabase {
  public readonly paths: DesktopDatabasePaths;
  private db: BetterSqliteDatabase | null = null;

  constructor(options: ResolveDatabasePathsOptions = {}) {
    this.paths = resolveDesktopDatabasePaths(options);
    this.openAndInitialize();
  }

  private getDb(): BetterSqliteDatabase {
    if (!this.db || !this.db.open) {
      throw new Error('HariKripa SQLite database is closed.');
    }
    return this.db;
  }

  /**
   * Controlled internal accessor for Electron main-process services (e.g. authService).
   * Must NEVER be exposed over IPC or preload to the renderer process.
   */
  public withConnection<T>(fn: (conn: BetterSqliteDatabase) => T): T {
    return fn(this.getDb());
  }

  private openConnection(filePath: string): BetterSqliteDatabase {
    const conn = new Database(filePath);
    conn.pragma('busy_timeout = 5000');
    conn.pragma('journal_mode = WAL');
    conn.pragma('foreign_keys = ON');
    conn.pragma('synchronous = NORMAL');
    return conn;
  }

  private openAndInitialize(): void {
    fs.mkdirSync(this.paths.dataDir, { recursive: true });
    fs.mkdirSync(this.paths.backupDir, { recursive: true });

    const conn = this.openConnection(this.paths.dbPath);
    this.db = conn;

    try {
      this.initializeSchemaAndMigrate(conn);
      this.seedFreshDatabaseIfEmpty(conn);
    } catch (err) {
      conn.close();
      this.db = null;
      throw err;
    }
  }

  private initializeSchemaAndMigrate(conn: BetterSqliteDatabase): void {
    const hadMetadataTable = hasTable(conn, 'erp_metadata');
    const hadCompanyProfilesTable = hasTable(conn, 'company_profiles');

    let currentVersion = 0;
    if (hadMetadataTable) {
      const row = conn
        .prepare(`SELECT value FROM erp_metadata WHERE key = 'schema_version'`)
        .get() as { value?: string } | undefined;
      const parsed = row?.value ? Number.parseInt(row.value, 10) : NaN;
      currentVersion = Number.isFinite(parsed) ? parsed : hadCompanyProfilesTable ? 1 : 0;
    } else if (hadCompanyProfilesTable) {
      currentVersion = 1;
    }

    const migrateTx = conn.transaction(() => {
      // Ensure base tables exist before running legacy column checks or versioned migrations.
      for (const stmt of SQLITE_SCHEMA_STATEMENTS) {
        const trimmed = stmt.trim().toUpperCase();
        if (trimmed.startsWith('PRAGMA') || trimmed.startsWith('CREATE INDEX')) continue;
        conn.exec(stmt);
      }

      // Idempotent column backfills for older v1 SQLite databases (never drops existing rows).
      if (hasTable(conn, 'units') && !listTableColumns(conn, 'units').has('payload_json')) {
        conn.exec(`ALTER TABLE units ADD COLUMN payload_json TEXT NOT NULL DEFAULT '{}';`);
      }
      if (hasTable(conn, 'crate_types') && !listTableColumns(conn, 'crate_types').has('payload_json')) {
        conn.exec(`ALTER TABLE crate_types ADD COLUMN payload_json TEXT NOT NULL DEFAULT '{}';`);
      }
      if (hasTable(conn, 'users') && !listTableColumns(conn, 'users').has('created_at')) {
        conn.exec(`ALTER TABLE users ADD COLUMN created_at TEXT NOT NULL DEFAULT '';`);
      }

      for (const step of SQLITE_MIGRATIONS) {
        if (step.version > currentVersion) {
          for (const stmt of step.statements) {
            conn.exec(stmt);
          }
          currentVersion = step.version;
        }
      }

      // Ensure all lookup indexes exist even if schema_version already matched.
      for (const stmt of SQLITE_SCHEMA_STATEMENTS) {
        if (stmt.trim().toUpperCase().startsWith('CREATE INDEX')) {
          conn.exec(stmt);
        }
      }

      const now = new Date().toISOString();
      const upsertMeta = conn.prepare(`
        INSERT INTO erp_metadata (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `);
      const insertMetaIfMissing = conn.prepare(`
        INSERT OR IGNORE INTO erp_metadata (key, value, updated_at)
        VALUES (?, ?, ?)
      `);

      upsertMeta.run('schema_version', String(SQLITE_SCHEMA_VERSION), now);
      insertMetaIfMissing.run('installation_id', crypto.randomUUID(), now);
      insertMetaIfMissing.run('created_at', now, now);
      insertMetaIfMissing.run('app_name', 'HariKripa ERP', now);
    });

    migrateTx();
  }

  private seedFreshDatabaseIfEmpty(conn: BetterSqliteDatabase): void {
    const seedMarker = conn
      .prepare(`SELECT value FROM erp_metadata WHERE key = 'seed_initialized'`)
      .get() as { value?: string } | undefined;

    if (seedMarker?.value === '1') {
      return;
    }

    const seedTx = conn.transaction(() => {
      const now = new Date().toISOString();

      const profileCount = (
        conn.prepare(`SELECT COUNT(*) AS cnt FROM company_profiles`).get() as { cnt: number }
      ).cnt;
      if (profileCount === 0) {
        for (const profile of DEFAULT_COMPANY_PROFILES) {
          this.upsertRecordInternal(conn, 'company_profiles', profile);
        }
      }

      const unitCount = (conn.prepare(`SELECT COUNT(*) AS cnt FROM units`).get() as { cnt: number })
        .cnt;
      if (unitCount === 0) {
        for (const unit of DEFAULT_UNITS) {
          this.upsertRecordInternal(conn, 'units', unit);
        }
      }

      const crateTypeCount = (
        conn.prepare(`SELECT COUNT(*) AS cnt FROM crate_types`).get() as { cnt: number }
      ).cnt;
      if (crateTypeCount === 0) {
        for (const crateType of DEFAULT_CRATE_TYPES) {
          this.upsertRecordInternal(conn, 'crate_types', crateType);
        }
      }

      const settingsCount = (
        conn.prepare(`SELECT COUNT(*) AS cnt FROM settings`).get() as { cnt: number }
      ).cnt;
      if (settingsCount === 0) {
        conn
          .prepare(
            `INSERT INTO settings (id, payload_json, updated_at) VALUES ('general', ?, ?)`
          )
          .run(JSON.stringify(DEFAULT_SETTINGS), now);
      }

      const obCount = (
        conn
          .prepare(`SELECT COUNT(*) AS cnt FROM sale_proceeds_opening_balance`)
          .get() as { cnt: number }
      ).cnt;
      if (obCount === 0) {
        const blankOb: SaleProceedsOpeningBalance = {
          id: 'sp-ob-1',
          amount: 0,
          type: 'credit',
          date: todayIsoDate(),
          particulars: 'Opening Balance',
        };
        conn
          .prepare(
            `INSERT INTO sale_proceeds_opening_balance (id, amount, type, date, particulars, payload_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            blankOb.id,
            blankOb.amount,
            blankOb.type,
            blankOb.date,
            blankOb.particulars,
            JSON.stringify(blankOb),
            now
          );
      }

      conn
        .prepare(
          `INSERT INTO erp_metadata (key, value, updated_at)
           VALUES ('seed_initialized', '1', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        )
        .run(now);
    });

    seedTx();
  }

  public getMetadataValue(key: string): string | null {
    const row = this.getDb()
      .prepare(`SELECT value FROM erp_metadata WHERE key = ?`)
      .get(key) as { value?: string } | undefined;
    return row?.value ?? null;
  }

  public getInstallationId(): string {
    return this.getMetadataValue('installation_id') || '';
  }

  public getSchemaVersion(): number {
    const raw = this.getMetadataValue('schema_version');
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) ? parsed : SQLITE_SCHEMA_VERSION;
  }

  public getInfo(): DesktopDatabaseInfo {
    const conn = this.getDb();
    const journalMode = String(conn.pragma('journal_mode', { simple: true }) ?? '');
    const foreignKeys = Number(conn.pragma('foreign_keys', { simple: true }) ?? 0) === 1;
    const integrityCheck = runIntegrityCheck(conn);
    const fileSizeBytes = fs.existsSync(this.paths.dbPath)
      ? fs.statSync(this.paths.dbPath).size
      : 0;

    const tableCounts = {} as Record<SqliteCollectionTable, number>;
    for (const table of SQLITE_COLLECTION_TABLES) {
      const row = conn.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
      tableCounts[table] = row.cnt;
    }

    return {
      dbPath: this.paths.dbPath,
      dataDir: this.paths.dataDir,
      backupDir: this.paths.backupDir,
      schemaVersion: this.getSchemaVersion(),
      installationId: this.getInstallationId(),
      journalMode,
      foreignKeys,
      integrityCheck,
      fileSizeBytes,
      tableCounts,
    };
  }

  private upsertRecordInternal<K extends SqliteCollectionTable>(
    conn: BetterSqliteDatabase,
    table: K,
    record: DesktopCollectionMap[K]
  ): void {
    assertCollectionTable(table);
    const now = new Date().toISOString();
    const payload = JSON.stringify(record);

    switch (table) {
      case 'units': {
        const r = record as Unit;
        conn
          .prepare(
            `INSERT INTO units (id, name, symbol, is_default, payload_json)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               symbol = excluded.symbol,
               is_default = excluded.is_default,
               payload_json = excluded.payload_json`
          )
          .run(r.id, r.name, r.symbol, r.isDefault ? 1 : 0, payload);
        return;
      }
      case 'crate_types': {
        const r = record as CrateType;
        conn
          .prepare(
            `INSERT INTO crate_types (id, name, default_weight_kg, description, payload_json)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               default_weight_kg = excluded.default_weight_kg,
               description = excluded.description,
               payload_json = excluded.payload_json`
          )
          .run(r.id, r.name, Number(r.defaultWeightKg ?? 0), r.description ?? null, payload);
        return;
      }
      case 'company_profiles': {
        const r = record as CompanyProfile;
        conn
          .prepare(
            `INSERT INTO company_profiles (
               id, name, short_name, short_code, hindi_name, trade_name,
               address, city, state, pincode, mobile, is_default, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               short_name = excluded.short_name,
               short_code = excluded.short_code,
               hindi_name = excluded.hindi_name,
               trade_name = excluded.trade_name,
               address = excluded.address,
               city = excluded.city,
               state = excluded.state,
               pincode = excluded.pincode,
               mobile = excluded.mobile,
               is_default = excluded.is_default,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.name,
            r.shortName ?? null,
            r.shortCode ?? null,
            r.hindiName ?? null,
            r.tradeName ?? null,
            r.address ?? '',
            r.city ?? '',
            r.state ?? '',
            r.pincode ?? '',
            r.mobile ?? '',
            r.isDefault ? 1 : 0,
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'fruits': {
        const r = record as Fruit;
        conn
          .prepare(
            `INSERT INTO fruits (
               id, name, category, default_unit, crate_weight_kg, default_rate, active, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               category = excluded.category,
               default_unit = excluded.default_unit,
               crate_weight_kg = excluded.crate_weight_kg,
               default_rate = excluded.default_rate,
               active = excluded.active,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.name,
            r.category ?? null,
            r.defaultUnit || r.unit || 'Crate',
            Number(r.crateWeightKg ?? 0),
            r.defaultRate === undefined || r.defaultRate === null ? null : Number(r.defaultRate),
            r.active === false ? 0 : 1,
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'customers': {
        const r = record as Customer;
        conn
          .prepare(
            `INSERT INTO customers (
               id, name, mobile, city, opening_balance, opening_balance_type,
               opening_crate_balance, active, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               mobile = excluded.mobile,
               city = excluded.city,
               opening_balance = excluded.opening_balance,
               opening_balance_type = excluded.opening_balance_type,
               opening_crate_balance = excluded.opening_crate_balance,
               active = excluded.active,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.name,
            r.mobile ?? '',
            r.city ?? null,
            Number(r.openingBalance ?? 0),
            r.openingBalanceType === 'credit' ? 'credit' : 'debit',
            Number(r.openingCrateBalance ?? 0),
            r.active === false ? 0 : 1,
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'vendors': {
        const r = record as Vendor;
        conn
          .prepare(
            `INSERT INTO vendors (
               id, name, contact, city, opening_balance, opening_balance_type, active, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               contact = excluded.contact,
               city = excluded.city,
               opening_balance = excluded.opening_balance,
               opening_balance_type = excluded.opening_balance_type,
               active = excluded.active,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.name,
            r.contact ?? '',
            r.city ?? null,
            Number(r.openingBalance ?? 0),
            r.openingBalanceType === 'debit' ? 'debit' : 'credit',
            r.active === false ? 0 : 1,
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'sale_proceeds': {
        const r = record as SaleProceeds;
        conn
          .prepare(
            `INSERT INTO sale_proceeds (
               id, proceeds_no, sequence_number, date, vendor_id, customer_id,
               amount, total_expense, net_amount, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               proceeds_no = excluded.proceeds_no,
               sequence_number = excluded.sequence_number,
               date = excluded.date,
               vendor_id = excluded.vendor_id,
               customer_id = excluded.customer_id,
               amount = excluded.amount,
               total_expense = excluded.total_expense,
               net_amount = excluded.net_amount,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.proceedsNo ?? '',
            Number(r.sequenceNumber ?? 0),
            r.date ?? '',
            r.vendorId ?? null,
            r.customerId ?? null,
            Number(r.amount ?? 0),
            Number(r.totalExpense ?? 0),
            Number(r.netAmount ?? 0),
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'credit_sales': {
        const r = record as CreditSale;
        conn
          .prepare(
            `INSERT INTO credit_sales (
               id, credit_sale_no, sequence_number, customer_id, date, final_amount, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               credit_sale_no = excluded.credit_sale_no,
               sequence_number = excluded.sequence_number,
               customer_id = excluded.customer_id,
               date = excluded.date,
               final_amount = excluded.final_amount,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.creditSaleNo ?? '',
            Number(r.sequenceNumber ?? 0),
            r.customerId ?? '',
            r.date ?? '',
            Number(r.finalAmount ?? 0),
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'cash_sales': {
        const r = record as CashSale;
        conn
          .prepare(
            `INSERT INTO cash_sales (
               id, cash_sale_no, sequence_number, customer_id, date, final_amount, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               cash_sale_no = excluded.cash_sale_no,
               sequence_number = excluded.sequence_number,
               customer_id = excluded.customer_id,
               date = excluded.date,
               final_amount = excluded.final_amount,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.cashSaleNo ?? '',
            Number(r.sequenceNumber ?? 0),
            r.customerId ?? null,
            r.date ?? '',
            Number(r.finalAmount ?? 0),
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'receipts': {
        const r = record as Receipt;
        conn
          .prepare(
            `INSERT INTO receipts (
               id, receipt_no, sequence_number, customer_id, date, payment_mode, amount, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               receipt_no = excluded.receipt_no,
               sequence_number = excluded.sequence_number,
               customer_id = excluded.customer_id,
               date = excluded.date,
               payment_mode = excluded.payment_mode,
               amount = excluded.amount,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.receiptNo ?? '',
            Number(r.sequenceNumber ?? 0),
            r.customerId ?? '',
            r.date ?? '',
            r.paymentMode ?? 'Cash',
            Number(r.amount ?? 0),
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'crate_transactions': {
        const r = record as CrateTransaction;
        conn
          .prepare(
            `INSERT INTO crate_transactions (
               id, customer_id, date, reference_type, reference_no, crate_type_id,
               in_quantity, out_quantity, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               customer_id = excluded.customer_id,
               date = excluded.date,
               reference_type = excluded.reference_type,
               reference_no = excluded.reference_no,
               crate_type_id = excluded.crate_type_id,
               in_quantity = excluded.in_quantity,
               out_quantity = excluded.out_quantity,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.customerId ?? '',
            r.date ?? '',
            r.referenceType ?? '',
            r.referenceNo ?? '',
            r.crateTypeId ?? '',
            Number(r.inQuantity ?? 0),
            Number(r.outQuantity ?? 0),
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'bills': {
        const r = record as Bill;
        conn
          .prepare(
            `INSERT INTO bills (
               id, bill_no, sequence_number, company_profile_id, customer_id, date,
               total_amount, status, payload_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               bill_no = excluded.bill_no,
               sequence_number = excluded.sequence_number,
               company_profile_id = excluded.company_profile_id,
               customer_id = excluded.customer_id,
               date = excluded.date,
               total_amount = excluded.total_amount,
               status = excluded.status,
               payload_json = excluded.payload_json`
          )
          .run(
            r.id,
            r.billNo ?? '',
            Number(r.sequenceNumber ?? 0),
            r.companyProfileId ?? '',
            r.customerId ?? '',
            r.date ?? '',
            Number(r.totalAmount ?? 0),
            r.status ?? 'Unpaid',
            payload,
            r.createdAt || now
          );
        return;
      }
      case 'trash_items': {
        const r = record as TrashItem;
        conn
          .prepare(
            `INSERT INTO trash_items (id, item_type, item_id, deleted_at, payload_json)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               item_type = excluded.item_type,
               item_id = excluded.item_id,
               deleted_at = excluded.deleted_at,
               payload_json = excluded.payload_json`
          )
          .run(r.id, r.itemType, r.itemId, r.deletedAt || now, payload);
        return;
      }
    }
  }

  public getCollection<K extends SqliteCollectionTable>(
    table: K
  ): Array<DesktopCollectionMap[K]> {
    assertCollectionTable(table);
    const conn = this.getDb();

    const rows = conn
      .prepare(`SELECT rowid, * FROM ${table} ORDER BY rowid ASC`)
      .all() as Array<Record<string, unknown>>;

    return rows.map((row) => {
      const rawPayload = typeof row.payload_json === 'string' ? row.payload_json : '{}';
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawPayload) as Record<string, unknown>;
      } catch {
        parsed = {};
      }

      // Legacy v1 rows for units/crate_types may have empty payload_json; reconstruct safely.
      if (table === 'units' && Object.keys(parsed).length === 0) {
        return {
          id: String(row.id),
          name: String(row.name),
          symbol: String(row.symbol),
          isDefault: Number(row.is_default ?? 0) === 1,
        } as DesktopCollectionMap[K];
      }
      if (table === 'crate_types' && Object.keys(parsed).length === 0) {
        return {
          id: String(row.id),
          name: String(row.name),
          defaultWeightKg: Number(row.default_weight_kg ?? 0),
          description: row.description ? String(row.description) : undefined,
        } as DesktopCollectionMap[K];
      }

      return parsed as unknown as DesktopCollectionMap[K];
    });
  }

  public upsertRecord<K extends SqliteCollectionTable>(
    table: K,
    record: DesktopCollectionMap[K]
  ): { ok: boolean; error?: string } {
    try {
      assertCollectionTable(table);
      const id = (record as { id?: unknown })?.id;
      if (typeof id !== 'string' || id.trim().length === 0) {
        return { ok: false, error: 'Record must have a non-empty string id.' };
      }
      this.upsertRecordInternal(this.getDb(), table, record);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Upsert failed.' };
    }
  }

  public deleteRecord<K extends SqliteCollectionTable>(
    table: K,
    id: string
  ): { ok: boolean; error?: string } {
    try {
      assertCollectionTable(table);
      if (typeof id !== 'string' || id.trim().length === 0) {
        return { ok: false, error: 'Record id must be a non-empty string.' };
      }
      this.getDb().prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Delete failed.' };
    }
  }

  public replaceCollection<K extends SqliteCollectionTable>(
    table: K,
    records: Array<DesktopCollectionMap[K]>
  ): { ok: boolean; error?: string } {
    try {
      assertCollectionTable(table);
      if (!Array.isArray(records)) {
        return { ok: false, error: 'Records payload must be an array.' };
      }
      const conn = this.getDb();
      const replaceTx = conn.transaction(() => {
        conn.prepare(`DELETE FROM ${table}`).run();
        for (const record of records) {
          this.upsertRecordInternal(conn, table, record);
        }
      });
      replaceTx();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Collection replace failed.' };
    }
  }

  public getSaleProceedsOpeningBalance(): SaleProceedsOpeningBalance {
    const row = this.getDb()
      .prepare(`SELECT * FROM sale_proceeds_opening_balance WHERE id = 'sp-ob-1'`)
      .get() as Record<string, unknown> | undefined;

    if (!row) {
      return {
        id: 'sp-ob-1',
        amount: 0,
        type: 'credit',
        date: todayIsoDate(),
        particulars: 'Opening Balance',
      };
    }

    try {
      return JSON.parse(String(row.payload_json)) as SaleProceedsOpeningBalance;
    } catch {
      return {
        id: 'sp-ob-1',
        amount: Number(row.amount ?? 0),
        type: row.type === 'debit' ? 'debit' : 'credit',
        date: String(row.date || todayIsoDate()),
        particulars: String(row.particulars || 'Opening Balance'),
      };
    }
  }

  public saveSaleProceedsOpeningBalance(
    ob: SaleProceedsOpeningBalance
  ): { ok: boolean; error?: string } {
    try {
      const normalized: SaleProceedsOpeningBalance = {
        id: 'sp-ob-1',
        amount: Number(ob.amount ?? 0),
        type: ob.type === 'debit' ? 'debit' : 'credit',
        date: ob.date || todayIsoDate(),
        particulars: ob.particulars || 'Opening Balance',
      };
      this.getDb()
        .prepare(
          `INSERT INTO sale_proceeds_opening_balance (id, amount, type, date, particulars, payload_json, updated_at)
           VALUES ('sp-ob-1', ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             amount = excluded.amount,
             type = excluded.type,
             date = excluded.date,
             particulars = excluded.particulars,
             payload_json = excluded.payload_json,
             updated_at = excluded.updated_at`
        )
        .run(
          normalized.amount,
          normalized.type,
          normalized.date,
          normalized.particulars,
          JSON.stringify(normalized),
          new Date().toISOString()
        );
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to save opening balance.' };
    }
  }

  public getSettings(): GeneralSettings {
    const row = this.getDb()
      .prepare(`SELECT payload_json FROM settings WHERE id = 'general'`)
      .get() as { payload_json?: string } | undefined;

    if (!row?.payload_json) {
      return { ...DEFAULT_SETTINGS };
    }

    try {
      return { ...DEFAULT_SETTINGS, ...(JSON.parse(row.payload_json) as Partial<GeneralSettings>) };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  public saveSettings(settings: GeneralSettings): { ok: boolean; error?: string } {
    try {
      this.getDb()
        .prepare(
          `INSERT INTO settings (id, payload_json, updated_at)
           VALUES ('general', ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             payload_json = excluded.payload_json,
             updated_at = excluded.updated_at`
        )
        .run(JSON.stringify(settings), new Date().toISOString());
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to save settings.' };
    }
  }

  public getKv(key: string): string | null {
    const row = this.getDb()
      .prepare(`SELECT value FROM kv_store WHERE key = ?`)
      .get(key) as { value?: string } | undefined;
    return row?.value ?? null;
  }

  public setKv(key: string, value: string): { ok: boolean; error?: string } {
    try {
      if (typeof key !== 'string' || key.trim().length === 0) {
        return { ok: false, error: 'KV key must be a non-empty string.' };
      }
      this.getDb()
        .prepare(
          `INSERT INTO kv_store (key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        )
        .run(key, String(value), new Date().toISOString());
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to save KV value.' };
    }
  }

  public hydrateAll(): DesktopDatabaseSnapshot {
    const kvRows = this.getDb()
      .prepare(`SELECT key, value FROM kv_store`)
      .all() as Array<{ key: string; value: string }>;
    const kv: Record<string, string> = {};
    for (const row of kvRows) {
      kv[row.key] = row.value;
    }

    return {
      version: '2.0',
      schemaVersion: this.getSchemaVersion(),
      installationId: this.getInstallationId(),
      exportedAt: new Date().toISOString(),
      units: this.getCollection('units'),
      crateTypes: this.getCollection('crate_types'),
      companyProfiles: this.getCollection('company_profiles'),
      fruits: this.getCollection('fruits'),
      customers: this.getCollection('customers'),
      vendors: this.getCollection('vendors'),
      saleProceedsOB: this.getSaleProceedsOpeningBalance(),
      saleProceeds: this.getCollection('sale_proceeds'),
      creditSales: this.getCollection('credit_sales'),
      cashSales: this.getCollection('cash_sales'),
      receipts: this.getCollection('receipts'),
      crateTransactions: this.getCollection('crate_transactions'),
      bills: this.getCollection('bills'),
      trash: this.getCollection('trash_items'),
      settings: this.getSettings(),
      kv,
    };
  }

  public exportSnapshot(): DesktopDatabaseSnapshot {
    return this.hydrateAll();
  }

  /**
   * Imports a JSON snapshot safely: takes an automatic SQLite safety backup first,
   * then applies changes in a single transaction so partial imports cannot occur.
   */
  public async importSnapshot(snapshot: Partial<DesktopDatabaseSnapshot>): Promise<{
    ok: boolean;
    safetyBackupPath?: string;
    error?: string;
  }> {
    if (!snapshot || typeof snapshot !== 'object') {
      return { ok: false, error: 'Snapshot payload must be an object.' };
    }

    const safetyBackup = await this.createBackup(
      path.join(
        this.paths.backupDir,
        `safety_pre_snapshot_${formatBackupTimestamp()}.db`
      )
    );
    if (!safetyBackup.ok || !safetyBackup.path) {
      return {
        ok: false,
        error: `Failed to create pre-import safety backup: ${safetyBackup.error || 'unknown error'}`,
      };
    }

    try {
      const conn = this.getDb();
      const importTx = conn.transaction(() => {
        const assign = <K extends SqliteCollectionTable>(
          table: K,
          items?: Array<DesktopCollectionMap[K]>
        ) => {
          if (!Array.isArray(items)) return;
          conn.prepare(`DELETE FROM ${table}`).run();
          for (const item of items) {
            this.upsertRecordInternal(conn, table, item);
          }
        };

        assign('units', snapshot.units);
        assign('crate_types', snapshot.crateTypes);
        if (Array.isArray(snapshot.companyProfiles) && snapshot.companyProfiles.length > 0) {
          assign('company_profiles', snapshot.companyProfiles);
        }
        assign('fruits', snapshot.fruits);
        assign('customers', snapshot.customers);
        assign('vendors', snapshot.vendors);
        assign('sale_proceeds', snapshot.saleProceeds);
        assign('credit_sales', snapshot.creditSales);
        assign('cash_sales', snapshot.cashSales);
        assign('receipts', snapshot.receipts);
        assign('crate_transactions', snapshot.crateTransactions);
        assign('bills', snapshot.bills);
        assign('trash_items', snapshot.trash);

        if (snapshot.saleProceedsOB) {
          this.saveSaleProceedsOpeningBalance(snapshot.saleProceedsOB);
        }
        if (snapshot.settings) {
          this.saveSettings(snapshot.settings);
        }
        if (snapshot.kv && typeof snapshot.kv === 'object') {
          const upsertKv = conn.prepare(
            `INSERT INTO kv_store (key, value, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
          );
          const now = new Date().toISOString();
          for (const [k, v] of Object.entries(snapshot.kv)) {
            upsertKv.run(k, String(v), now);
          }
        }
      });

      importTx();
      return { ok: true, safetyBackupPath: safetyBackup.path };
    } catch (err) {
      return {
        ok: false,
        safetyBackupPath: safetyBackup.path,
        error: err instanceof Error ? err.message : 'Snapshot import failed.',
      };
    }
  }

  /**
   * Creates an atomic online SQLite backup via better-sqlite3's backup API,
   * verifies the backup copy with PRAGMA integrity_check, then renames into place.
   */
  public async createBackup(targetPath?: string): Promise<DesktopBackupResult> {
    let tempPath: string | null = null;
    try {
      const conn = this.getDb();
      const destPath = targetPath
        ? path.resolve(assertSafePathString(targetPath, 'Backup target path'))
        : path.join(this.paths.backupDir, `harikripa_backup_${formatBackupTimestamp()}.db`);

      const destDir = path.dirname(destPath);
      fs.mkdirSync(destDir, { recursive: true });

      tempPath = path.join(destDir, `.backup_${crypto.randomUUID()}.tmp`);

      // Online backup safely captures committed WAL pages without blocking reads.
      await conn.backup(tempPath);

      const verification = verifySqliteDatabaseFile(tempPath, REQUIRED_RESTORE_TABLES);
      if (!verification.ok) {
        safeUnlink(tempPath);
        return {
          ok: false,
          integrityCheck: verification.integrityCheck,
          error: verification.error || 'Backup integrity verification failed.',
        };
      }

      fs.renameSync(tempPath, destPath);
      tempPath = null;

      const sizeBytes = fs.statSync(destPath).size;
      return {
        ok: true,
        path: destPath,
        sizeBytes,
        integrityCheck: verification.integrityCheck,
      };
    } catch (err) {
      if (tempPath) safeUnlink(tempPath);
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Backup creation failed.',
      };
    }
  }

  /**
   * Atomically restores a SQLite backup file:
   * 1. Verifies candidate file read-only (PRAGMA integrity_check + required tables).
   * 2. Automatically creates a timestamped safety backup of the current live DB.
   * 3. Stages a verified copy in dataDir, closes live DB, clears WAL/SHM sidecars.
   * 4. Swaps into place atomically, reopens with WAL + FK ON, and re-verifies PRAGMA integrity_check.
   * 5. Rolls back automatically to the previous live file if reopen/check fails.
   */
  public async restoreBackup(sourcePath: string): Promise<DesktopRestoreResult> {
    let absSource: string;
    try {
      absSource = path.resolve(assertSafePathString(sourcePath, 'Restore source path'));
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid restore source path.',
      };
    }

    const preCheck = verifySqliteDatabaseFile(absSource, REQUIRED_RESTORE_TABLES);
    if (!preCheck.ok) {
      return {
        ok: false,
        integrityCheck: preCheck.integrityCheck,
        error: preCheck.error || 'Selected backup file failed validation.',
      };
    }

    const safetyBackupPath = path.join(
      this.paths.backupDir,
      `safety_pre_restore_${formatBackupTimestamp()}.db`
    );
    const safetyResult = await this.createBackup(safetyBackupPath);
    if (!safetyResult.ok || !safetyResult.path) {
      return {
        ok: false,
        error: `Safety backup failed before restore: ${safetyResult.error || 'unknown error'}`,
      };
    }

    const stagedPath = path.join(this.paths.dataDir, `.restore_staged_${crypto.randomUUID()}.tmp`);
    const rollbackPath = path.join(this.paths.dataDir, `.restore_rollback_${crypto.randomUUID()}.tmp`);
    const walPath = `${this.paths.dbPath}-wal`;
    const shmPath = `${this.paths.dbPath}-shm`;

    let liveMovedToRollback = false;

    try {
      fs.copyFileSync(absSource, stagedPath);
      const stagedCheck = verifySqliteDatabaseFile(stagedPath, REQUIRED_RESTORE_TABLES);
      if (!stagedCheck.ok) {
        safeUnlink(stagedPath);
        return {
          ok: false,
          safetyBackupPath: safetyResult.path,
          integrityCheck: stagedCheck.integrityCheck,
          error: stagedCheck.error || 'Staged restore file failed integrity verification.',
        };
      }

      // Close active connection cleanly before replacing DB and sidecars.
      this.close();

      if (fs.existsSync(this.paths.dbPath)) {
        fs.renameSync(this.paths.dbPath, rollbackPath);
        liveMovedToRollback = true;
      }
      safeUnlink(walPath);
      safeUnlink(shmPath);

      fs.renameSync(stagedPath, this.paths.dbPath);

      // Reopen with WAL & foreign keys ON, run idempotent migrations, and verify integrity.
      const reopened = this.openConnection(this.paths.dbPath);
      this.db = reopened;
      this.initializeSchemaAndMigrate(reopened);

      const postCheck = runIntegrityCheck(reopened);
      if (postCheck !== 'ok') {
        throw new Error(`Post-restore PRAGMA integrity_check failed: ${postCheck}`);
      }

      if (liveMovedToRollback) {
        safeUnlink(rollbackPath);
      }

      return {
        ok: true,
        restoredFrom: absSource,
        safetyBackupPath: safetyResult.path,
        integrityCheck: postCheck,
        schemaVersion: this.getSchemaVersion(),
      };
    } catch (err) {
      safeUnlink(stagedPath);
      try {
        this.close();
      } catch {
        // ignore
      }
      safeUnlink(this.paths.dbPath);
      safeUnlink(walPath);
      safeUnlink(shmPath);

      // Restore previous live DB file (or fall back to the verified safety backup).
      try {
        if (liveMovedToRollback && fs.existsSync(rollbackPath)) {
          fs.renameSync(rollbackPath, this.paths.dbPath);
        } else if (fs.existsSync(safetyResult.path)) {
          fs.copyFileSync(safetyResult.path, this.paths.dbPath);
        }
        const restoredConn = this.openConnection(this.paths.dbPath);
        this.db = restoredConn;
      } catch {
        this.db = null;
      }

      return {
        ok: false,
        safetyBackupPath: safetyResult.path,
        error: err instanceof Error ? err.message : 'Restore failed and rolled back.',
      };
    }
  }

  public listBackups(): DesktopBackupEntry[] {
    if (!fs.existsSync(this.paths.backupDir)) {
      return [];
    }

    const entries = fs
      .readdirSync(this.paths.backupDir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.db'));

    return entries
      .map((d) => {
        const fullPath = path.join(this.paths.backupDir, d.name);
        const stat = fs.statSync(fullPath);
        return {
          filename: d.name,
          path: fullPath,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public close(): void {
    if (this.db) {
      try {
        if (this.db.open) {
          this.db.close();
        }
      } finally {
        this.db = null;
      }
    }
  }
}
