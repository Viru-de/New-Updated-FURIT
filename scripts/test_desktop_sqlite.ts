import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  HariKripaSqliteDatabase,
  resolveDesktopDatabasePaths,
  verifySqliteDatabaseFile,
} from '../electron/database.ts';
import type {
  Bill,
  CashSale,
  CrateTransaction,
  CreditSale,
  Customer,
  Fruit,
  Receipt,
  SaleProceeds,
  TrashItem,
  Vendor,
} from '../src/types/index.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function runTests(): Promise<void> {
  const rootTmp = makeTempDir('harikripa-sqlite-test-');
  const results: Array<{ name: string; status: 'PASS' | 'FAIL'; detail?: string }> = [];

  async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
    try {
      await fn();
      results.push({ name, status: 'PASS' });
      console.log(`PASS  ${name}`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      results.push({ name, status: 'FAIL', detail });
      console.error(`FAIL  ${name}: ${detail}`);
      throw err;
    }
  }

  try {
    await test('1. Windows %APPDATA% path resolution', () => {
      const winPaths = resolveDesktopDatabasePaths({
        platform: 'win32',
        env: { APPDATA: 'C:\\Users\\MandiPC\\AppData\\Roaming' },
      });
      assert.equal(
        winPaths.dbPath,
        'C:\\Users\\MandiPC\\AppData\\Roaming\\HariKripaERP\\data\\harikripa.db'
      );
      assert.equal(
        winPaths.dataDir,
        'C:\\Users\\MandiPC\\AppData\\Roaming\\HariKripaERP\\data'
      );
      assert.equal(
        winPaths.backupDir,
        'C:\\Users\\MandiPC\\AppData\\Roaming\\HariKripaERP\\backups'
      );
    });

    const installADir = path.join(rootTmp, 'computer-a', 'HariKripaERP', 'data');
    const installBDir = path.join(rootTmp, 'computer-b', 'HariKripaERP', 'data');

    await test('2. DB initialization: WAL mode, foreign keys, schema v2, integrity OK', () => {
      const dbA = new HariKripaSqliteDatabase({ dataDir: installADir });
      try {
        const info = dbA.getInfo();
        assert.equal(info.journalMode.toLowerCase(), 'wal');
        assert.equal(info.foreignKeys, true);
        assert.equal(info.schemaVersion, 2);
        assert.equal(info.integrityCheck, 'ok');
        assert.ok(info.installationId.length > 10);
        assert.equal(info.dbPath, path.join(installADir, 'harikripa.db'));

        // Verify foreign keys truly enforce relational integrity.
        const raw = new Database(info.dbPath);
        raw.pragma('foreign_keys = ON');
        assert.throws(() => {
          raw
            .prepare(
              `INSERT INTO user_sessions (token_hash, user_id, username, role, password_version, created_at, expires_at)
               VALUES ('tok', 'missing-user', 'ghost', 'admin', 1, '2026-12-26T00:00:00.000Z', 9999999999999)`
            )
            .run();
        }, /FOREIGN KEY/i);
        raw.close();
      } finally {
        dbA.close();
      }
    });

    await test('3. Clean seed keeps both Company Bill Profiles and zero sample records', () => {
      const dbA = new HariKripaSqliteDatabase({ dataDir: installADir });
      try {
        const profiles = dbA.getCollection('company_profiles');
        assert.equal(profiles.length, 2);
        const names = profiles.map((p) => p.name).sort();
        assert.deepEqual(names, ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL']);
        assert.equal(dbA.getCollection('company_profiles').find((p) => p.id === 'cp1')?.isDefault, true);
        assert.equal(dbA.getCollection('units').length, 8);
        assert.equal(dbA.getCollection('crate_types').length, 4);

        for (const emptyTable of [
          'customers',
          'fruits',
          'vendors',
          'sale_proceeds',
          'credit_sales',
          'cash_sales',
          'receipts',
          'crate_transactions',
          'bills',
          'trash_items',
        ] as const) {
          assert.equal(dbA.getCollection(emptyTable).length, 0, `${emptyTable} should start empty`);
        }

        const ob = dbA.getSaleProceedsOpeningBalance();
        assert.equal(ob.amount, 0);
      } finally {
        dbA.close();
      }
    });

    await test('4. Independent installations have isolated databases and unique installation IDs', () => {
      const dbA = new HariKripaSqliteDatabase({ dataDir: installADir });
      const dbB = new HariKripaSqliteDatabase({ dataDir: installBDir });
      try {
        assert.notEqual(dbA.getInstallationId(), dbB.getInstallationId());
        const customerA: Customer = {
          id: 'cust-a1',
          name: 'Mandi Buyer A',
          mobile: '9800000001',
          openingBalance: 1500,
          openingBalanceType: 'debit',
          openingCrateBalance: 5,
          active: true,
          createdAt: '2026-12-26T00:00:00.000Z',
        };
        assert.equal(dbA.upsertRecord('customers', customerA).ok, true);
        assert.equal(dbA.getCollection('customers').length, 1);
        assert.equal(dbB.getCollection('customers').length, 0);
      } finally {
        dbA.close();
        dbB.close();
      }
    });

    await test('5. Full CRUD + persistence across reopen for all ERP tables & SQL injection safety', () => {
      const dbA = new HariKripaSqliteDatabase({ dataDir: installADir });
      const sampleFruit: Fruit = {
        id: 'fr-1',
        name: "Apple'; DROP TABLE customers; --",
        defaultUnit: 'Crate',
        unit: 'Crate',
        crateWeightKg: 20,
        defaultRate: 1200,
        active: true,
        createdAt: '2026-12-26T00:00:00.000Z',
      };
      const sampleVendor: Vendor = {
        id: 'ven-1',
        name: 'Shimla Orchards',
        contact: '9900000002',
        openingBalance: 0,
        openingBalanceType: 'credit',
        active: true,
        createdAt: '2026-12-26T00:00:00.000Z',
      };
      const sampleSp: SaleProceeds = {
        id: 'sp-1',
        proceedsNo: 'SP-001',
        sequenceNumber: 1,
        date: '2026-12-26',
        challanDate: '2026-12-26',
        items: [],
        quantity: 10,
        unit: 'Crate',
        rate: 1000,
        amount: 10000,
        expenses: [{ id: 'e1', name: 'Hamali', amount: 200 }],
        totalExpense: 200,
        netAmount: 9800,
        difference: -200,
        vendorId: 'ven-1',
        customerId: 'cust-a1',
        createdAt: '2026-12-26T00:00:00.000Z',
      };
      const sampleCredit: CreditSale = {
        id: 'cs-1',
        creditSaleNo: 'CS-001',
        sequenceNumber: 1,
        customerId: 'cust-a1',
        customerName: 'Mandi Buyer A',
        date: '2026-12-26',
        items: [],
        crateIn: 0,
        crateOut: 4,
        crateWeightKg: 20,
        expenses: [],
        productTotal: 4800,
        expenseTotal: 0,
        totalDebit: 4800,
        finalAmount: 4800,
        createdAt: '2026-12-26T00:00:00.000Z',
      };
      const sampleCash: CashSale = {
        id: 'cash-1',
        cashSaleNo: 'CASH-001',
        sequenceNumber: 1,
        customerId: 'cust-a1',
        date: '2026-12-26',
        items: [],
        crateIn: 2,
        crateOut: 0,
        crateWeightKg: 20,
        expenses: [],
        productTotal: 2400,
        expenseTotal: 0,
        totalAmount: 2400,
        finalAmount: 2400,
        paymentMode: 'Cash',
        paymentStatus: 'Paid',
        receivedAmount: 2400,
        createdAt: '2026-12-26T00:00:00.000Z',
      };
      const sampleReceipt: Receipt = {
        id: 'rc-1',
        receiptNo: 'REC-001',
        sequenceNumber: 1,
        customerId: 'cust-a1',
        customerName: 'Mandi Buyer A',
        date: '2026-12-26',
        paymentMode: 'UPI',
        amount: 3000,
        createdAt: '2026-12-26T00:00:00.000Z',
      };
      const sampleCrateTx: CrateTransaction = {
        id: 'ctx-1',
        customerId: 'cust-a1',
        customerName: 'Mandi Buyer A',
        date: '2026-12-26',
        referenceType: 'Credit Sale',
        referenceNo: 'CS-001',
        crateTypeId: 'ct1',
        crateName: '20 KG Crate',
        inQuantity: 0,
        outQuantity: 4,
        balanceQuantity: 4,
        weightKgPerCrate: 20,
        totalKg: 80,
        createdAt: '2026-12-26T00:00:00.000Z',
      };
      const sampleBill: Bill = {
        id: 'b-1',
        billNo: 'HFC-001',
        sequenceNumber: 1,
        companyProfileId: 'cp1',
        companyProfileSnapshot: dbA.getCollection('company_profiles')[0],
        customerId: 'cust-a1',
        customerName: 'Mandi Buyer A',
        date: '2026-12-26',
        items: [],
        expenses: [],
        subtotal: 4800,
        expenseTotal: 0,
        totalAmount: 4800,
        status: 'Unpaid',
        createdAt: '2026-12-26T00:00:00.000Z',
      };
      const sampleTrash: TrashItem = {
        id: 'tr-1',
        itemType: 'fruit',
        itemId: 'old-fr',
        title: 'Old Sample',
        data: { id: 'old-fr' },
        deletedAt: '2026-12-26T00:00:00.000Z',
        deletedBy: 'admin',
      };

      assert.equal(dbA.upsertRecord('fruits', sampleFruit).ok, true);
      assert.equal(dbA.upsertRecord('vendors', sampleVendor).ok, true);
      assert.equal(dbA.upsertRecord('sale_proceeds', sampleSp).ok, true);
      assert.equal(dbA.upsertRecord('credit_sales', sampleCredit).ok, true);
      assert.equal(dbA.upsertRecord('cash_sales', sampleCash).ok, true);
      assert.equal(dbA.upsertRecord('receipts', sampleReceipt).ok, true);
      assert.equal(dbA.upsertRecord('crate_transactions', sampleCrateTx).ok, true);
      assert.equal(dbA.upsertRecord('bills', sampleBill).ok, true);
      assert.equal(dbA.upsertRecord('trash_items', sampleTrash).ok, true);
      assert.equal(
        dbA.saveSaleProceedsOpeningBalance({
          id: 'sp-ob-1',
          amount: 5500,
          type: 'credit',
          date: '2026-12-01',
          particulars: 'Carry Forward',
        }).ok,
        true
      );
      assert.equal(
        dbA.saveSettings({ ...dbA.getSettings(), financialYear: '2027-2028' }).ok,
        true
      );
      assert.equal(dbA.setKv('hk_theme', 'clean-light').ok, true);

      // Invalid table name must be rejected.
      assert.equal(
        dbA.upsertRecord('users' as never, { id: 'x' } as never).ok,
        false
      );

      dbA.close();

      // Reopen and verify persistence.
      const dbReopen = new HariKripaSqliteDatabase({ dataDir: installADir });
      try {
        assert.equal(dbReopen.getCollection('customers').length, 1);
        assert.equal(dbReopen.getCollection('fruits')[0]?.name, "Apple'; DROP TABLE customers; --");
        assert.equal(dbReopen.getCollection('vendors').length, 1);
        assert.equal(dbReopen.getCollection('sale_proceeds')[0]?.netAmount, 9800);
        assert.equal(dbReopen.getCollection('credit_sales')[0]?.finalAmount, 4800);
        assert.equal(dbReopen.getCollection('cash_sales')[0]?.finalAmount, 2400);
        assert.equal(dbReopen.getCollection('receipts')[0]?.amount, 3000);
        assert.equal(dbReopen.getCollection('crate_transactions')[0]?.outQuantity, 4);
        assert.equal(dbReopen.getCollection('bills')[0]?.billNo, 'HFC-001');
        assert.equal(dbReopen.getCollection('trash_items')[0]?.itemId, 'old-fr');
        assert.equal(dbReopen.getSaleProceedsOpeningBalance().amount, 5500);
        assert.equal(dbReopen.getSettings().financialYear, '2027-2028');
        assert.equal(dbReopen.getKv('hk_theme'), 'clean-light');
        assert.equal(dbReopen.deleteRecord('trash_items', 'tr-1').ok, true);
        assert.equal(dbReopen.getCollection('trash_items').length, 0);
      } finally {
        dbReopen.close();
      }
    });

    await test('6. Atomic online backup passes PRAGMA integrity_check', async () => {
      const dbA = new HariKripaSqliteDatabase({ dataDir: installADir });
      try {
        const backupPath = path.join(rootTmp, 'manual_backup.db');
        const res = await dbA.createBackup(backupPath);
        assert.equal(res.ok, true);
        assert.equal(res.integrityCheck, 'ok');
        assert.ok((res.sizeBytes ?? 0) > 0);
        assert.equal(fs.existsSync(backupPath), true);

        const verify = verifySqliteDatabaseFile(backupPath);
        assert.equal(verify.ok, true);
        assert.equal(verify.integrityCheck, 'ok');
        assert.equal(verify.schemaVersion, 2);
      } finally {
        dbA.close();
      }
    });

    await test('7. Restore rejects corrupt file and incomplete SQLite DB without harming live DB', async () => {
      const dbA = new HariKripaSqliteDatabase({ dataDir: installADir });
      try {
        const corruptPath = path.join(rootTmp, 'corrupt.db');
        fs.writeFileSync(corruptPath, 'NOT_A_SQLITE_DATABASE_FILE');
        const corruptRes = await dbA.restoreBackup(corruptPath);
        assert.equal(corruptRes.ok, false);

        const incompletePath = path.join(rootTmp, 'incomplete.db');
        const inc = new Database(incompletePath);
        inc.exec(`CREATE TABLE only_one (id TEXT PRIMARY KEY);`);
        inc.close();
        const incRes = await dbA.restoreBackup(incompletePath);
        assert.equal(incRes.ok, false);
        assert.match(incRes.error || '', /missing required tables/i);

        // Live database must remain completely intact.
        assert.equal(dbA.getCollection('customers').length, 1);
        assert.equal(dbA.getInfo().integrityCheck, 'ok');
      } finally {
        dbA.close();
      }
    });

    await test('8. Restore creates automatic safety backup, restores prior state, and passes integrity_check', async () => {
      const dbA = new HariKripaSqliteDatabase({ dataDir: installADir });
      try {
        const backupPath = path.join(rootTmp, 'manual_backup.db');

        // Mutate live DB after backup.
        assert.equal(
          dbA.upsertRecord('customers', {
            id: 'cust-after-backup',
            name: 'Later Customer',
            mobile: '9111111111',
            openingBalance: 999,
            openingBalanceType: 'debit',
            openingCrateBalance: 0,
            active: true,
            createdAt: '2026-12-26T01:00:00.000Z',
          }).ok,
          true
        );
        assert.equal(dbA.getCollection('customers').length, 2);

        const restoreRes = await dbA.restoreBackup(backupPath);
        assert.equal(restoreRes.ok, true);
        assert.equal(restoreRes.integrityCheck, 'ok');
        assert.ok(restoreRes.safetyBackupPath && fs.existsSync(restoreRes.safetyBackupPath));

        // Verify restored live DB matches the backup (1 customer, not 2).
        assert.equal(dbA.getCollection('customers').length, 1);
        assert.equal(dbA.getInfo().integrityCheck, 'ok');
        assert.equal(dbA.getInfo().journalMode.toLowerCase(), 'wal');

        // Verify safety backup preserved the pre-restore state (2 customers).
        const safetyDb = new Database(restoreRes.safetyBackupPath!, { readonly: true });
        const safetyCount = (
          safetyDb.prepare(`SELECT COUNT(*) AS cnt FROM customers`).get() as { cnt: number }
        ).cnt;
        safetyDb.close();
        assert.equal(safetyCount, 2);

        // Verify listBackups discovers the automatic safety backup.
        assert.ok(dbA.listBackups().some((b) => b.path === restoreRes.safetyBackupPath));
      } finally {
        dbA.close();
      }
    });

    await test('9. JSON snapshot export/import round-trip creates safety backup', async () => {
      const dbA = new HariKripaSqliteDatabase({ dataDir: installADir });
      try {
        const snapshot = dbA.exportSnapshot();
        assert.equal(snapshot.companyProfiles.length, 2);
        assert.equal(snapshot.customers.length, 1);

        assert.equal(dbA.deleteRecord('customers', 'cust-a1').ok, true);
        assert.equal(dbA.getCollection('customers').length, 0);

        const imp = await dbA.importSnapshot(snapshot);
        assert.equal(imp.ok, true);
        assert.ok(imp.safetyBackupPath && fs.existsSync(imp.safetyBackupPath));
        assert.equal(dbA.getCollection('customers').length, 1);
        assert.equal(dbA.getCollection('fruits')[0]?.name, "Apple'; DROP TABLE customers; --");
      } finally {
        dbA.close();
      }
    });

    await test('10. v1 -> v2 schema migration preserves existing rows without data loss', () => {
      const legacyDir = path.join(rootTmp, 'legacy-v1', 'data');
      fs.mkdirSync(legacyDir, { recursive: true });
      const legacyPath = path.join(legacyDir, 'harikripa.db');

      const v1 = new Database(legacyPath);
      v1.exec(`
        CREATE TABLE erp_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
        INSERT INTO erp_metadata VALUES ('schema_version', '1', '2026-10-01T00:00:00.000Z');
        INSERT INTO erp_metadata VALUES ('installation_id', 'legacy-install-uuid', '2026-10-01T00:00:00.000Z');
        INSERT INTO erp_metadata VALUES ('seed_initialized', '1', '2026-10-01T00:00:00.000Z');
        CREATE TABLE units (id TEXT PRIMARY KEY, name TEXT NOT NULL, symbol TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0);
        INSERT INTO units VALUES ('u-leg', 'Tonne', 'T', 0);
        CREATE TABLE crate_types (id TEXT PRIMARY KEY, name TEXT NOT NULL, default_weight_kg REAL NOT NULL, description TEXT);
        INSERT INTO crate_types VALUES ('ct-leg', 'Custom 18kg', 18, 'Legacy');
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE, role TEXT NOT NULL, pin_hash TEXT NOT NULL, password_version INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
        CREATE TABLE company_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, short_name TEXT, short_code TEXT, hindi_name TEXT, trade_name TEXT, address TEXT NOT NULL, city TEXT NOT NULL, state TEXT NOT NULL, pincode TEXT NOT NULL, mobile TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0, payload_json TEXT NOT NULL, created_at TEXT NOT NULL);
        INSERT INTO company_profiles VALUES ('cp1', 'HARIKRIPA FRUIT COMPANY', 'HFC', 'HFC', NULL, NULL, 'Shop A/6', 'Bhilai', 'CG', '490001', '7566996333', 1, '{"id":"cp1","name":"HARIKRIPA FRUIT COMPANY","address":"Shop A/6","city":"Bhilai","state":"CG","pincode":"490001","mobile":"7566996333","isDefault":true,"createdAt":"2026-10-01T00:00:00.000Z"}', '2026-10-01T00:00:00.000Z');
      `);
      v1.close();

      const migrated = new HariKripaSqliteDatabase({ dataDir: legacyDir });
      try {
        const info = migrated.getInfo();
        assert.equal(info.schemaVersion, 2);
        assert.equal(info.installationId, 'legacy-install-uuid');
        assert.equal(info.integrityCheck, 'ok');
        assert.equal(migrated.getCollection('units')[0]?.name, 'Tonne');
        assert.equal(migrated.getCollection('crate_types')[0]?.defaultWeightKg, 18);
        assert.equal(migrated.getCollection('company_profiles')[0]?.name, 'HARIKRIPA FRUIT COMPANY');
      } finally {
        migrated.close();
      }
    });

    await test('11. Offline fonts bundled in main.tsx and zero Google Fonts in index.html', () => {
      const mainTsx = fs.readFileSync(path.resolve('src/main.tsx'), 'utf8');
      const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
      assert.match(mainTsx, /@fontsource\/plus-jakarta-sans/);
      assert.match(mainTsx, /@fontsource\/noto-sans-devanagari/);
      assert.doesNotMatch(indexHtml, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);
    });

    console.log(`\nALL ${results.length} DESKTOP SQLITE & OFFLINE ASSET TESTS PASSED.`);
  } finally {
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
