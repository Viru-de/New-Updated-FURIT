import {
  Bill,
  CashSale,
  CompanyProfile,
  CrateTransaction,
  CrateType,
  CreditSale,
  Customer,
  CustomerType,
  Fruit,
  GeneralSettings,
  Receipt,
  SaleProceeds,
  SaleProceedsOpeningBalance,
  Unit,
  User,
  Vendor,
  TrashItem,
} from '../types';
import {
  normalizeCustomerTypes,
  customerHasType,
} from '../utils/customerTypeUtils';
import {
  DUPLICATE_ACCOUNT_NO_1_ERROR,
  findDuplicateAccountNo1Customer,
  normalizeAccountNo1,
} from '../utils/customerAccountUtils';
import {
  detectRuntimeHost,
  getDesktopBridge,
  type DesktopBackupResult,
  type DesktopDatabaseSnapshot,
  type DesktopRestoreResult,
} from '../platform/desktopBridge';
import type { SqliteCollectionTable } from '../platform/sqliteSchema';

const STORAGE_KEYS = {
  CUSTOMERS: 'hk_erp_customers',
  VENDORS: 'hk_erp_vendors',
  FRUITS: 'hk_erp_fruits',
  UNITS: 'hk_erp_units',
  CRATE_TYPES: 'hk_erp_crate_types',
  COMPANY_PROFILES: 'hk_erp_company_profiles',
  SALE_PROCEEDS: 'hk_erp_sale_proceeds',
  SALE_PROCEEDS_OB: 'hk_erp_sale_proceeds_ob',
  CREDIT_SALES: 'hk_erp_credit_sales',
  CASH_SALES: 'hk_erp_cash_sales',
  RECEIPTS: 'hk_erp_receipts',
  CRATE_TRANSACTIONS: 'hk_erp_crate_transactions',
  BILLS: 'hk_erp_bills',
  SETTINGS: 'hk_erp_settings',
  USERS: 'hk_erp_users',
  ACTIVE_USER: 'hk_erp_active_user',
  TRASH: 'hk_erp_trash',
};

type Listener = () => void;
const listeners: Set<Listener> = new Set();

function notifyListeners() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (e) {
      console.error('Error in db listener:', e);
    }
  });
}

const memStorage = new Map<string, string>();
const storageFallbackKeys = new Set<string>();
const IDB_DB_NAME = 'hk_erp_durable_store';
const IDB_STORE_NAME = 'kv';
const IDB_PROFILES_KEY = 'company_profiles_full';
const IDB_LOGO_PLACEHOLDER = '__idb_logo__';

function isIndexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDurableDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(IDB_STORE_NAME)) {
        database.createObjectStore(IDB_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function writeProfilesToIndexedDb(profiles: CompanyProfile[]): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    const database = await openDurableDb();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).put(profiles, IDB_PROFILES_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    database.close();
  } catch {
    // Best-effort durable mirror
  }
}

async function readProfilesFromIndexedDb(): Promise<CompanyProfile[] | null> {
  if (!isIndexedDbAvailable()) return null;
  try {
    const database = await openDurableDb();
    const result = await new Promise<CompanyProfile[] | null>((resolve, reject) => {
      const tx = database.transaction(IDB_STORE_NAME, 'readonly');
      const req = tx.objectStore(IDB_STORE_NAME).get(IDB_PROFILES_KEY);
      req.onsuccess = () => resolve((req.result as CompanyProfile[]) || null);
      req.onerror = () => reject(req.error);
    });
    database.close();
    return Array.isArray(result) ? result : null;
  } catch {
    return null;
  }
}

const STORAGE_KEY_TO_SQLITE_TABLE: Partial<Record<string, SqliteCollectionTable>> = {
  [STORAGE_KEYS.UNITS]: 'units',
  [STORAGE_KEYS.CRATE_TYPES]: 'crate_types',
  [STORAGE_KEYS.COMPANY_PROFILES]: 'company_profiles',
  [STORAGE_KEYS.FRUITS]: 'fruits',
  [STORAGE_KEYS.CUSTOMERS]: 'customers',
  [STORAGE_KEYS.VENDORS]: 'vendors',
  [STORAGE_KEYS.SALE_PROCEEDS]: 'sale_proceeds',
  [STORAGE_KEYS.CREDIT_SALES]: 'credit_sales',
  [STORAGE_KEYS.CASH_SALES]: 'cash_sales',
  [STORAGE_KEYS.RECEIPTS]: 'receipts',
  [STORAGE_KEYS.CRATE_TRANSACTIONS]: 'crate_transactions',
  [STORAGE_KEYS.BILLS]: 'bills',
  [STORAGE_KEYS.TRASH]: 'trash_items',
};

const desktopCache = new Map<string, string>();
const desktopConfirmedCache = new Map<string, string>();
let desktopHydrated = false;
let desktopHydrationPromise: Promise<boolean> | null = null;
let desktopWriteQueue: Promise<void> = Promise.resolve();
let lastDesktopWriteError: string | null = null;
type WriteErrorListener = (error: string | null) => void;
const writeErrorListeners = new Set<WriteErrorListener>();

function getDesktopDb() {
  return getDesktopBridge()?.db ?? null;
}

function isDesktopSqliteActive(): boolean {
  return Boolean(getDesktopDb());
}

function notifyWriteError(error: string | null): void {
  lastDesktopWriteError = error;
  writeErrorListeners.forEach((listener) => {
    try {
      listener(error);
    } catch (e) {
      console.error('Error in db write error listener:', e);
    }
  });
}

function applySnapshotToDesktopCache(snapshot: DesktopDatabaseSnapshot): void {
  desktopCache.clear();
  desktopConfirmedCache.clear();

  const entries: Array<[string, unknown]> = [
    [STORAGE_KEYS.UNITS, snapshot.units ?? []],
    [STORAGE_KEYS.CRATE_TYPES, snapshot.crateTypes ?? []],
    [STORAGE_KEYS.COMPANY_PROFILES, snapshot.companyProfiles ?? []],
    [STORAGE_KEYS.FRUITS, snapshot.fruits ?? []],
    [STORAGE_KEYS.CUSTOMERS, snapshot.customers ?? []],
    [STORAGE_KEYS.VENDORS, snapshot.vendors ?? []],
    [STORAGE_KEYS.SALE_PROCEEDS_OB, snapshot.saleProceedsOB],
    [STORAGE_KEYS.SALE_PROCEEDS, snapshot.saleProceeds ?? []],
    [STORAGE_KEYS.CREDIT_SALES, snapshot.creditSales ?? []],
    [STORAGE_KEYS.CASH_SALES, snapshot.cashSales ?? []],
    [STORAGE_KEYS.RECEIPTS, snapshot.receipts ?? []],
    [STORAGE_KEYS.CRATE_TRANSACTIONS, snapshot.crateTransactions ?? []],
    [STORAGE_KEYS.BILLS, snapshot.bills ?? []],
    [STORAGE_KEYS.TRASH, snapshot.trash ?? []],
    [STORAGE_KEYS.SETTINGS, snapshot.settings],
  ];

  for (const [key, value] of entries) {
    if (value !== undefined) {
      const json = JSON.stringify(value);
      desktopCache.set(key, json);
      desktopConfirmedCache.set(key, json);
    }
  }

  if (snapshot.kv && typeof snapshot.kv === 'object') {
    for (const [k, v] of Object.entries(snapshot.kv)) {
      if (!k.toLowerCase().startsWith('auth_') && k !== 'pending_support_challenge') {
        desktopCache.set(k, v);
        desktopConfirmedCache.set(k, v);
      }
    }
  }
}

function enqueueDesktopPersist(key: string, jsonVal: string): void {
  const desktopDb = getDesktopDb();
  if (!desktopDb) return;

  // Ephemeral session user & auth users table are owned exclusively by OfflineAuthService.
  if (key === STORAGE_KEYS.ACTIVE_USER || key === STORAGE_KEYS.USERS) {
    return;
  }

  desktopWriteQueue = desktopWriteQueue
    .then(async () => {
      let result: { ok: boolean; error?: string };
      try {
        const table = STORAGE_KEY_TO_SQLITE_TABLE[key];
        if (table) {
          const parsed = JSON.parse(jsonVal);
          result = await desktopDb.replaceCollection(
            table,
            (Array.isArray(parsed) ? parsed : []) as never
          );
        } else if (key === STORAGE_KEYS.SALE_PROCEEDS_OB) {
          result = await desktopDb.saveSaleProceedsOpeningBalance(JSON.parse(jsonVal));
        } else if (key === STORAGE_KEYS.SETTINGS) {
          result = await desktopDb.saveSettings(JSON.parse(jsonVal));
        } else {
          result = await desktopDb.setKv(key, jsonVal);
        }
      } catch (err) {
        result = {
          ok: false,
          error: err instanceof Error ? err.message : 'SQLite persistence failed.',
        };
      }

      if (!result.ok) {
        const rollback = desktopConfirmedCache.get(key);
        if (rollback !== undefined) {
          desktopCache.set(key, rollback);
        } else {
          desktopCache.delete(key);
        }
        const message = result.error || `Failed to save changes to local database (${key}).`;
        console.error('[Desktop SQLite write failed]', key, message);
        notifyWriteError(message);
        notifyListeners();
        return;
      }

      desktopConfirmedCache.set(key, jsonVal);
      if (lastDesktopWriteError) {
        notifyWriteError(null);
      }
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : 'Unexpected SQLite queue failure.';
      console.error('[Desktop SQLite queue error]', message);
      notifyWriteError(message);
    });
}

const storage = {
  getItem: (key: string): string | null => {
    // In Electron desktop mode, SQLite cache is strictly authoritative (never fall back to localStorage).
    if (isDesktopSqliteActive()) {
      return desktopCache.get(key) ?? null;
    }
    if (storageFallbackKeys.has(key)) {
      return memStorage.get(key) ?? null;
    }
    try {
      if (typeof localStorage !== 'undefined') return localStorage.getItem(key);
    } catch {}
    return memStorage.get(key) ?? null;
  },
  setItem: (key: string, val: string): boolean => {
    if (isDesktopSqliteActive()) {
      desktopCache.set(key, val);
      enqueueDesktopPersist(key, val);
      return true;
    }
    memStorage.set(key, val);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, val);
        storageFallbackKeys.delete(key);
        return true;
      }
    } catch {
      storageFallbackKeys.add(key);
      return false;
    }
    return true;
  },
};

function persistCompanyProfilesSafely(list: CompanyProfile[]): void {
  const fullJson = JSON.stringify(list);
  if (isDesktopSqliteActive()) {
    // Full profile details & base64 logos persist directly inside SQLite payload_json.
    desktopCache.set(STORAGE_KEYS.COMPANY_PROFILES, fullJson);
    enqueueDesktopPersist(STORAGE_KEYS.COMPANY_PROFILES, fullJson);
    return;
  }

  memStorage.set(STORAGE_KEYS.COMPANY_PROFILES, fullJson);
  void writeProfilesToIndexedDb(list);

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.COMPANY_PROFILES, fullJson);
      storageFallbackKeys.delete(STORAGE_KEYS.COMPANY_PROFILES);
      return;
    }
  } catch {
    // localStorage quota hit (e.g. many large base64 logos). Keep full profiles in memStorage + IndexedDB,
    // and store lightweight profile metadata (offloading heavy inline logos) in localStorage so all companies
    // remain synchronously available on refresh while IndexedDB restores logos right after load.
    storageFallbackKeys.add(STORAGE_KEYS.COMPANY_PROFILES);
    try {
      if (typeof localStorage !== 'undefined') {
        const slimList = list.map((p) =>
          p.logo && p.logo.startsWith('data:') && p.logo.length > 2048
            ? { ...p, logo: IDB_LOGO_PLACEHOLDER }
            : p
        );
        localStorage.setItem(STORAGE_KEYS.COMPANY_PROFILES, JSON.stringify(slimList));
      }
    } catch {
      // IndexedDB + memStorage still holds the complete list
    }
  }
}

function getItem<T>(key: string, defaultValue: T): T {
  try {
    const raw = storage.getItem(key);
    if (!raw) return defaultValue;
    return JSON.parse(raw) as T;
  } catch (err) {
    console.error(`Error reading key ${key} from storage:`, err);
    return defaultValue;
  }
}

function setItem<T>(key: string, value: T): void {
  try {
    storage.setItem(key, JSON.stringify(value));
    notifyListeners();
  } catch (err) {
    console.error(`Error writing key ${key} to storage:`, err);
    if (isDesktopSqliteActive()) {
      notifyWriteError(err instanceof Error ? err.message : `Failed to serialize ${key}.`);
    }
  }
}

// Initial seed definitions
const INITIAL_UNITS: Unit[] = [
  { id: 'u1', name: 'Crate', symbol: 'Crate', isDefault: true },
  { id: 'u2', name: 'Kilogram', symbol: 'Kg', isDefault: false },
  { id: 'u_piece', name: 'Piece', symbol: 'Piece', isDefault: false },
  { id: 'u_bag', name: 'Bag', symbol: 'Bag', isDefault: false },
  { id: 'u3', name: 'Peti', symbol: 'Peti', isDefault: false },
  { id: 'u4', name: 'Box', symbol: 'Box', isDefault: false },
  { id: 'u5', name: 'Nag', symbol: 'Nag', isDefault: false },
  { id: 'u6', name: 'Dozen', symbol: 'Dzn', isDefault: false },
];

const INITIAL_CRATE_TYPES: CrateType[] = [
  { id: 'ct2', name: '10 KG Crate', defaultWeightKg: 10, description: 'Telescopic carton' },
  { id: 'ct1', name: '20 KG Crate', defaultWeightKg: 20, description: 'Standard plastic fruit crate' },
  { id: 'ct_10', name: '10kg Crate', defaultWeightKg: 10, description: '10kg Crate' },
  { id: 'ct_20', name: '20kg Crate', defaultWeightKg: 20, description: '20kg Crate' },
];

export const HISTORICAL_CRATE_TYPE_META: Record<string, CrateType> = {
  ct3: { id: 'ct3', name: '15 KG Wooden Peti', defaultWeightKg: 15, description: 'Traditional wooden box' },
  ct4: { id: 'ct4', name: '24 KG Heavy Crate', defaultWeightKg: 24, description: 'Large apple & citrus crate' },
};

export function isRemovedCrateType(ct?: { id?: string; name?: string } | null): boolean {
  if (!ct) return false;
  const id = (ct.id || '').trim().toLowerCase();
  const name = (ct.name || '').trim().toLowerCase();
  if (id === 'ct3' || id === 'ct4') return true;
  if (name === '15 kg wooden peti' || name === '24 kg heavy crate') return true;
  if (name.includes('wooden peti') && name.includes('15')) return true;
  if (name.includes('heavy crate') && name.includes('24')) return true;
  return false;
}

const INITIAL_PROFILES: CompanyProfile[] = [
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
    termsAndConditions: '1. Goods once sold will not be taken back.\n2. Crate return due within 15 days.\n3. Subject to local mandi jurisdiction.',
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

const INITIAL_FRUITS: Fruit[] = [];

const INITIAL_CUSTOMERS: Customer[] = [];

const INITIAL_VENDORS: Vendor[] = [
  {
    id: 'v1',
    name: 'Mahabaleshwar Strawberry Growers Co-Op',
    contact: '9423011223',
    address: 'Panchgani Road',
    city: 'Mahabaleshwar',
    state: 'Maharashtra',
    openingBalance: 25000,
    openingBalanceType: 'credit',
    notes: 'Primary strawberry supplier',
    active: true,
    createdAt: '2026-10-01T00:00:00.000Z',
  },
  {
    id: 'v2',
    name: 'Kashmir Valley Apple Syndicate',
    contact: '9419012345',
    address: 'Fruit Mandi Sopore',
    city: 'Sopore',
    state: 'Jammu & Kashmir',
    openingBalance: 120000,
    openingBalanceType: 'credit',
    notes: 'Direct grower shipments',
    active: true,
    createdAt: '2026-10-02T00:00:00.000Z',
  },
];

const INITIAL_SALE_PROCEEDS_OB: SaleProceedsOpeningBalance = {
  id: 'sp-ob-1',
  amount: 42016,
  type: 'credit',
  date: '2026-10-08',
  particulars: 'Opening Balance',
};

const INITIAL_SALE_PROCEEDS: SaleProceeds[] = [
  {
    id: 'sp1',
    proceedsNo: 'Sale Proceeds No. 001',
    sequenceNumber: 1,
    date: '2026-10-08',
    challanDate: '2026-10-08',
    billNumber: 'CH-4091',
    items: [
      {
        id: 'spi1',
        fruitId: 'f1',
        fruitName: 'Strawberry',
        quantity: 14,
        unit: 'Crate',
        rate: 414,
        amount: 4186, // Manual override as per test scenario
      },
    ],
    quantity: 14,
    unit: 'Crate',
    rate: 414,
    amount: 4186, // User manually entered 4186
    expenses: [
      { id: 'spe1', name: 'Freight', amount: 100 },
      { id: 'spe2', name: 'Hamali', amount: 10 },
      { id: 'spe3', name: 'Postage', amount: 6 },
    ],
    totalExpense: 116,
    netAmount: 4070, // 4186 - 116 = 4070
    difference: -116, // netAmount - amount
    vendorId: 'v1',
    vendorName: 'Mahabaleshwar Strawberry Growers Co-Op',
    customerId: 'c1',
    customerName: 'ABC Customer',
    notes: 'Premium batch from hill harvest',
    createdAt: '2026-10-08T08:00:00.000Z',
  },
  {
    id: 'sp2',
    proceedsNo: 'Sale Proceeds No. 002',
    sequenceNumber: 2,
    date: '2026-10-10',
    challanDate: '2026-10-10',
    billNumber: 'CH-4098',
    items: [
      {
        id: 'spi2',
        fruitId: 'f_grapes_green_20kg',
        fruitName: 'Grapes Green 20kg',
        quantity: 20,
        unit: 'Crate',
        rate: 650,
        amount: 13000,
      },
    ],
    quantity: 20,
    unit: 'Crate',
    rate: 650,
    amount: 13000,
    expenses: [
      { id: 'spe4', name: 'Freight', amount: 250 },
      { id: 'spe5', name: 'Hamali', amount: 40 },
    ],
    totalExpense: 290,
    netAmount: 12710,
    difference: -290,
    vendorId: 'v2',
    vendorName: 'Kashmir Valley Apple Syndicate',
    customerId: 'c2',
    customerName: 'Shree Ganesh Fruit Mart',
    notes: 'Consignment sale proceeds settlement',
    createdAt: '2026-10-10T09:30:00.000Z',
  },
];

const INITIAL_CREDIT_SALES: CreditSale[] = [
  {
    id: 'cs1',
    creditSaleNo: 'Credit Sale No. 001',
    sequenceNumber: 1,
    customerId: 'c1',
    customerName: 'ABC Customer',
    date: '2026-10-08',
    items: [
      {
        id: 'csi1',
        fruitId: 'f2',
        fruitName: 'Grapes Black',
        quantity: 10,
        unit: 'KG',
        rate: 50,
        amount: 500,
      },
      {
        id: 'csi2',
        fruitId: 'f3',
        fruitName: 'Maharaji Apple',
        quantity: 1,
        unit: 'Peti',
        rate: 500,
        amount: 500,
      },
    ],
    crateTypeId: 'ct1',
    crateName: '20 KG Standard Crate',
    crateIn: 1,
    crateOut: 1,
    crateWeightKg: 20,
    expenses: [
      { id: 'cse1', name: 'Freight', amount: 100 },
      { id: 'cse2', name: 'Hamali', amount: 100 },
      { id: 'cse3', name: 'Other', amount: 50 },
    ],
    productTotal: 1000,
    expenseTotal: 250,
    totalDebit: 1250,
    finalAmount: 1250,
    notes: 'Morning wholesale auction lot',
    createdAt: '2026-10-08T09:00:00.000Z',
    saleType: 'wholesale',
    isGroupSale: false,
  },
  {
    id: 'cs2',
    creditSaleNo: 'Credit Sale No. 002',
    sequenceNumber: 2,
    customerId: 'c1',
    customerName: 'ABC Customer',
    date: '2026-10-08',
    items: [
      {
        id: 'csi3',
        fruitId: 'f1',
        fruitName: 'Strawberry',
        quantity: 2,
        unit: 'Crate',
        rate: 450,
        amount: 900,
      },
    ],
    crateTypeId: 'ct1',
    crateName: '20 KG Standard Crate',
    crateIn: 1,
    crateOut: 1,
    crateWeightKg: 20,
    expenses: [
      { id: 'cse4', name: 'Hamali', amount: 20 },
    ],
    productTotal: 900,
    expenseTotal: 20,
    totalDebit: 920,
    finalAmount: 920,
    notes: '2nd dispatch',
    createdAt: '2026-10-08T10:00:00.000Z',
    saleType: 'wholesale',
    isGroupSale: false,
  },
  {
    id: 'cs3',
    creditSaleNo: 'Credit Sale No. 003',
    sequenceNumber: 3,
    customerId: 'c1',
    customerName: 'ABC Customer',
    date: '2026-10-09',
    items: [
      {
        id: 'csi4',
        fruitId: 'f1',
        fruitName: 'Strawberry',
        quantity: 5,
        unit: 'Crate',
        rate: 430,
        amount: 2150,
      },
    ],
    crateTypeId: 'ct1',
    crateName: '20 KG Standard Crate',
    crateIn: 0,
    crateOut: 5,
    crateWeightKg: 20,
    expenses: [
      { id: 'cse5', name: 'Freight', amount: 50 },
    ],
    productTotal: 2150,
    expenseTotal: 50,
    totalDebit: 2200,
    finalAmount: 2200,
    notes: '5 Crates issued to ABC Customer (out: 5)',
    createdAt: '2026-10-09T08:30:00.000Z',
    saleType: 'wholesale',
    isGroupSale: false,
  },
];

const INITIAL_CASH_SALES: CashSale[] = [
  {
    id: 'cash-s1',
    cashSaleNo: 'Cash Sale No. 001',
    sequenceNumber: 1,
    customerId: 'c2',
    customerName: 'Shree Ganesh Fruit Mart',
    date: '2026-10-09',
    items: [
      {
        id: 'csi-cash-1',
        fruitId: 'f1',
        fruitName: 'Strawberry',
        quantity: 10,
        unit: 'Crate',
        crateSize: 10,
        rate: 420,
        amount: 4200,
      },
      {
        id: 'csi-cash-2',
        fruitId: 'f2',
        fruitName: 'Grapes Black',
        quantity: 20,
        unit: 'Crate',
        crateSize: 20,
        rate: 55,
        amount: 1100,
      },
    ],
    crateTypeId: 'ct1',
    crateName: '20 KG Standard Crate',
    crateIn: 0,
    crateOut: 30,
    crateWeightKg: 20,
    expenses: [
      { id: 'cse-cash-1', name: 'Hamali', amount: 50 },
    ],
    productTotal: 5300,
    expenseTotal: 50,
    totalAmount: 5350,
    finalAmount: 5350,
    paymentMode: 'Cash',
    paymentStatus: 'Paid',
    receivedAmount: 5350,
    notes: 'Direct cash auction delivery',
    createdAt: '2026-10-09T09:15:00.000Z',
  },
];

const INITIAL_RECEIPTS: Receipt[] = [
  {
    id: 'r1',
    receiptNo: 'Receipt No. 001',
    sequenceNumber: 1,
    customerId: 'c1',
    customerName: 'ABC Customer',
    date: '2026-10-08',
    paymentMode: 'Cash',
    amount: 10000,
    notes: '',
    createdAt: '2026-10-08T11:00:00.000Z',
  },
];

const INITIAL_SETTINGS: GeneralSettings = {
  businessName: 'HariKripa Fruit Company',
  businessNameHindi: 'श्री हरि कृपा फ्रूट ईआरपी',
  mainAccountName: 'HariKripa Fruit Company',
  financialYear: '2026-2027',
  currencySymbol: '₹',
  defaultCrateWeightKg: 20,
  allowManualAmounts: true,
  defaultPaymentMode: 'Cash',
  enableTermsOnAllBills: false,
  globalTermsAndConditions: INITIAL_PROFILES[0]?.termsAndConditions || '',
};

const INITIAL_USER: User = {
  id: 'u-admin',
  name: 'Mandi Admin',
  username: 'admin',
  role: 'admin',
  pin: '1234',
};

const LEGACY_CP1_ENGLISH_NAMES = new Set([
  'Hari Kripa',
  'Hari Kripa Fruit Company',
  'HARI KRIPA FRUIT COMPANY',
  'Hari Kripa Wholesale Fruits',
  'HariKripa Fruit Company',
]);

const LEGACY_CP1_HINDI_NAMES = new Set(['श्री हरि कृपा']);

function normalizeAndMigrateCompanyProfiles(profiles: CompanyProfile[]): {
  list: CompanyProfile[];
  changed: boolean;
} {
  let changed = false;
  const list = profiles.map((p) => {
    const updated = { ...p };
    if (updated.hindiName === undefined) {
      const init = INITIAL_PROFILES.find((ip) => ip.id === p.id);
      if (init?.hindiName) {
        updated.hindiName = init.hindiName;
        changed = true;
      }
    }
    if (updated.shortName === undefined) {
      const init = INITIAL_PROFILES.find((ip) => ip.id === p.id);
      const nextShortName = p.shortCode || init?.shortName || (p.id === 'cp1' ? 'HFC' : undefined);
      if (nextShortName !== undefined) {
        updated.shortName = nextShortName;
        changed = true;
      }
    }
    if (!updated.shortCode && updated.shortName) {
      updated.shortCode = updated.shortName;
      changed = true;
    }
    if (p.id === 'cp1') {
      if (!updated.name || LEGACY_CP1_ENGLISH_NAMES.has(updated.name.trim())) {
        if (updated.name !== 'HARIKRIPA FRUIT COMPANY') {
          updated.name = 'HARIKRIPA FRUIT COMPANY';
          changed = true;
        }
      }
      if (!updated.tradeName || LEGACY_CP1_ENGLISH_NAMES.has(updated.tradeName.trim())) {
        if (updated.tradeName !== 'HARIKRIPA FRUIT COMPANY') {
          updated.tradeName = 'HARIKRIPA FRUIT COMPANY';
          changed = true;
        }
      }
      if (!updated.hindiName || LEGACY_CP1_HINDI_NAMES.has(updated.hindiName.trim())) {
        if (updated.hindiName !== 'हरिकृपा फ्रूट कंपनी') {
          updated.hindiName = 'हरिकृपा फ्रूट कंपनी';
          changed = true;
        }
      }
      if (
        !updated.signatureTitle ||
        updated.signatureTitle === 'FOR, HARI KRIPA' ||
        updated.signatureTitle === 'FOR, HariKripa Fruit Company'
      ) {
        if (updated.signatureTitle !== 'FOR, HARIKRIPA FRUIT COMPANY') {
          updated.signatureTitle = 'FOR, HARIKRIPA FRUIT COMPANY';
          changed = true;
        }
      }
      if (
        !updated.footerText ||
        updated.footerText === 'Thank you for your business with Hari Kripa!' ||
        updated.footerText === 'Thank you for your business with HariKripa Fruit Company!'
      ) {
        if (updated.footerText !== 'Thank you for your business with HARIKRIPA FRUIT COMPANY!') {
          updated.footerText = 'Thank you for your business with HARIKRIPA FRUIT COMPANY!';
          changed = true;
        }
      }
      if (!updated.address || updated.address === 'Shop No. 14, APMC Fruit Market, Sector 19') {
        updated.address = 'Shop-A/6 Wholesale Fruit Market, Camp 2, Power House';
        updated.city = 'Bhilai (C.G.)';
        updated.state = '';
        updated.pincode = '';
        changed = true;
      }
      if (!updated.mobile || updated.mobile === '9820012345') {
        updated.primaryContactName = 'Vishal';
        updated.mobile = '7566996333';
        updated.alternate1ContactName = 'Ranjeet';
        updated.alternate1Mobile = '9329599950';
        updated.alternateMobile = '9329599950';
        updated.alternate2ContactName = 'Dhirumal';
        updated.alternate2Mobile = '9300910015';
        changed = true;
      }
    }
    if (updated.logo === IDB_LOGO_PLACEHOLDER) {
      updated.logo = undefined;
    } else if (updated.logo?.startsWith('/assets/hfc_full_logo')) {
      updated.logo = '/assets/hfc_circle_logo.png';
      changed = true;
    } else if (!updated.logo && p.id === 'cp1') {
      updated.logo = '/assets/hfc_circle_logo.png';
      changed = true;
    }
    return updated;
  });

  return { list, changed };
}

const LEGACY_REMOVED_PROFILE_IDS = new Set(['cp2', 'cp3', 'cp4']);
const PROFILES_PRUNED_MARKER_KEY = 'hk_erp_profiles_pruned_two_only_v1';

function isHarikripaCompanyProfile(p: CompanyProfile): boolean {
  const nameUpper = (p.name || '').trim().toUpperCase();
  const hindiTrim = (p.hindiName || '').trim();
  return (
    p.id === 'cp1' ||
    hindiTrim === 'हरिकृपा फ्रूट कंपनी' ||
    nameUpper === 'HARIKRIPA FRUIT COMPANY' ||
    LEGACY_CP1_ENGLISH_NAMES.has((p.name || '').trim()) ||
    LEGACY_CP1_HINDI_NAMES.has(hindiTrim)
  );
}

function isJairamDhirumalCompanyProfile(p: CompanyProfile): boolean {
  const nameUpper = (p.name || '').trim().toUpperCase();
  const hindiTrim = (p.hindiName || '').trim();
  return (
    p.id === 'cp_jd' ||
    nameUpper === 'JAIRAM DHIRUMAL' ||
    hindiTrim === 'जय राम घीशूमल'
  );
}

function pruneCompanyProfilesToAllowedTwo(
  profiles: CompanyProfile[],
  forcePruneAllOthers: boolean = false
): { list: CompanyProfile[]; changed: boolean } {
  const shouldPruneAllOthers =
    forcePruneAllOthers || storage.getItem(PROFILES_PRUNED_MARKER_KEY) !== '1';

  let changed = false;
  let seenHfc = false;
  let seenJd = false;
  const result: CompanyProfile[] = [];

  for (const p of profiles) {
    if (LEGACY_REMOVED_PROFILE_IDS.has(p.id)) {
      changed = true;
      continue;
    }

    if (isHarikripaCompanyProfile(p)) {
      if (seenHfc) {
        changed = true;
        continue;
      }
      seenHfc = true;
      result.push(p);
      continue;
    }

    if (isJairamDhirumalCompanyProfile(p)) {
      if (seenJd) {
        changed = true;
        continue;
      }
      seenJd = true;
      result.push(p);
      continue;
    }

    if (shouldPruneAllOthers) {
      changed = true;
      continue;
    }

    result.push(p);
  }

  if (shouldPruneAllOthers) {
    if (!seenHfc && INITIAL_PROFILES[0]) {
      result.unshift({ ...INITIAL_PROFILES[0] });
      changed = true;
    }
    if (!seenJd && INITIAL_PROFILES[1]) {
      result.push({ ...INITIAL_PROFILES[1] });
      changed = true;
    }
    storage.setItem(PROFILES_PRUNED_MARKER_KEY, '1');
  }

  if (result.length > 0 && !result.some((p) => p.isDefault)) {
    const hfcIdx = result.findIndex(isHarikripaCompanyProfile);
    const targetIdx = hfcIdx >= 0 ? hfcIdx : 0;
    result[targetIdx] = { ...result[targetIdx], isDefault: true };
    changed = true;
  }

  return { list: result, changed };
}

const PROTECTED_ACTIVE_CUSTOMER_NAMES = new Set([
  'हरिकृपा फ्रूट कंपनी',
  'harikripa fruit company',
  'jairam dhirumal',
]);

function normalizeCustomerPhoneDigits(val?: string): string {
  return (val || '').replace(/\D/g, '').slice(-10);
}

export function isMatchingTargetDeactivatedCustomer(c: Customer): boolean {
  const rawName = (c.name || '').trim();
  const lowerName = rawName.toLowerCase();
  if (
    PROTECTED_ACTIVE_CUSTOMER_NAMES.has(rawName) ||
    PROTECTED_ACTIVE_CUSTOMER_NAMES.has(lowerName)
  ) {
    return false;
  }

  const phoneCandidates = [
    c.mobile,
    c.altMobile,
    c.alternate1Mobile,
    c.alternate2Mobile,
    c.alternateNumber1,
    c.alternateNumber2,
  ]
    .map(normalizeCustomerPhoneDigits)
    .filter(Boolean);
  const matchesMobile = phoneCandidates.includes('9820098765');

  const normalizedEmail = (c.email || '').trim().toLowerCase();
  const matchesEmail = normalizedEmail === 'info@harikripafruits.com';

  const combinedAddress = [c.address, c.city, c.state, c.pincode]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const matchesAddress =
    combinedAddress.includes('gala 22') &&
    combinedAddress.includes('b-block') &&
    combinedAddress.includes('fruit yard') &&
    (combinedAddress.includes('navi mumbai') || combinedAddress.includes('400703'));

  if (matchesEmail && (matchesMobile || matchesAddress)) {
    return true;
  }
  if (matchesMobile && matchesAddress) {
    return true;
  }
  return false;
}

function deactivateMatchingTargetCustomers(customers: Customer[]): {
  list: Customer[];
  changed: boolean;
} {
  let changed = false;
  const list = customers.map((c) => {
    if (c.active !== false && isMatchingTargetDeactivatedCustomer(c)) {
      changed = true;
      return { ...c, active: false };
    }
    return c;
  });
  return { list, changed };
}

const FRUITS_PRICE_CRATETYPE_CLEARED_MARKER_KEY = 'hk_erp_fruits_price_cratetype_cleared_v1';
const LEGACY_FRUIT_PRICE_KEYS = [
  'rate',
  'price',
  'defaultPrice',
  'sellingPrice',
  'purchasePrice',
  'unitPrice',
  'saleRate',
  'baseRate',
];

function clearFruitMasterPriceAndCrateType(fruits: Fruit[]): Fruit[] {
  return fruits.map((f) => {
    const cleaned: any = {
      ...f,
      defaultRate: undefined,
      crateType: '',
      crateName: '',
      crateTypeId: undefined,
      crateWeightKg: 0,
    };
    delete cleaned.defaultRate;
    delete cleaned.crateTypeId;
    for (const key of LEGACY_FRUIT_PRICE_KEYS) {
      delete cleaned[key];
    }
    return cleaned as Fruit;
  });
}

const CUSTOMERS_CLEARED_HANDOVER_MARKER_KEY = 'hk_erp_customers_cleared_handover_v1';
const CUSTOMERS_BACKUP_KEY = 'hk_erp_customers_backup_pre_handover_v1';
const FRUITS_CLEARED_HANDOVER_MARKER_KEY = 'hk_erp_fruits_cleared_handover_v1';
const FRUITS_BACKUP_KEY = 'hk_erp_fruits_backup_pre_handover_v1';

// Initialize DB on module load if not present (web mode only; desktop hydrates from SQLite before render).
export function initDb(forceReset: boolean = false): void {
  if (isDesktopSqliteActive() && !forceReset) {
    return;
  }
  if (forceReset || !storage.getItem(STORAGE_KEYS.SETTINGS)) {
    storage.setItem(STORAGE_KEYS.UNITS, JSON.stringify(INITIAL_UNITS));
    storage.setItem(STORAGE_KEYS.CRATE_TYPES, JSON.stringify(INITIAL_CRATE_TYPES));
    persistCompanyProfilesSafely(INITIAL_PROFILES);
    storage.setItem(PROFILES_PRUNED_MARKER_KEY, '1');
    storage.setItem(STORAGE_KEYS.FRUITS, JSON.stringify(INITIAL_FRUITS));
    storage.setItem(FRUITS_PRICE_CRATETYPE_CLEARED_MARKER_KEY, '1');
    storage.setItem(FRUITS_CLEARED_HANDOVER_MARKER_KEY, '1');
    storage.setItem(STORAGE_KEYS.CUSTOMERS, JSON.stringify(INITIAL_CUSTOMERS));
    storage.setItem(CUSTOMERS_CLEARED_HANDOVER_MARKER_KEY, '1');
    storage.setItem(STORAGE_KEYS.VENDORS, JSON.stringify(INITIAL_VENDORS));
    storage.setItem(STORAGE_KEYS.SALE_PROCEEDS_OB, JSON.stringify(INITIAL_SALE_PROCEEDS_OB));
    storage.setItem(STORAGE_KEYS.SALE_PROCEEDS, JSON.stringify(INITIAL_SALE_PROCEEDS));
    storage.setItem(STORAGE_KEYS.CREDIT_SALES, JSON.stringify(INITIAL_CREDIT_SALES));
    storage.setItem(STORAGE_KEYS.RECEIPTS, JSON.stringify(INITIAL_RECEIPTS));
    storage.setItem(STORAGE_KEYS.CRATE_TRANSACTIONS, JSON.stringify([]));
    storage.setItem(STORAGE_KEYS.BILLS, JSON.stringify([]));
    storage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(INITIAL_SETTINGS));
    storage.setItem(STORAGE_KEYS.USERS, JSON.stringify([INITIAL_USER]));
    notifyListeners();
    return;
  }

  // One-time cleanup: clear all price/rate and Crate Type fields from existing Fruit / Item Master records
  // while preserving every item's ID, name, unit, category, icon, active status, and createdAt.
  if (storage.getItem(FRUITS_PRICE_CRATETYPE_CLEARED_MARKER_KEY) !== '1') {
    const rawFruits = storage.getItem(STORAGE_KEYS.FRUITS);
    if (rawFruits) {
      const existingFruits = getItem<Fruit[]>(STORAGE_KEYS.FRUITS, []);
      if (existingFruits.length > 0) {
        const cleanedFruits = clearFruitMasterPriceAndCrateType(existingFruits);
        storage.setItem(STORAGE_KEYS.FRUITS, JSON.stringify(cleanedFruits));
      }
    }
    storage.setItem(FRUITS_PRICE_CRATETYPE_CLEARED_MARKER_KEY, '1');
  }

  // One-time cleanup: preserve a restorable local backup of existing Fruit / Item Master records, then clear them.
  // After the marker is set, newly added items persist normally across refresh and restart.
  if (storage.getItem(FRUITS_CLEARED_HANDOVER_MARKER_KEY) !== '1') {
    const existingRawFruits = storage.getItem(STORAGE_KEYS.FRUITS);
    if (existingRawFruits && existingRawFruits !== '[]') {
      if (!storage.getItem(FRUITS_BACKUP_KEY)) {
        storage.setItem(FRUITS_BACKUP_KEY, existingRawFruits);
      }
    }
    storage.setItem(STORAGE_KEYS.FRUITS, JSON.stringify([]));
    storage.setItem(FRUITS_CLEARED_HANDOVER_MARKER_KEY, '1');
  }

  const existingProfiles = getItem<CompanyProfile[]>(STORAGE_KEYS.COMPANY_PROFILES, []);
  if (existingProfiles.length > 0) {
    const pruned = pruneCompanyProfilesToAllowedTwo(existingProfiles);
    const { list, changed } = normalizeAndMigrateCompanyProfiles(pruned.list);
    if (pruned.changed || changed) {
      persistCompanyProfilesSafely(list);
    }
  }

  // One-time cleanup: preserve a restorable local backup of existing Customer Directory records, then clear them.
  // After the marker is set, newly added customers persist normally across refresh and logout/login.
  if (storage.getItem(CUSTOMERS_CLEARED_HANDOVER_MARKER_KEY) !== '1') {
    const existingRawCustomers = storage.getItem(STORAGE_KEYS.CUSTOMERS);
    if (existingRawCustomers && existingRawCustomers !== '[]') {
      if (!storage.getItem(CUSTOMERS_BACKUP_KEY)) {
        storage.setItem(CUSTOMERS_BACKUP_KEY, existingRawCustomers);
      }
    }
    storage.setItem(STORAGE_KEYS.CUSTOMERS, JSON.stringify([]));
    storage.setItem(CUSTOMERS_CLEARED_HANDOVER_MARKER_KEY, '1');
  }

  const rawCustomers = storage.getItem(STORAGE_KEYS.CUSTOMERS);
  if (rawCustomers) {
    const existingCustomers = getItem<Customer[]>(STORAGE_KEYS.CUSTOMERS, []);
    if (existingCustomers.length > 0) {
      const { list, changed } = deactivateMatchingTargetCustomers(existingCustomers);
      if (changed) {
        storage.setItem(STORAGE_KEYS.CUSTOMERS, JSON.stringify(list));
      }
    }
  }
}

// Hydrate any quota-offloaded profiles/logos from IndexedDB on boot (web mode only).
async function hydrateCompanyProfilesFromDurableStore(): Promise<void> {
  if (isDesktopSqliteActive()) return;
  const idbProfiles = await readProfilesFromIndexedDb();
  if (!idbProfiles || idbProfiles.length === 0) return;

  const currentProfiles = getItem<CompanyProfile[]>(STORAGE_KEYS.COMPANY_PROFILES, []);
  if (currentProfiles.length === 0) {
    const pruned = pruneCompanyProfilesToAllowedTwo(idbProfiles);
    const { list, changed } = normalizeAndMigrateCompanyProfiles(pruned.list);
    memStorage.set(STORAGE_KEYS.COMPANY_PROFILES, JSON.stringify(list));
    storageFallbackKeys.add(STORAGE_KEYS.COMPANY_PROFILES);
    if (pruned.changed || changed) {
      void writeProfilesToIndexedDb(list);
    }
    notifyListeners();
    return;
  }

  let changed = false;
  const idbById = new Map(idbProfiles.map((p) => [p.id, p]));
  const merged = currentProfiles.map((p) => {
    if (p.logo === IDB_LOGO_PLACEHOLDER) {
      const fromIdb = idbById.get(p.id);
      if (fromIdb?.logo && fromIdb.logo !== IDB_LOGO_PLACEHOLDER) {
        changed = true;
        return { ...p, logo: fromIdb.logo };
      }
    }
    return p;
  });

  const pruned = pruneCompanyProfilesToAllowedTwo(merged);
  const migrated = normalizeAndMigrateCompanyProfiles(pruned.list);
  if (changed || pruned.changed || migrated.changed || idbProfiles.length !== migrated.list.length) {
    persistCompanyProfilesSafely(migrated.list);
    notifyListeners();
  }
}

// Auto-run init (web mode initializes immediately; desktop mode awaits db.hydrateDesktopDatabase() before React render).
if (!isDesktopSqliteActive()) {
  initDb();
  void hydrateCompanyProfilesFromDurableStore();
}

export const MAX_COMPANY_PROFILES = 12;

export const db = {
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  isDesktopMode(): boolean {
    return isDesktopSqliteActive();
  },

  onWriteError(listener: WriteErrorListener): () => void {
    writeErrorListeners.add(listener);
    return () => writeErrorListeners.delete(listener);
  },

  getLastDesktopWriteError(): string | null {
    return lastDesktopWriteError;
  },

  clearDesktopWriteError(): void {
    notifyWriteError(null);
  },

  isDesktopHydrated(): boolean {
    return !isDesktopSqliteActive() || desktopHydrated;
  },

  async flushDesktopWrites(): Promise<void> {
    if (!isDesktopSqliteActive()) return;
    await desktopWriteQueue;
  },

  /**
   * Hydrates the entire in-memory synchronous ERP cache from the authoritative SQLite database.
   * Serializes concurrent calls so startup hydration never races.
   */
  async hydrateDesktopDatabase(forceRefresh: boolean = false): Promise<boolean> {
    const desktopDb = getDesktopDb();
    if (!desktopDb) return true;

    if (desktopHydrated && !forceRefresh) {
      return true;
    }
    if (desktopHydrationPromise && !forceRefresh) {
      return desktopHydrationPromise;
    }

    const promise = (async () => {
      try {
        await desktopWriteQueue;
        const snapshot = await desktopDb.hydrateAll();
        applySnapshotToDesktopCache(snapshot);
        desktopHydrated = true;
        notifyWriteError(null);
        notifyListeners();
        return true;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to load the local SQLite database. Please restart HariKripa ERP.';
        console.error('[Desktop SQLite hydration failed]', message);
        notifyWriteError(message);
        return false;
      } finally {
        desktopHydrationPromise = null;
      }
    })();

    desktopHydrationPromise = promise;
    return promise;
  },

  async createNativeDesktopBackup(targetPath?: string): Promise<DesktopBackupResult> {
    const backupBridge = getDesktopBridge()?.backup;
    if (!backupBridge) {
      return { ok: false, error: 'Native SQLite backup is only available in desktop mode.' };
    }
    await this.flushDesktopWrites();
    if (lastDesktopWriteError) {
      return {
        ok: false,
        error: `Cannot create backup while a database write error is unresolved: ${lastDesktopWriteError}`,
      };
    }
    if (targetPath && backupBridge.createSqliteBackup) {
      return backupBridge.createSqliteBackup(targetPath);
    }
    if (backupBridge.chooseAndCreateBackup) {
      return backupBridge.chooseAndCreateBackup();
    }
    if (backupBridge.createSqliteBackup) {
      return backupBridge.createSqliteBackup();
    }
    return { ok: false, error: 'Backup service is unavailable.' };
  },

  async restoreNativeDesktopBackup(sourcePath?: string): Promise<DesktopRestoreResult> {
    const backupBridge = getDesktopBridge()?.backup;
    if (!backupBridge) {
      return { ok: false, error: 'Native SQLite restore is only available in desktop mode.' };
    }
    await this.flushDesktopWrites();
    const result =
      sourcePath && backupBridge.restoreSqliteBackup
        ? await backupBridge.restoreSqliteBackup(sourcePath)
        : backupBridge.chooseAndRestoreBackup
          ? await backupBridge.chooseAndRestoreBackup()
          : { ok: false, error: 'Restore service is unavailable.' };

    if (result.ok) {
      const refreshed = await this.hydrateDesktopDatabase(true);
      if (!refreshed) {
        return {
          ...result,
          ok: false,
          error: 'Backup was restored, but refreshing the application cache failed. Please restart.',
        };
      }
    }
    return result;
  },

  // Auth & Session
  getActiveUser(): User | null {
    return getItem<User | null>(STORAGE_KEYS.ACTIVE_USER, null);
  },
  setActiveUser(user: User | null): void {
    setItem(STORAGE_KEYS.ACTIVE_USER, user);
  },

  // Units
  getUnits(): Unit[] {
    const list = getItem<Unit[]>(STORAGE_KEYS.UNITS, INITIAL_UNITS);
    const standardUnits: Unit[] = [
      { id: 'u1', name: 'Crate', symbol: 'Crate', isDefault: true },
      { id: 'u2', name: 'Kilogram', symbol: 'Kg', isDefault: false },
      { id: 'u_piece', name: 'Piece', symbol: 'Piece', isDefault: false },
      { id: 'u_bag', name: 'Bag', symbol: 'Bag', isDefault: false },
    ];
    let updated = false;
    for (const su of standardUnits) {
      if (!list.some((u) => u.symbol.toLowerCase() === su.symbol.toLowerCase())) {
        list.push(su);
        updated = true;
      }
    }
    if (updated) {
      setItem(STORAGE_KEYS.UNITS, list);
    }
    return list;
  },
  saveUnit(unit: Unit): void {
    const list = this.getUnits();
    const idx = list.findIndex((u) => u.id === unit.id);
    if (idx >= 0) {
      list[idx] = unit;
    } else {
      list.push(unit);
    }
    setItem(STORAGE_KEYS.UNITS, list);
  },
  deleteUnit(id: string): void {
    const list = this.getUnits().filter((u) => u.id !== id);
    setItem(STORAGE_KEYS.UNITS, list);
  },

  // Crate Types
  getCrateTypes(): CrateType[] {
    const list = getItem<CrateType[]>(STORAGE_KEYS.CRATE_TYPES, INITIAL_CRATE_TYPES);
    const standardCrates: CrateType[] = [
      { id: 'ct_10', name: '10kg Crate', defaultWeightKg: 10, description: '10kg Crate' },
      { id: 'ct_20', name: '20kg Crate', defaultWeightKg: 20, description: '20kg Crate' },
    ];
    let updated = false;
    for (const sc of standardCrates) {
      const match = list.find(
        (c) =>
          c.id === sc.id ||
          c.name.toLowerCase().replace(/\s+/g, '') === sc.name.toLowerCase().replace(/\s+/g, '') ||
          c.name.toLowerCase().replace(/\s+/g, '') === sc.name.toLowerCase().replace('crate', '').trim().replace(/\s+/g, '')
      );
      if (!match) {
        list.unshift(sc);
        updated = true;
      } else if (match.name === '10 Kg' || match.name === '20 Kg') {
        match.name = sc.name;
        updated = true;
      }
    }
    if (updated) {
      setItem(STORAGE_KEYS.CRATE_TYPES, list);
    }
    return list;
  },
  getSelectableCrateTypes(): CrateType[] {
    return this.getCrateTypes().filter((ct) => !isRemovedCrateType(ct));
  },
  getSettingsCrateTypes(): CrateType[] {
    const selectable = this.getSelectableCrateTypes();
    const hasCt1 = selectable.some(
      (c) =>
        c.id === 'ct1' ||
        c.name.trim().toLowerCase() === '20 kg standard crate' ||
        c.name.trim().toLowerCase() === '20 kg crate'
    );
    const hasCt2 = selectable.some(
      (c) =>
        c.id === 'ct2' ||
        c.name.trim().toLowerCase() === '10 kg cardboard box' ||
        c.name.trim().toLowerCase() === '10 kg crate'
    );
    const filtered = selectable
      .filter((c) => {
        if (c.id === 'ct_10' && hasCt2) return false;
        if (c.id === 'ct_20' && hasCt1) return false;
        return true;
      })
      .map((c) => {
        const lower = c.name.trim().toLowerCase();
        if (c.id === 'ct2' || lower === '10 kg cardboard box') {
          return { ...c, name: '10 KG Crate' };
        }
        if (c.id === 'ct1' || lower === '20 kg standard crate') {
          return { ...c, name: '20 KG Crate' };
        }
        return c;
      });
    return filtered.sort((a, b) => {
      const aWeight = Number(a.defaultWeightKg) || 999;
      const bWeight = Number(b.defaultWeightKg) || 999;
      if (aWeight !== bWeight) return aWeight - bWeight;
      return a.name.localeCompare(b.name);
    });
  },
  saveCrateType(ct: CrateType): void {
    const list = this.getCrateTypes();
    const idx = list.findIndex((item) => item.id === ct.id);
    if (idx >= 0) {
      list[idx] = ct;
    } else {
      list.push(ct);
    }
    setItem(STORAGE_KEYS.CRATE_TYPES, list);
  },
  deleteCrateType(id: string): void {
    const list = this.getCrateTypes().filter((item) => item.id !== id);
    setItem(STORAGE_KEYS.CRATE_TYPES, list);
  },

  // Fruits
  getFruits(): Fruit[] {
    const rawList = getItem<Fruit[]>(STORAGE_KEYS.FRUITS, INITIAL_FRUITS);

    return rawList.map((f) => {
      const unit = f.unit !== undefined && f.unit !== null ? f.unit : (f.defaultUnit || '');
      const hasRate = f.defaultRate !== undefined && f.defaultRate !== null && (f.defaultRate as any) !== '' && !isNaN(Number(f.defaultRate));
      const defaultRate = hasRate ? Number(f.defaultRate) : undefined;
      const crateType = f.crateType !== undefined ? f.crateType : (f.crateName || '');
      const crateName = f.crateName !== undefined ? f.crateName : (f.crateType || '');
      return {
        ...f,
        unit,
        defaultUnit: unit,
        crateType,
        crateName,
        defaultRate,
      };
    });
  },
  getFruitById(id: string): Fruit | undefined {
    return this.getFruits().find((f) => f.id === id);
  },
  saveFruit(fruit: Fruit): void {
    const list = getItem<Fruit[]>(STORAGE_KEYS.FRUITS, INITIAL_FRUITS);
    const unit = (fruit.unit !== undefined && fruit.unit !== null ? fruit.unit : (fruit.defaultUnit || '')).trim();
    const crateType = fruit.crateType !== undefined ? fruit.crateType.trim() : (fruit.crateName ? fruit.crateName.trim() : '');
    const hasRate = fruit.defaultRate !== undefined && fruit.defaultRate !== null && (fruit.defaultRate as any) !== '' && !isNaN(Number(fruit.defaultRate));
    const defaultRate = hasRate ? Number(fruit.defaultRate) : undefined;
    const normalized: any = {
      ...fruit,
      unit,
      defaultUnit: unit,
      crateType,
      crateName: crateType,
      crateTypeId: crateType ? (fruit.crateTypeId || 'ct_20') : undefined,
      crateWeightKg: crateType ? (fruit.crateWeightKg ?? 0) : 0,
      defaultRate,
    };
    if (defaultRate === undefined) {
      delete normalized.defaultRate;
    }
    if (!crateType) {
      delete normalized.crateTypeId;
    }
    for (const key of LEGACY_FRUIT_PRICE_KEYS) {
      delete normalized[key];
    }
    const idx = list.findIndex((f) => f.id === normalized.id);
    if (idx >= 0) {
      list[idx] = normalized;
    } else {
      list.push(normalized);
    }
    setItem(STORAGE_KEYS.FRUITS, list);
  },
  deleteFruit(id: string): void {
    const list = getItem<Fruit[]>(STORAGE_KEYS.FRUITS, INITIAL_FRUITS).filter((f) => f.id !== id);
    setItem(STORAGE_KEYS.FRUITS, list);
  },

  // Customers
  getCustomers(): Customer[] {
    const raw = storage.getItem(STORAGE_KEYS.CUSTOMERS);
    const rawList = getItem<Customer[]>(STORAGE_KEYS.CUSTOMERS, INITIAL_CUSTOMERS);
    const deactivationCheck = deactivateMatchingTargetCustomers(rawList);
    const baseList = deactivationCheck.list;
    const needsTypeMigration = baseList.some((c) => !Array.isArray(c.customerTypes));

    if (!needsTypeMigration) {
      if (deactivationCheck.changed && raw) {
        storage.setItem(STORAGE_KEYS.CUSTOMERS, JSON.stringify(baseList));
      }
      return baseList;
    }

    const creditSales = getItem<CreditSale[]>(STORAGE_KEYS.CREDIT_SALES, INITIAL_CREDIT_SALES);
    const cashSales = getItem<CashSale[]>(STORAGE_KEYS.CASH_SALES, INITIAL_CASH_SALES);
    const saleProceeds = getItem<SaleProceeds[]>(STORAGE_KEYS.SALE_PROCEEDS, INITIAL_SALE_PROCEEDS);
    const receipts = getItem<Receipt[]>(STORAGE_KEYS.RECEIPTS, INITIAL_RECEIPTS);

    const creditCustIds = new Set([
      ...creditSales.map((s) => s.customerId),
      ...receipts.map((r) => r.customerId),
    ]);
    const cashCustIds = new Set(cashSales.map((s) => s.customerId).filter(Boolean) as string[]);
    const spCustIds = new Set(saleProceeds.map((s) => s.customerId).filter(Boolean) as string[]);

    const migrated = baseList.map((c) => {
      if (Array.isArray(c.customerTypes)) {
        return {
          ...c,
          customerTypes: normalizeCustomerTypes(c.customerTypes),
        };
      }
      const initialMatch = INITIAL_CUSTOMERS.find((ic) => ic.id === c.id);
      if (initialMatch?.customerTypes) {
        return {
          ...c,
          customerTypes: [...initialMatch.customerTypes],
        };
      }
      const inferred = new Set<CustomerType>();
      if (cashCustIds.has(c.id)) inferred.add('cash_sale');
      if (creditCustIds.has(c.id) || (c.openingBalance && c.openingBalance !== 0)) {
        inferred.add('credit_sale');
      }
      if (spCustIds.has(c.id)) inferred.add('sale_proceeds');
      if (inferred.size === 0) {
        inferred.add('credit_sale');
      }
      return {
        ...c,
        customerTypes: normalizeCustomerTypes(Array.from(inferred)),
      };
    });

    setItem(STORAGE_KEYS.CUSTOMERS, migrated);
    return migrated;
  },
  getActiveCustomers(): Customer[] {
    return this.getCustomers().filter((c) => c.active !== false);
  },
  getCustomersByType(requiredType?: CustomerType | CustomerType[]): Customer[] {
    const all = this.getActiveCustomers();
    if (!requiredType) return all;
    return all.filter((c) => customerHasType(c, requiredType));
  },
  getCustomerById(id: string): Customer | undefined {
    return this.getCustomers().find((c) => c.id === id);
  },
  findCustomerByAccountNo1(accountNo1?: string | number | null, excludeCustomerId?: string): Customer | undefined {
    return findDuplicateAccountNo1Customer(this.getCustomers(), accountNo1, excludeCustomerId);
  },
  isAccountNo1Unique(accountNo1?: string | number | null, excludeCustomerId?: string): boolean {
    return !this.findCustomerByAccountNo1(accountNo1, excludeCustomerId);
  },
  saveCustomer(customer: Customer): void {
    const list = this.getCustomers();
    const idx = list.findIndex((c) => c.id === customer.id);
    const existing = idx >= 0 ? list[idx] : undefined;
    const normalizedTypes = Array.isArray(customer.customerTypes)
      ? normalizeCustomerTypes(customer.customerTypes)
      : existing?.customerTypes
      ? normalizeCustomerTypes(existing.customerTypes)
      : (['credit_sale'] as CustomerType[]);

    const normalizedAccountNo1 = normalizeAccountNo1(customer.accountNo1);
    const duplicate = findDuplicateAccountNo1Customer(list, normalizedAccountNo1, customer.id);
    if (duplicate) {
      throw new Error(DUPLICATE_ACCOUNT_NO_1_ERROR);
    }

    const toSave: Customer = {
      ...customer,
      accountNo1: normalizedAccountNo1,
      customerTypes: normalizedTypes.length > 0 ? normalizedTypes : ['credit_sale'],
    };

    if (idx >= 0) {
      list[idx] = toSave;
    } else {
      list.push(toSave);
    }
    setItem(STORAGE_KEYS.CUSTOMERS, list);
  },
  deleteCustomer(id: string): void {
    const list = this.getCustomers().filter((c) => c.id !== id);
    setItem(STORAGE_KEYS.CUSTOMERS, list);
  },

  // Vendors
  getVendors(): Vendor[] {
    return getItem<Vendor[]>(STORAGE_KEYS.VENDORS, INITIAL_VENDORS);
  },
  getVendorById(id: string): Vendor | undefined {
    return this.getVendors().find((v) => v.id === id);
  },
  saveVendor(vendor: Vendor): void {
    const list = this.getVendors();
    const idx = list.findIndex((v) => v.id === vendor.id);
    if (idx >= 0) {
      list[idx] = vendor;
    } else {
      list.push(vendor);
    }
    setItem(STORAGE_KEYS.VENDORS, list);
  },
  deleteVendor(id: string): void {
    const list = this.getVendors().filter((v) => v.id !== id);
    setItem(STORAGE_KEYS.VENDORS, list);
  },

  // Company Bill Profiles
  getCompanyProfiles(): CompanyProfile[] {
    const raw = storage.getItem(STORAGE_KEYS.COMPANY_PROFILES);
    const profiles = getItem<CompanyProfile[]>(STORAGE_KEYS.COMPANY_PROFILES, INITIAL_PROFILES);
    const pruned = pruneCompanyProfilesToAllowedTwo(profiles);
    const { list, changed } = normalizeAndMigrateCompanyProfiles(pruned.list);
    if ((pruned.changed || changed) && raw) {
      persistCompanyProfilesSafely(list);
    }
    return list;
  },
  getDefaultProfile(): CompanyProfile {
    const profiles = this.getCompanyProfiles();
    return profiles.find((p) => p.isDefault) || profiles[0] || INITIAL_PROFILES[0];
  },
  saveCompanyProfile(profile: CompanyProfile): void {
    let list = this.getCompanyProfiles();
    const currentGlobal = this.getGlobalTermsConfig();
    const safeProfile: CompanyProfile = {
      ...profile,
      id: profile.id || `cp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      enableTermsOnAllBills:
        typeof profile.enableTermsOnAllBills === 'boolean'
          ? profile.enableTermsOnAllBills
          : currentGlobal.enabled,
    };
    if (safeProfile.isDefault) {
      list = list.map((p) => ({ ...p, isDefault: p.id === safeProfile.id }));
    }
    const idx = list.findIndex((p) => p.id === safeProfile.id);
    if (idx >= 0) {
      list[idx] = safeProfile;
    } else {
      if (list.length >= MAX_COMPANY_PROFILES) {
        throw new Error('Maximum limit of 12 Company Bill Profiles reached.');
      }
      list.push(safeProfile);
    }
    persistCompanyProfilesSafely(list);

    // Keep global settings synced when default profile terms or toggle are updated
    const defaultProf = list.find((p) => p.isDefault) || list[0];
    if (defaultProf && safeProfile.id === defaultProf.id) {
      const settings = this.getSettings();
      const normalizedTerms = (safeProfile.termsAndConditions ?? '').replace(/\r\n/g, '\n');
      setItem(STORAGE_KEYS.SETTINGS, {
        ...settings,
        enableTermsOnAllBills: safeProfile.enableTermsOnAllBills ?? currentGlobal.enabled,
        globalTermsAndConditions: normalizedTerms,
      });
    }
    notifyListeners();
  },
  deleteCompanyProfile(id: string): void {
    const list = this.getCompanyProfiles().filter((p) => p.id !== id);
    if (list.length > 0 && !list.some((p) => p.isDefault)) {
      list[0].isDefault = true;
    }
    persistCompanyProfilesSafely(list);
    notifyListeners();
  },

  // Sale Proceeds Opening Balance
  getSaleProceedsOpeningBalance(): SaleProceedsOpeningBalance {
    return getItem<SaleProceedsOpeningBalance>(STORAGE_KEYS.SALE_PROCEEDS_OB, INITIAL_SALE_PROCEEDS_OB);
  },
  saveSaleProceedsOpeningBalance(ob: SaleProceedsOpeningBalance): void {
    setItem(STORAGE_KEYS.SALE_PROCEEDS_OB, ob);
  },

  // Sale Proceeds
  getSaleProceeds(): SaleProceeds[] {
    return getItem<SaleProceeds[]>(STORAGE_KEYS.SALE_PROCEEDS, INITIAL_SALE_PROCEEDS);
  },
  getNextSaleProceedsNumber(): number {
    const list = this.getSaleProceeds();
    if (list.length === 0) return 1;
    const max = Math.max(...list.map((sp) => sp.sequenceNumber || 0));
    return max + 1;
  },
  saveSaleProceeds(item: SaleProceeds): void {
    const list = this.getSaleProceeds();
    const updatedRecord: SaleProceeds = {
      ...item,
      updatedAt: new Date().toISOString(),
    };

    const idx = list.findIndex((sp) => sp.id === item.id);
    if (idx >= 0) {
      list[idx] = updatedRecord;
    } else {
      const billNoIdx = list.findIndex((sp) => sp.proceedsNo === item.proceedsNo);
      if (billNoIdx >= 0) {
        list[billNoIdx] = updatedRecord;
      } else {
        // Debounce rapid duplicate submission within 3 seconds
        const dupIdx = list.findIndex(
          (sp) =>
            sp.vendorId === item.vendorId &&
            sp.customerId === item.customerId &&
            sp.date === item.date &&
            sp.amount === item.amount &&
            sp.items?.length === item.items?.length &&
            Math.abs(new Date(item.createdAt || '').getTime() - new Date(sp.createdAt || '').getTime()) < 3000
        );
        if (dupIdx >= 0) {
          list[dupIdx] = updatedRecord;
        } else {
          list.push(updatedRecord);
        }
      }
    }
    setItem(STORAGE_KEYS.SALE_PROCEEDS, list);

    // If there is a linked bill or billId, keep the bill updated as well
    if (item.billId || item.id) {
      const bills = this.getBills();
      const bIdx = bills.findIndex((b) => b.id === item.billId || b.sourceTransactionId === item.id);
      if (bIdx >= 0) {
        const existingBill = bills[bIdx];
        bills[bIdx] = {
          ...existingBill,
          billNo: item.billNumber || existingBill.billNo,
          customerId: item.customerId || existingBill.customerId,
          customerName: item.customerName || existingBill.customerName,
          customerMobile: item.customerMobile || existingBill.customerMobile,
          customerAddress: item.customerAddress || existingBill.customerAddress,
          customerAadhaarNo: item.customerAadhaarNo || existingBill.customerAadhaarNo,
          date: item.date,
          challanNumber: item.billNumber || item.proceedsNo,
          challanDate: item.challanDate || item.date,
          subtotal: item.amount,
          expenseTotal: item.totalExpense,
          totalAmount: item.amount + item.totalExpense,
          sourceTransactionId: item.id,
          sourceTransactionNo: item.proceedsNo,
          sourceType: 'saleProceeds',
          items: item.items.map((it) => ({
            id: it.id,
            fruitId: it.fruitId,
            fruitName: it.fruitName,
            quantity: it.quantity,
            unit: it.unit,
            kg: it.weight !== undefined ? it.weight : it.kg,
            rate: it.rate,
            amount: it.amount,
            crateSize: it.crateName || undefined,
          })),
          expenses: item.expenses,
        };
        setItem(STORAGE_KEYS.BILLS, bills);
      }
    }
  },
  deleteSaleProceeds(id: string): void {
    const list = this.getSaleProceeds().filter((sp) => sp.id !== id);
    setItem(STORAGE_KEYS.SALE_PROCEEDS, list);
  },

  // Credit Sales
  getCreditSales(): CreditSale[] {
    const rawList = getItem<CreditSale[]>(STORAGE_KEYS.CREDIT_SALES, INITIAL_CREDIT_SALES);
    return rawList.map((cs) => {
      const isGroup = cs.saleType === 'group' || cs.isGroupSale === true || Boolean(cs.notes?.toLowerCase().includes('group sale'));
      return {
        ...cs,
        saleType: cs.saleType || (isGroup ? 'group' : 'wholesale'),
        isGroupSale: isGroup,
      };
    });
  },
  getNextCreditSaleNumber(): number {
    const list = this.getCreditSales();
    if (list.length === 0) return 1;
    const max = Math.max(...list.map((cs) => cs.sequenceNumber || 0));
    return max + 1;
  },
  saveCreditSale(sale: CreditSale): void {
    const list = this.getCreditSales();
    const idx = list.findIndex((cs) => cs.id === sale.id);
    if (idx >= 0) {
      list[idx] = sale;
    } else {
      // 1. Check if a sale with identical bill number already exists
      const billNoIdx = list.findIndex((cs) => cs.creditSaleNo === sale.creditSaleNo);
      if (billNoIdx >= 0) {
        list[billNoIdx] = sale;
      } else {
        // 2. Prevent rapid duplicate submission (within 3 seconds with same customer, date, amount)
        const dupIdx = list.findIndex(
          (cs) =>
            cs.customerId === sale.customerId &&
            cs.date === sale.date &&
            cs.finalAmount === sale.finalAmount &&
            cs.items?.length === sale.items?.length &&
            Math.abs(new Date(sale.createdAt || '').getTime() - new Date(cs.createdAt || '').getTime()) < 3000
        );
        if (dupIdx >= 0) {
          list[dupIdx] = sale;
        } else {
          list.push(sale);
        }
      }
    }
    setItem(STORAGE_KEYS.CREDIT_SALES, list);
  },
  saveCreditSalesBatch(salesToSave: CreditSale[]): void {
    const list = this.getCreditSales();
    const idMap = new Map<string, number>();
    const billMap = new Map<string, number>();
    list.forEach((s, idx) => {
      idMap.set(s.id, idx);
      if (s.creditSaleNo) billMap.set(s.creditSaleNo, idx);
    });

    for (const sale of salesToSave) {
      if (idMap.has(sale.id)) {
        list[idMap.get(sale.id)!] = sale;
      } else if (sale.creditSaleNo && billMap.has(sale.creditSaleNo)) {
        list[billMap.get(sale.creditSaleNo)!] = sale;
      } else {
        list.push(sale);
        const newIdx = list.length - 1;
        idMap.set(sale.id, newIdx);
        if (sale.creditSaleNo) billMap.set(sale.creditSaleNo, newIdx);
      }
    }
    setItem(STORAGE_KEYS.CREDIT_SALES, list);
  },
  deleteCreditSale(id: string): void {
    const list = this.getCreditSales().filter((cs) => cs.id !== id);
    setItem(STORAGE_KEYS.CREDIT_SALES, list);
  },
  deleteCreditSalesBatch(ids: string[]): void {
    const idSet = new Set(ids);
    const list = this.getCreditSales().filter((cs) => !idSet.has(cs.id));
    setItem(STORAGE_KEYS.CREDIT_SALES, list);
  },

  // Cash Sales (Paid wholesale sales)
  getCashSales(): CashSale[] {
    return getItem<CashSale[]>(STORAGE_KEYS.CASH_SALES, INITIAL_CASH_SALES);
  },
  getNextCashSaleNumber(): number {
    const list = this.getCashSales();
    if (list.length === 0) return 1;
    const max = Math.max(...list.map((cs) => cs.sequenceNumber || 0));
    return max + 1;
  },
  saveCashSale(sale: CashSale): void {
    const list = this.getCashSales();
    const idx = list.findIndex((cs) => cs.id === sale.id);
    if (idx >= 0) {
      list[idx] = sale;
    } else {
      const billNoIdx = list.findIndex((cs) => cs.cashSaleNo === sale.cashSaleNo);
      if (billNoIdx >= 0) {
        list[billNoIdx] = sale;
      } else {
        const dupIdx = list.findIndex(
          (cs) =>
            cs.customerId === sale.customerId &&
            cs.date === sale.date &&
            cs.finalAmount === sale.finalAmount &&
            cs.items?.length === sale.items?.length &&
            Math.abs(new Date(sale.createdAt || '').getTime() - new Date(cs.createdAt || '').getTime()) < 3000
        );
        if (dupIdx >= 0) {
          list[dupIdx] = sale;
        } else {
          list.push(sale);
        }
      }
    }
    setItem(STORAGE_KEYS.CASH_SALES, list);
  },
  deleteCashSale(id: string): void {
    const list = this.getCashSales().filter((cs) => cs.id !== id);
    setItem(STORAGE_KEYS.CASH_SALES, list);
  },

  // Receipts
  getReceipts(): Receipt[] {
    return getItem<Receipt[]>(STORAGE_KEYS.RECEIPTS, INITIAL_RECEIPTS);
  },
  getNextReceiptNumber(): number {
    const list = this.getReceipts();
    if (list.length === 0) return 1;
    const max = Math.max(...list.map((r) => r.sequenceNumber || 0));
    return max + 1;
  },
  saveReceipt(receipt: Receipt): void {
    const list = this.getReceipts();
    const idx = list.findIndex((r) => r.id === receipt.id);
    if (idx >= 0) {
      list[idx] = receipt;
    } else {
      const recNoIdx = list.findIndex((r) => r.receiptNo === receipt.receiptNo);
      if (recNoIdx >= 0) {
        list[recNoIdx] = receipt;
      } else {
        const dupIdx = list.findIndex(
          (r) =>
            r.customerId === receipt.customerId &&
            r.date === receipt.date &&
            r.amount === receipt.amount &&
            r.paymentMode === receipt.paymentMode &&
            Math.abs(new Date(receipt.createdAt || '').getTime() - new Date(r.createdAt || '').getTime()) < 3000
        );
        if (dupIdx >= 0) {
          list[dupIdx] = receipt;
        } else {
          list.push(receipt);
        }
      }
    }
    setItem(STORAGE_KEYS.RECEIPTS, list);
  },
  deleteReceipt(id: string): void {
    const list = this.getReceipts().filter((r) => r.id !== id);
    setItem(STORAGE_KEYS.RECEIPTS, list);
  },

  // Manual Crate Transactions (returns or adjustments not originating from credit sale)
  getCrateTransactions(): CrateTransaction[] {
    return getItem<CrateTransaction[]>(STORAGE_KEYS.CRATE_TRANSACTIONS, []);
  },
  saveCrateTransaction(tx: CrateTransaction): void {
    const list = this.getCrateTransactions();
    const idx = list.findIndex((t) => t.id === tx.id);
    if (idx >= 0) {
      list[idx] = tx;
    } else {
      list.push(tx);
    }
    setItem(STORAGE_KEYS.CRATE_TRANSACTIONS, list);
  },
  deleteCrateTransaction(id: string): void {
    const list = this.getCrateTransactions().filter((t) => t.id !== id);
    setItem(STORAGE_KEYS.CRATE_TRANSACTIONS, list);
  },

  // Bills
  getBills(): Bill[] {
    return getItem<Bill[]>(STORAGE_KEYS.BILLS, []);
  },
  getNextBillNumber(): number {
    const list = this.getBills();
    if (list.length === 0) return 1;
    const max = Math.max(...list.map((b) => b.sequenceNumber || 0));
    return max + 1;
  },
  saveBill(bill: Bill): void {
    const list = this.getBills();
    const idx = list.findIndex((b) => b.id === bill.id);
    if (idx >= 0) {
      list[idx] = bill;
    } else {
      const billNoIdx = list.findIndex((b) => b.billNo === bill.billNo);
      if (billNoIdx >= 0) {
        list[billNoIdx] = bill;
      } else {
        list.push(bill);
      }
    }
    setItem(STORAGE_KEYS.BILLS, list);

    // If this bill originated from a Sale Proceeds, synchronize the sale proceeds record
    if (bill.sourceTransactionId) {
      const proceeds = this.getSaleProceeds();
      const pIdx = proceeds.findIndex((p) => p.id === bill.sourceTransactionId);
      if (pIdx >= 0) {
        proceeds[pIdx] = {
          ...proceeds[pIdx],
          billId: bill.id,
          billNumber: bill.billNo,
          customerId: bill.customerId || proceeds[pIdx].customerId,
          customerName: bill.customerName || proceeds[pIdx].customerName,
          customerMobile: bill.customerMobile || proceeds[pIdx].customerMobile,
          customerAddress: bill.customerAddress || proceeds[pIdx].customerAddress,
          customerAadhaarNo: bill.customerAadhaarNo || proceeds[pIdx].customerAadhaarNo,
          updatedAt: new Date().toISOString(),
        };
        setItem(STORAGE_KEYS.SALE_PROCEEDS, proceeds);
      }
    }
  },
  deleteBill(id: string): void {
    const list = this.getBills().filter((b) => b.id !== id);
    setItem(STORAGE_KEYS.BILLS, list);
  },

  // Settings
  getSettings(): GeneralSettings {
    return getItem<GeneralSettings>(STORAGE_KEYS.SETTINGS, INITIAL_SETTINGS);
  },
  saveSettings(settings: GeneralSettings): void {
    setItem(STORAGE_KEYS.SETTINGS, settings);
    notifyListeners();
  },

  // Global Terms & Conditions (centrally managed in Company Bill Profiles)
  getGlobalTermsConfig(): { enabled: boolean; terms: string } {
    const settings = this.getSettings();
    const profiles = this.getCompanyProfiles();
    const defaultProfile = profiles.find((p) => p.isDefault) || profiles[0];
    const enabled =
      typeof settings.enableTermsOnAllBills === 'boolean'
        ? settings.enableTermsOnAllBills
        : typeof defaultProfile?.enableTermsOnAllBills === 'boolean'
        ? defaultProfile.enableTermsOnAllBills
        : false;
    const rawTerms =
      settings.globalTermsAndConditions !== undefined
        ? settings.globalTermsAndConditions
        : defaultProfile?.termsAndConditions || '';
    return {
      enabled,
      terms: rawTerms.replace(/\r\n/g, '\n'),
    };
  },
  saveGlobalTermsConfig(config: { enabled: boolean; terms: string }): void {
    const normalizedTerms = (config.terms ?? '').replace(/\r\n/g, '\n');
    const settings = this.getSettings();
    setItem(STORAGE_KEYS.SETTINGS, {
      ...settings,
      enableTermsOnAllBills: Boolean(config.enabled),
      globalTermsAndConditions: normalizedTerms,
    });

    const profiles = this.getCompanyProfiles();
    if (profiles.length > 0) {
      const defaultIdx = profiles.findIndex((p) => p.isDefault);
      const targetIdx = defaultIdx >= 0 ? defaultIdx : 0;
      const updatedProfiles = profiles.map((p, idx) => ({
        ...p,
        enableTermsOnAllBills: Boolean(config.enabled),
        ...(idx === targetIdx ? { termsAndConditions: normalizedTerms } : {}),
      }));
      persistCompanyProfilesSafely(updatedProfiles);
    }
    notifyListeners();
  },

  // Backup & Restore
  exportDatabaseJson(): string {
    const snapshot = {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      units: this.getUnits(),
      crateTypes: this.getCrateTypes(),
      companyProfiles: this.getCompanyProfiles(),
      fruits: this.getFruits(),
      customers: this.getCustomers(),
      vendors: this.getVendors(),
      saleProceedsOB: this.getSaleProceedsOpeningBalance(),
      saleProceeds: this.getSaleProceeds(),
      creditSales: this.getCreditSales(),
      receipts: this.getReceipts(),
      crateTransactions: this.getCrateTransactions(),
      bills: this.getBills(),
      settings: this.getSettings(),
    };
    return JSON.stringify(snapshot, null, 2);
  },

  importDatabaseJson(jsonString: string): boolean {
    try {
      const data = JSON.parse(jsonString);
      if (data.units) setItem(STORAGE_KEYS.UNITS, data.units);
      if (data.crateTypes) setItem(STORAGE_KEYS.CRATE_TYPES, data.crateTypes);
      if (data.companyProfiles) persistCompanyProfilesSafely(data.companyProfiles);
      if (data.fruits) setItem(STORAGE_KEYS.FRUITS, data.fruits);
      if (data.customers) setItem(STORAGE_KEYS.CUSTOMERS, data.customers);
      if (data.vendors) setItem(STORAGE_KEYS.VENDORS, data.vendors);
      if (data.saleProceedsOB) setItem(STORAGE_KEYS.SALE_PROCEEDS_OB, data.saleProceedsOB);
      if (data.saleProceeds) setItem(STORAGE_KEYS.SALE_PROCEEDS, data.saleProceeds);
      if (data.creditSales) setItem(STORAGE_KEYS.CREDIT_SALES, data.creditSales);
      if (data.receipts) setItem(STORAGE_KEYS.RECEIPTS, data.receipts);
      if (data.crateTransactions) setItem(STORAGE_KEYS.CRATE_TRANSACTIONS, data.crateTransactions);
      if (data.bills) setItem(STORAGE_KEYS.BILLS, data.bills);
      if (data.settings) setItem(STORAGE_KEYS.SETTINGS, data.settings);
      notifyListeners();
      return true;
    } catch (e) {
      console.error('Failed to import database:', e);
      return false;
    }
  },

  resetToDefaultData(): void {
    initDb(true);
  },

  clearAllTransactions(): void {
    setItem(STORAGE_KEYS.SALE_PROCEEDS, []);
    setItem(STORAGE_KEYS.CREDIT_SALES, []);
    setItem(STORAGE_KEYS.RECEIPTS, []);
    setItem(STORAGE_KEYS.CRATE_TRANSACTIONS, []);
    setItem(STORAGE_KEYS.BILLS, []);
  },

  // Administrator Password Verification
  verifyAdminPassword(password: string): boolean {
    const trimmed = (password || '').trim();
    if (!trimmed) return false;
    const isDesktop = detectRuntimeHost() === 'electron-desktop';
    if (!isDesktop && trimmed === '1234') return true;
    const activeUser = this.getActiveUser();
    if (activeUser && activeUser.pin && activeUser.pin === trimmed) return true;
    if (isDesktop) return false;
    const users = getItem<User[]>(STORAGE_KEYS.USERS, []);
    const adminUser = users.find((u) => u.role === 'admin' && u.pin === trimmed);
    return !!adminUser;
  },

  // Trash / Recycle Bin System
  getTrash(): TrashItem[] {
    return getItem<TrashItem[]>(STORAGE_KEYS.TRASH, []);
  },

  moveToTrash(
    itemType: TrashItem['itemType'],
    itemId: string,
    title: string,
    subtitle?: string,
    data?: any,
    relatedTransactions?: any
  ): TrashItem {
    const currentUser = this.getActiveUser();
    const trashList = this.getTrash();
    const trashEntry: TrashItem = {
      id: `trash-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      itemType,
      itemId,
      title: title || 'Deleted Record',
      subtitle,
      data: data || null,
      relatedTransactions: relatedTransactions || null,
      deletedAt: new Date().toISOString(),
      deletedBy: currentUser?.name || 'Administrator',
    };

    trashList.unshift(trashEntry);
    setItem(STORAGE_KEYS.TRASH, trashList);

    // Remove from the active dataset based on type
    if (itemType === 'customer') {
      const list = this.getCustomers().filter((c) => c.id !== itemId);
      setItem(STORAGE_KEYS.CUSTOMERS, list);
    } else if (itemType === 'fruit') {
      const list = this.getFruits().filter((f) => f.id !== itemId);
      setItem(STORAGE_KEYS.FRUITS, list);
    } else if (itemType === 'vendor') {
      const list = this.getVendors().filter((v) => v.id !== itemId);
      setItem(STORAGE_KEYS.VENDORS, list);
    } else if (itemType === 'creditSale') {
      const list = this.getCreditSales().filter((s) => s.id !== itemId);
      setItem(STORAGE_KEYS.CREDIT_SALES, list);
    } else if (itemType === 'cashSale') {
      const list = this.getCashSales().filter((s) => s.id !== itemId);
      setItem(STORAGE_KEYS.CASH_SALES, list);
    } else if (itemType === 'saleProceeds') {
      const list = this.getSaleProceeds().filter((s) => s.id !== itemId);
      setItem(STORAGE_KEYS.SALE_PROCEEDS, list);
    } else if (itemType === 'receipt') {
      const list = this.getReceipts().filter((r) => r.id !== itemId);
      setItem(STORAGE_KEYS.RECEIPTS, list);
    } else if (itemType === 'bill') {
      const list = this.getBills().filter((b) => b.id !== itemId);
      setItem(STORAGE_KEYS.BILLS, list);
    }

    return trashEntry;
  },

  restoreFromTrash(trashId: string): { success: boolean; message: string } {
    const trashList = this.getTrash();
    const itemIndex = trashList.findIndex((t) => t.id === trashId);
    if (itemIndex < 0) {
      return { success: false, message: 'Item not found in Trash' };
    }

    const trashItem = trashList[itemIndex];
    const { itemType, data, title } = trashItem;

    if (!data) {
      // Remove orphaned trash item
      trashList.splice(itemIndex, 1);
      setItem(STORAGE_KEYS.TRASH, trashList);
      return { success: false, message: 'Cannot restore: Record data is empty' };
    }

    try {
      if (itemType === 'customer') {
        const customers = this.getCustomers();
        const normalizedAccountNo1 = normalizeAccountNo1(data.accountNo1);
        const duplicate = findDuplicateAccountNo1Customer(customers, normalizedAccountNo1, data.id);
        if (duplicate) {
          return { success: false, message: DUPLICATE_ACCOUNT_NO_1_ERROR };
        }
        const sanitizedCustomer: Customer = {
          ...data,
          accountNo1: normalizedAccountNo1,
        };
        const existingIdx = customers.findIndex((c) => c.id === data.id);
        if (existingIdx >= 0) {
          customers[existingIdx] = sanitizedCustomer;
        } else {
          customers.push(sanitizedCustomer);
        }
        setItem(STORAGE_KEYS.CUSTOMERS, customers);
      } else if (itemType === 'fruit') {
        const fruits = this.getFruits();
        const existingIdx = fruits.findIndex((f) => f.id === data.id);
        if (existingIdx >= 0) {
          fruits[existingIdx] = data;
        } else {
          fruits.push(data);
        }
        setItem(STORAGE_KEYS.FRUITS, fruits);
      } else if (itemType === 'vendor') {
        const vendors = this.getVendors();
        const existingIdx = vendors.findIndex((v) => v.id === data.id);
        if (existingIdx >= 0) {
          vendors[existingIdx] = data;
        } else {
          vendors.push(data);
        }
        setItem(STORAGE_KEYS.VENDORS, vendors);
      } else if (itemType === 'creditSale') {
        const sales = this.getCreditSales();
        const existingIdx = sales.findIndex((s) => s.id === data.id);
        if (existingIdx >= 0) {
          sales[existingIdx] = data;
        } else {
          sales.push(data);
        }
        setItem(STORAGE_KEYS.CREDIT_SALES, sales);
      } else if (itemType === 'cashSale') {
        const sales = this.getCashSales();
        const existingIdx = sales.findIndex((s) => s.id === data.id);
        if (existingIdx >= 0) {
          sales[existingIdx] = data;
        } else {
          sales.push(data);
        }
        setItem(STORAGE_KEYS.CASH_SALES, sales);
      } else if (itemType === 'saleProceeds') {
        const list = this.getSaleProceeds();
        const existingIdx = list.findIndex((s) => s.id === data.id);
        if (existingIdx >= 0) {
          list[existingIdx] = data;
        } else {
          list.push(data);
        }
        setItem(STORAGE_KEYS.SALE_PROCEEDS, list);
      } else if (itemType === 'receipt') {
        const list = this.getReceipts();
        const existingIdx = list.findIndex((r) => r.id === data.id);
        if (existingIdx >= 0) {
          list[existingIdx] = data;
        } else {
          list.push(data);
        }
        setItem(STORAGE_KEYS.RECEIPTS, list);
      } else if (itemType === 'bill') {
        const list = this.getBills();
        const existingIdx = list.findIndex((b) => b.id === data.id);
        if (existingIdx >= 0) {
          list[existingIdx] = data;
        } else {
          list.push(data);
        }
        setItem(STORAGE_KEYS.BILLS, list);
      }

      // Remove from trash after successful restoration
      trashList.splice(itemIndex, 1);
      setItem(STORAGE_KEYS.TRASH, trashList);

      return { success: true, message: `"${title}" has been restored successfully.` };
    } catch (err) {
      console.error('Error restoring item from trash:', err);
      return { success: false, message: 'Failed to restore record.' };
    }
  },

  permanentDeleteTrash(trashId: string): void {
    const trashList = this.getTrash().filter((t) => t.id !== trashId);
    setItem(STORAGE_KEYS.TRASH, trashList);
  },

  emptyTrash(): void {
    setItem(STORAGE_KEYS.TRASH, []);
  },
};
