import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HariKripaSqliteDatabase } from '../electron/database.ts';
import { OfflineAuthService } from '../electron/authService.ts';
import { signSupportRecoveryToken } from '../electron/recoveryVerifier.ts';
import { registerDesktopIpcHandlers } from '../electron/ipcHandlers.ts';
import { createPreloadDesktopBridge } from '../electron/preload.ts';
import type { ElectronDesktopBridge } from '../src/platform/desktopBridge.ts';
import type {
  Bill,
  CashSale,
  CrateTransaction,
  CreditSale,
  Customer,
  Fruit,
  Receipt,
  SaleProceeds,
  Vendor,
} from '../src/types/index.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMemoryStorage() {
  const store = new Map<string, string>();
  let accessCount = 0;
  return {
    get accessCount() {
      return accessCount;
    },
    resetCount() {
      accessCount = 0;
    },
    api: {
      getItem: (key: string) => {
        accessCount++;
        return store.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        accessCount++;
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        accessCount++;
        store.delete(key);
      },
      clear: () => {
        accessCount++;
        store.clear();
      },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() {
        return store.size;
      },
    },
  };
}

interface DesktopHarness {
  db: HariKripaSqliteDatabase;
  auth: OfflineAuthService;
  bridge: ElectronDesktopBridge;
  openedExternalUrls: string[];
  printCalls: Array<Record<string, unknown>>;
  pdfCalls: Array<Record<string, unknown>>;
  setDialogPaths: (opts: { savePath?: string | null; openPath?: string | null }) => void;
  close: () => void;
}

function createDesktopHarness(dataDir: string, publicKeyPem: string): DesktopHarness {
  const sqlite = new HariKripaSqliteDatabase({ dataDir });
  const auth = new OfflineAuthService(sqlite, {
    bcryptRounds: 4,
    supportRecoveryPublicKeyPem: publicKeyPem,
  });

  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const openedExternalUrls: string[] = [];
  const printCalls: Array<Record<string, unknown>> = [];
  const pdfCalls: Array<Record<string, unknown>> = [];
  let savePath: string | null = null;
  let openPath: string | null = null;

  registerDesktopIpcHandlers({
    ipcMain: {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    db: sqlite,
    auth,
    dialog: {
      showSaveDialog: async () =>
        savePath ? { canceled: false, filePath: savePath } : { canceled: true },
      showOpenDialog: async () =>
        openPath ? { canceled: false, filePaths: [openPath] } : { canceled: true, filePaths: [] },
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
        return Buffer.from('%PDF-1.4\n%HariKripaStage5Test\n%%EOF', 'utf8');
      },
    }),
    appVersion: '1.0.0',
    userDataDir: path.dirname(dataDir),
    platform: 'win32',
  });

  const invoke = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (!handler) {
      throw new Error(`Unregistered IPC channel: ${channel}`);
    }
    return handler({}, ...args);
  };

  const bridge = createPreloadDesktopBridge(invoke, 'win32', '1.0.0');

  return {
    db: sqlite,
    auth,
    bridge,
    openedExternalUrls,
    printCalls,
    pdfCalls,
    setDialogPaths: (opts) => {
      if (opts.savePath !== undefined) savePath = opts.savePath;
      if (opts.openPath !== undefined) openPath = opts.openPath;
    },
    close: () => sqlite.close(),
  };
}

async function runTests(): Promise<void> {
  const rootTmp = makeTempDir('harikripa-stage5-test-');
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  const originalSessionStorage = (globalThis as { sessionStorage?: unknown }).sessionStorage;

  const localStorageSpy = createMemoryStorage();
  const sessionStorageSpy = createMemoryStorage();

  // Strictly block network calls to enforce offline desktop guarantee.
  globalThis.fetch = (() => {
    throw new Error('NETWORK_FORBIDDEN_IN_STAGE5_DESKTOP_TEST');
  }) as typeof fetch;

  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageSpy.api,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: sessionStorageSpy.api,
    configurable: true,
    writable: true,
  });

  // Ephemeral Ed25519 keypair for Klyia support recovery verification test.
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const dataDirA = path.join(rootTmp, 'ComputerA', 'HariKripaERP', 'data');
  const dataDirB = path.join(rootTmp, 'ComputerB', 'HariKripaERP', 'data');

  let harnessA = createDesktopHarness(dataDirA, publicKeyPem);

  // Set window.hkDesktop BEFORE dynamically importing frontend modules so module-load
  // detection sees Electron desktop mode immediately.
  Object.defineProperty(globalThis, 'window', {
    value: { hkDesktop: harnessA.bridge },
    configurable: true,
    writable: true,
  });

  const { db } = await import('../src/services/db.ts');
  const { userAuthClient } = await import('../src/services/userAuthClient.ts');
  const { devAuthClient } = await import('../src/services/devAuthClient.ts');

  let passed = 0;
  async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  }

  // Test fixtures
  const sampleCustomer: Customer = {
    id: 'cust-s5-1',
    name: 'Mahesh Fruit Mart',
    mobile: '9876543210',
    address: 'Camp 2 Mandi',
    city: 'Bhilai',
    accountNo1: 'A101',
    customerTypes: ['credit_sale'],
    openingBalance: 1200,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    active: true,
    createdAt: '2026-12-01T08:00:00.000Z',
  };

  const sampleFruit: Fruit = {
    id: 'fruit-s5-1',
    name: 'Apple Shimla',
    defaultUnit: 'Crate',
    crateWeightKg: 20,
    defaultRate: 1400,
    crateTypeId: 'ct1',
    active: true,
    createdAt: '2026-12-01T08:05:00.000Z',
  };

  const sampleVendor: Vendor = {
    id: 'vend-s5-1',
    name: 'Himachal Orchards',
    contact: '9811122233',
    city: 'Shimla',
    address: 'Fruit Yard 4',
    openingBalance: 0,
    openingBalanceType: 'credit',
    active: true,
    createdAt: '2026-12-01T08:10:00.000Z',
  };

  const sampleCashSale: CashSale = {
    id: 'cash-s5-1',
    cashSaleNo: 'CS-001',
    sequenceNumber: 1,
    date: '2026-12-26',
    customerId: sampleCustomer.id,
    customerName: sampleCustomer.name,
    items: [
      {
        id: 'csi-1',
        fruitId: sampleFruit.id,
        fruitName: sampleFruit.name,
        quantity: 5,
        unit: 'Crate',
        rate: 1400,
        amount: 7000,
      },
    ],
    crateIn: 0,
    crateOut: 5,
    crateWeightKg: 100,
    expenses: [],
    productTotal: 7000,
    expenseTotal: 0,
    totalAmount: 7000,
    finalAmount: 7000,
    paymentMode: 'Cash',
    paymentStatus: 'Paid',
    receivedAmount: 7000,
    createdAt: '2026-12-26T09:00:00.000Z',
  };

  const sampleCreditSale: CreditSale = {
    id: 'cred-s5-1',
    creditSaleNo: 'CR-001',
    sequenceNumber: 1,
    date: '2026-12-26',
    customerId: sampleCustomer.id,
    customerName: sampleCustomer.name,
    items: [
      {
        id: 'cri-1',
        fruitId: sampleFruit.id,
        fruitName: sampleFruit.name,
        quantity: 10,
        unit: 'Crate',
        rate: 1400,
        amount: 14000,
      },
    ],
    crateIn: 0,
    crateOut: 10,
    crateWeightKg: 200,
    expenses: [],
    productTotal: 14000,
    expenseTotal: 0,
    totalDebit: 14000,
    finalAmount: 13800,
    saleType: 'wholesale',
    isGroupSale: false,
    createdAt: '2026-12-26T09:10:00.000Z',
  };

  const sampleSaleProceeds: SaleProceeds = {
    id: 'sp-s5-1',
    proceedsNo: 'SP-001',
    sequenceNumber: 1,
    date: '2026-12-26',
    challanDate: '2026-12-26',
    vendorId: sampleVendor.id,
    vendorName: sampleVendor.name,
    customerId: sampleCustomer.id,
    customerName: sampleCustomer.name,
    items: [
      {
        id: 'spi-1',
        fruitId: sampleFruit.id,
        fruitName: sampleFruit.name,
        quantity: 20,
        unit: 'Crate',
        rate: 1200,
        amount: 24000,
      },
    ],
    quantity: 20,
    unit: 'Crate',
    rate: 1200,
    amount: 24000,
    expenses: [{ id: 'exp-1', name: 'Hamali', amount: 400 }],
    totalExpense: 400,
    netAmount: 23600,
    difference: -400,
    createdAt: '2026-12-26T09:20:00.000Z',
  };

  const sampleReceipt: Receipt = {
    id: 'rcpt-s5-1',
    receiptNo: 'REC-001',
    sequenceNumber: 1,
    date: '2026-12-26',
    customerId: sampleCustomer.id,
    customerName: sampleCustomer.name,
    amount: 5000,
    paymentMode: 'Cash',
    notes: 'Part payment',
    createdAt: '2026-12-26T09:30:00.000Z',
  };

  const sampleCrateTx: CrateTransaction = {
    id: 'crate-s5-1',
    date: '2026-12-26',
    customerId: sampleCustomer.id,
    customerName: sampleCustomer.name,
    referenceType: 'Credit Sale',
    referenceNo: 'CR-001',
    crateTypeId: 'ct1',
    crateName: '20 KG Crate',
    inQuantity: 0,
    outQuantity: 10,
    balanceQuantity: 10,
    weightKgPerCrate: 20,
    totalKg: 200,
    notes: 'Issued with CR-001',
    createdAt: '2026-12-26T09:35:00.000Z',
  };

  const makeSampleBill = (profileSnapshot: ReturnType<typeof db.getDefaultProfile>): Bill => ({
    id: 'bill-s5-1',
    billNo: 'B-001',
    sequenceNumber: 1,
    date: '2026-12-26',
    companyProfileId: profileSnapshot.id,
    companyProfileSnapshot: profileSnapshot,
    customerId: sampleCustomer.id,
    customerName: sampleCustomer.name,
    items: [
      {
        id: 'bi-1',
        fruitId: sampleFruit.id,
        fruitName: sampleFruit.name,
        quantity: 20,
        unit: 'Crate',
        rate: 1200,
        amount: 24000,
      },
    ],
    expenses: [{ id: 'exp-1', name: 'Hamali', amount: 400 }],
    subtotal: 24000,
    expenseTotal: 400,
    totalAmount: 24400,
    status: 'Unpaid',
    sourceTransactionId: sampleSaleProceeds.id,
    sourceTransactionNo: sampleSaleProceeds.proceedsNo,
    sourceType: 'saleProceeds',
    createdAt: '2026-12-26T09:40:00.000Z',
  });

  const sampleBase64Logo =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  try {
    await test('1. Startup hydration runs before render, serializes concurrent calls, and never touches localStorage', async () => {
      assert.equal(db.isDesktopMode(), true);
      assert.equal(db.isDesktopHydrated(), false);

      // Fire two concurrent hydrations; both should resolve cleanly via the single promise.
      const [h1, h2] = await Promise.all([
        db.hydrateDesktopDatabase(),
        db.hydrateDesktopDatabase(),
      ]);
      assert.equal(h1, true);
      assert.equal(h2, true);
      assert.equal(db.isDesktopHydrated(), true);

      const profiles = db.getCompanyProfiles();
      assert.equal(profiles.length, 2);
      assert.deepEqual(
        profiles.map((p) => p.name).sort(),
        ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL']
      );
      assert.equal(db.getCustomers().length, 0);
      assert.equal(db.getFruits().length, 0);
      assert.equal(localStorageSpy.accessCount, 0, 'Desktop mode must NEVER read/write localStorage');
    });

    await test('2. Create, edit, and delete across all ERP modules via db.* writes cleanly to SQLite', async () => {
      // Master records
      db.saveUnit({ id: 'u-custom', name: 'Tray', symbol: 'Tray', isDefault: false });
      db.saveCrateType({ id: 'ct-custom', name: '25 KG Crate', defaultWeightKg: 25, description: 'Heavy' });
      db.saveCustomer(sampleCustomer);
      db.saveFruit(sampleFruit);
      db.saveVendor(sampleVendor);

      // Edit customer & fruit
      db.saveCustomer({ ...sampleCustomer, city: 'Durg' });
      db.saveFruit({ ...sampleFruit, defaultRate: 1550 });

      // Transactions
      db.saveSaleProceedsOpeningBalance({
        id: 'sp-ob-1',
        amount: 25000,
        date: '2026-12-01',
        type: 'debit',
        particulars: 'Opening FY',
      });
      db.saveCashSale(sampleCashSale);
      db.saveCreditSale(sampleCreditSale);
      db.saveSaleProceeds(sampleSaleProceeds);
      db.saveReceipt(sampleReceipt);
      db.saveCrateTransaction(sampleCrateTx);
      db.saveBill(makeSampleBill(db.getDefaultProfile()));

      // Settings
      const currentSettings = db.getSettings();
      db.saveSettings({
        ...currentSettings,
        currencySymbol: '₹',
        defaultPaymentMode: 'UPI',
        enableTermsOnAllBills: true,
        globalTermsAndConditions: 'Goods once sold will not be taken back.',
      });

      // Trash lifecycle: create temp customer -> move to trash -> restore -> delete permanently
      db.saveCustomer({
        ...sampleCustomer,
        id: 'cust-temp-trash',
        name: 'Trash Test Customer',
        accountNo1: 'A999',
      });
      const trashEntry = db.moveToTrash(
        'customer',
        'cust-temp-trash',
        'Trash Test Customer',
        'A999',
        db.getCustomers().find((c) => c.id === 'cust-temp-trash')
      );
      assert.equal(db.getCustomers().some((c) => c.id === 'cust-temp-trash'), false);
      assert.equal(db.getTrash().length, 1);

      const restored = db.restoreFromTrash(trashEntry.id);
      assert.equal(restored.success, true);
      assert.equal(db.getCustomers().some((c) => c.id === 'cust-temp-trash'), true);

      const trashEntry2 = db.moveToTrash(
        'customer',
        'cust-temp-trash',
        'Trash Test Customer',
        'A999',
        db.getCustomers().find((c) => c.id === 'cust-temp-trash')
      );
      db.permanentDeleteTrash(trashEntry2.id);
      assert.equal(db.getTrash().length, 0);

      // Delete custom unit and crate type cleanly
      db.deleteUnit('u-custom');
      db.deleteCrateType('ct-custom');

      await db.flushDesktopWrites();
      assert.equal(db.getLastDesktopWriteError(), null);
      assert.equal(localStorageSpy.accessCount, 0, 'Zero localStorage access after full CRUD');

      // Confirm directly inside SQLite tables
      const info = await harnessA.bridge.db!.getInfo();
      assert.equal(info.tableCounts.customers, 1);
      assert.equal(info.tableCounts.fruits, 1);
      assert.equal(info.tableCounts.vendors, 1);
      assert.equal(info.tableCounts.cash_sales, 1);
      assert.equal(info.tableCounts.credit_sales, 1);
      assert.equal(info.tableCounts.sale_proceeds, 1);
      assert.equal(info.tableCounts.receipts, 1);
      assert.equal(info.tableCounts.crate_transactions, 1);
      assert.equal(info.tableCounts.bills, 1);
    });

    await test('3. Company Bill Profiles and inline base64 logos persist losslessly in SQLite', async () => {
      const profiles = db.getCompanyProfiles();
      const hfc = profiles.find((p) => p.name === 'HARIKRIPA FRUIT COMPANY');
      assert.ok(hfc);
      db.saveCompanyProfile({ ...hfc, logo: sampleBase64Logo });
      await db.flushDesktopWrites();

      const fromSqlite = await harnessA.bridge.db!.getCollection('company_profiles');
      const savedHfc = fromSqlite.find((p) => p.name === 'HARIKRIPA FRUIT COMPANY');
      assert.equal(savedHfc?.logo, sampleBase64Logo);
      assert.equal(fromSqlite.some((p) => p.name === 'JAIRAM DHIRUMAL'), true);
      assert.equal(localStorageSpy.accessCount, 0);
    });

    await test('4. Persistence survives full SQLite close, reopen, and fresh re-hydration', async () => {
      harnessA.close();
      harnessA = createDesktopHarness(dataDirA, publicKeyPem);
      Object.defineProperty(globalThis, 'window', {
        value: { hkDesktop: harnessA.bridge },
        configurable: true,
        writable: true,
      });

      const ok = await db.hydrateDesktopDatabase(true);
      assert.equal(ok, true);

      assert.equal(db.getCustomers().length, 1);
      assert.equal(db.getCustomers()[0].city, 'Durg');
      assert.equal(db.getFruits()[0].defaultRate, 1550);
      assert.equal(db.getVendors().length, 1);
      assert.equal(db.getCashSales()[0].finalAmount, 7000);
      assert.equal(db.getCreditSales()[0].finalAmount, 13800);
      assert.equal(db.getSaleProceeds()[0].netAmount, 23600);
      assert.equal(db.getSaleProceedsOpeningBalance().amount, 25000);
      assert.equal(db.getReceipts()[0].amount, 5000);
      assert.equal(db.getCrateTransactions()[0].outQuantity, 10);
      assert.equal(db.getBills()[0].totalAmount, 24400);
      assert.equal(db.getSettings().defaultPaymentMode, 'UPI');
      assert.equal(
        db.getCompanyProfiles().find((p) => p.name === 'HARIKRIPA FRUIT COMPANY')?.logo,
        sampleBase64Logo
      );
      assert.equal(localStorageSpy.accessCount, 0);
    });

    await test('5. Auth integration: First-Time Setup, Login, Change Password, Recovery Code, Klyia Token, devAuth fail-closed, no 1234 bypass', async () => {
      assert.equal(userAuthClient.isDesktopMode(), true);
      assert.equal(db.verifyAdminPassword('1234'), false, 'Default PIN 1234 must be disabled in desktop mode');

      // devAuthClient fails closed offline without calling fetch
      const devStatus = await devAuthClient.getStatus();
      assert.equal(devStatus.configured, false);
      const devLogin = await devAuthClient.login('dev', 'anything');
      assert.equal(devLogin.ok, false);
      const devSession = await devAuthClient.verifySession();
      assert.equal(devSession.authenticated, false);
      const devChange = await devAuthClient.changePassword({
        currentPassword: 'old',
        newPassword: 'newpassword1',
        confirmNewPassword: 'newpassword1',
      });
      assert.equal(devChange.ok, false);
      await devAuthClient.logout();

      // First-time Admin setup
      const setupStatus = await userAuthClient.getDesktopSetupStatus();
      assert.equal(setupStatus?.initialized, false);

      const setup = await userAuthClient.completeDesktopInitialSetup({
        name: 'HariKripa Owner',
        username: 'admin',
        password: 'Stage5Password#1',
        confirmPassword: 'Stage5Password#1',
      });
      assert.equal(setup.ok, true);
      assert.ok(setup.recoveryCode);

      // Fresh setup session can unlock dashboard immediately with the newly created password (rejects 1234)
      assert.equal((await userAuthClient.verifyAdminPassword('1234')).ok, false);
      assert.equal((await userAuthClient.verifyAdminPassword('Stage5Password#1')).ok, true);

      // Verify login & session (failed login clears client session token)
      const badLogin = await userAuthClient.login('admin', '1234');
      assert.equal(badLogin.ok, false);
      assert.equal((await userAuthClient.verifyAdminPassword('Stage5Password#1')).ok, false);

      const goodLogin = await userAuthClient.login('admin', 'Stage5Password#1');
      assert.equal(goodLogin.ok, true);
      assert.equal((await userAuthClient.verifySession()).authenticated, true);
      assert.equal((await userAuthClient.verifyAdminPassword('Stage5Password#1')).ok, true);

      // Change password invalidates session (including Unlock Dashboard authorization)
      const changed = await userAuthClient.changeOwnPassword({
        currentPassword: 'Stage5Password#1',
        newPassword: 'Stage5Password#2',
        confirmPassword: 'Stage5Password#2',
      });
      assert.equal(changed.ok, true);
      assert.equal((await userAuthClient.verifySession()).authenticated, false);
      assert.equal((await userAuthClient.verifyAdminPassword('Stage5Password#2')).ok, false);

      // Reset using Installation Recovery Code
      const rec = await userAuthClient.resetDesktopWithRecoveryCode({
        recoveryCode: setup.recoveryCode!,
        targetUsername: 'admin',
        newPassword: 'Stage5Password#3',
        confirmPassword: 'Stage5Password#3',
      });
      assert.equal(rec.ok, true);
      assert.ok(rec.newRecoveryCode);

      // Reset using signed Klyia Ed25519 support token
      const challenge = await userAuthClient.getDesktopSupportChallenge();
      assert.ok(challenge);
      const now = Date.now();
      const signedToken = signSupportRecoveryToken(
        {
          v: 1,
          jti: crypto.randomUUID(),
          installationId: challenge.installationId,
          challengeCode: challenge.challengeCode,
          iat: now,
          exp: now + 5 * 60 * 1000,
          purpose: 'password_reset',
        },
        privateKeyPem
      );
      const klyiaReset = await userAuthClient.resetDesktopWithSupportToken({
        signedToken,
        targetUsername: 'admin',
        newPassword: 'Stage5Password#4',
        confirmPassword: 'Stage5Password#4',
      });
      assert.equal(klyiaReset.ok, true);

      // Application restart check: close SQLite, reopen, sign in with reset password & unlock dashboard
      harnessA.close();
      harnessA = createDesktopHarness(dataDirA, publicKeyPem);
      Object.defineProperty(globalThis, 'window', {
        value: { hkDesktop: harnessA.bridge },
        configurable: true,
        writable: true,
      });

      const finalLogin = await userAuthClient.login('admin', 'Stage5Password#4');
      assert.equal(finalLogin.ok, true);
      assert.equal((await userAuthClient.verifyAdminPassword('1234')).ok, false);
      assert.equal((await userAuthClient.verifyAdminPassword('Stage5Password#1')).ok, false);
      assert.equal((await userAuthClient.verifyAdminPassword('Stage5Password#4')).ok, true);

      await userAuthClient.logout();
      assert.equal((await userAuthClient.verifySession()).authenticated, false);
      assert.equal((await userAuthClient.verifyAdminPassword('Stage5Password#4')).ok, false);
    });

    await test('6. Native SQLite backup & restore refreshes frontend cache and creates automatic safety backup', async () => {
      const backupFile = path.join(rootTmp, 'backups', 'stage5_snapshot.db');
      fs.mkdirSync(path.dirname(backupFile), { recursive: true });
      harnessA.setDialogPaths({ savePath: backupFile });

      const backupRes = await db.createNativeDesktopBackup();
      assert.equal(backupRes.ok, true);
      assert.equal(backupRes.integrityCheck, 'ok');
      assert.ok(fs.existsSync(backupFile));

      // Mutate database after backup
      db.saveCustomer({
        ...sampleCustomer,
        id: 'cust-after-backup',
        name: 'Post Backup Customer',
        accountNo1: 'A202',
      });
      await db.flushDesktopWrites();
      assert.equal(db.getCustomers().length, 2);

      // Restore from backup and confirm cache immediately refreshed back to 1 customer
      harnessA.setDialogPaths({ openPath: backupFile });
      const restoreRes = await db.restoreNativeDesktopBackup();
      assert.equal(restoreRes.ok, true);
      assert.equal(restoreRes.integrityCheck, 'ok');
      assert.ok(restoreRes.safetyBackupPath && fs.existsSync(restoreRes.safetyBackupPath));
      assert.equal(db.getCustomers().length, 1);
      assert.equal(db.getCustomers()[0].id, sampleCustomer.id);
    });

    await test('7. Native Print & PDF export support all 5 formats (A4, A5, B6, B7, Compact 140x210mm)', async () => {
      const formats: Array<{ key: string; expectedPageSize?: 'A4' | 'A5' }> = [
        { key: 'a4', expectedPageSize: 'A4' },
        { key: 'a5', expectedPageSize: 'A5' },
        { key: 'b6' },
        { key: 'b7' },
        { key: 'compact' },
      ];

      for (const f of formats) {
        const printed = await harnessA.bridge.print!.printCurrentView!({
          silent: false,
          pageSize: f.key,
        });
        assert.equal(printed, true);
        const lastPrint = harnessA.printCalls[harnessA.printCalls.length - 1];
        assert.equal(lastPrint.scaleFactor, 100);
        assert.equal(lastPrint.landscape, false);
        assert.deepEqual(lastPrint.margins, { marginType: 'none' });
        if (f.expectedPageSize) {
          assert.equal(lastPrint.pageSize, f.expectedPageSize);
        } else {
          assert.equal('pageSize' in lastPrint, false, `${f.key} must omit custom micron pageSize on Windows native print`);
        }

        const pdfBytes = await harnessA.bridge.print!.exportCurrentPdf!({
          filename: `bill_${f.key}.pdf`,
          pageSize: f.key,
        });
        assert.ok(pdfBytes && pdfBytes.byteLength > 10);
        const lastPdf = harnessA.pdfCalls[harnessA.pdfCalls.length - 1];
        assert.equal(lastPdf.preferCSSPageSize, true);
        assert.equal(lastPdf.printBackground, true);
        assert.deepEqual(lastPdf.margins, { top: 0, bottom: 0, left: 0, right: 0 });
        assert.equal('pageSize' in lastPdf, false);
      }
    });

    await test('8. WhatsApp external link allowlist accepts approved URLs and blocks arbitrary links', async () => {
      const allowed = await harnessA.bridge.app!.openExternalWhatsApp!(
        'https://api.whatsapp.com/send?phone=919876543210&text=Bill'
      );
      assert.equal(allowed.ok, true);
      assert.equal(harnessA.openedExternalUrls.length, 1);

      const blocked = await harnessA.bridge.app!.openExternalWhatsApp!(
        'https://evil.example.com/phish'
      );
      assert.equal(blocked.ok, false);
      assert.equal(harnessA.openedExternalUrls.length, 1);
    });

    await test('9. Failed SQLite write rolls back cache, fires error listener, blocks unsafe backup, and recovers', async () => {
      const origReplace = harnessA.bridge.db!.replaceCollection;
      const reportedErrors: Array<string | null> = [];
      const unsubscribe = db.onWriteError((err) => reportedErrors.push(err));

      // Inject a single SQLite write failure.
      let failNext = true;
      harnessA.bridge.db!.replaceCollection = async (table, records) => {
        if (failNext && table === 'customers') {
          failNext = false;
          return { ok: false, error: 'Simulated SQLite disk full error' };
        }
        return origReplace(table, records);
      };

      const prevCount = db.getCustomers().length;
      db.saveCustomer({
        ...sampleCustomer,
        id: 'cust-should-rollback',
        name: 'Rollback Me',
        accountNo1: 'A888',
      });
      await db.flushDesktopWrites();

      assert.equal(db.getLastDesktopWriteError(), 'Simulated SQLite disk full error');
      assert.ok(reportedErrors.includes('Simulated SQLite disk full error'));
      assert.equal(
        db.getCustomers().length,
        prevCount,
        'Cache must roll back to confirmed SQLite state on failed write'
      );
      assert.equal(db.getCustomers().some((c) => c.id === 'cust-should-rollback'), false);

      // Unsafe backup must be blocked while unresolved write error exists.
      const blockedBackup = await db.createNativeDesktopBackup(
        path.join(rootTmp, 'backups', 'should_not_exist.db')
      );
      assert.equal(blockedBackup.ok, false);
      assert.match(blockedBackup.error || '', /unresolved/i);

      // Recovery on next successful write clears error cleanly.
      db.saveCustomer({
        ...sampleCustomer,
        id: 'cust-recovery-ok',
        name: 'Recovered Customer',
        accountNo1: 'A777',
      });
      await db.flushDesktopWrites();
      assert.equal(db.getLastDesktopWriteError(), null);
      assert.equal(db.getCustomers().some((c) => c.id === 'cust-recovery-ok'), true);

      harnessA.bridge.db!.replaceCollection = origReplace;
      unsubscribe();
    });

    await test('10. Independent data isolation between Computer A and Computer B installations', async () => {
      const harnessB = createDesktopHarness(dataDirB, publicKeyPem);
      try {
        const infoA = await harnessA.bridge.db!.getInfo();
        const infoB = await harnessB.bridge.db!.getInfo();

        assert.notEqual(infoA.installationId, infoB.installationId);
        assert.notEqual(infoA.dbPath, infoB.dbPath);

        const customersA = await harnessA.bridge.db!.getCollection('customers');
        const customersB = await harnessB.bridge.db!.getCollection('customers');
        assert.ok(customersA.length >= 1);
        assert.equal(customersB.length, 0, 'Computer B must remain completely isolated from Computer A');

        const profilesB = await harnessB.bridge.db!.getCollection('company_profiles');
        assert.equal(profilesB.length, 2);
        const hfcB = profilesB.find((p) => p.name === 'HARIKRIPA FRUIT COMPANY');
        assert.notEqual(
          hfcB?.logo,
          sampleBase64Logo,
          'Custom logo saved on Computer A must not appear on Computer B'
        );
        assert.equal(hfcB?.logo, '/assets/hfc_circle_logo.png');
      } finally {
        harnessB.close();
      }
    });

    console.log(`\nStage 5 verification passed: ${passed}/${passed} tests.`);
  } finally {
    harnessA.close();
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: originalSessionStorage,
      configurable: true,
      writable: true,
    });
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('STAGE 5 TEST FAILED:', err);
  process.exit(1);
});
