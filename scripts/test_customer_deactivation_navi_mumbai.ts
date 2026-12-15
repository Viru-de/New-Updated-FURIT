import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db, initDb, isMatchingTargetDeactivatedCustomer } from '../src/services/db';
import { getCustomerLedger, getCustomerCrateStatement, getSaleProceedsLedger } from '../src/services/accounting';
import { CustomerDirectoryView } from '../src/components/master/CustomerDirectoryView';
import { CustomerAutocomplete } from '../src/components/common/CustomerAutocomplete';
import { SearchCustomerModal } from '../src/components/modals/SearchCustomerModal';
import { Customer } from '../src/types';

let passes = 0;
let failures = 0;

function check(condition: boolean, label: string, detail?: string) {
  if (condition) {
    console.log(`[PASS] ${label}`);
    passes++;
  } else {
    console.error(`[FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
    failures++;
  }
}

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
}

async function run() {
  console.log('=== Target Customer Deactivation & Historical Preservation Verification ===\n');

  const mem = createMemoryStorage();
  (globalThis as any).localStorage = mem;
  (globalThis as any).sessionStorage = createMemoryStorage();
  (globalThis as any).window = globalThis;

  initDb(true);

  const seedCustomers = db.getCustomers();
  const targetCustomerSplit: Customer = {
    id: 'cust-navi-1',
    name: 'Hari Kripa Fruits',
    customerTypes: ['cash_sale', 'credit_sale', 'sale_proceeds'],
    mobile: '9820098765',
    email: 'info@harikripafruits.com',
    address: 'Gala 22, B-Block, Fruit Yard',
    city: 'Navi Mumbai',
    state: 'Maharashtra',
    pincode: '400703',
    openingBalance: 5000,
    openingBalanceType: 'debit',
    openingCrateBalance: 10,
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-10-05T00:00:00.000Z',
  };

  const targetCustomerCombinedAddr: Customer = {
    id: 'cust-navi-2',
    name: 'Hari Kripa Fruits Branch',
    customerTypes: ['credit_sale'],
    mobile: '+91 9820098765',
    email: 'info@harikripafruits.com',
    address: 'Gala 22, B-Block, Fruit Yard, Navi Mumbai, Maharashtra - 400703',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    active: true,
    createdAt: '2026-10-05T00:00:00.000Z',
  };

  const protectedCust1: Customer = {
    id: 'cust-prot-1',
    name: 'हरिकृपा फ्रूट कंपनी',
    customerTypes: ['credit_sale'],
    mobile: '7566996333',
    address: 'Shop-A/6 Wholesale Fruit Market',
    city: 'Bhilai',
    openingBalance: 1000,
    openingBalanceType: 'debit',
    openingCrateBalance: 2,
    active: true,
    createdAt: '2026-10-05T00:00:00.000Z',
  };

  const protectedCust2: Customer = {
    id: 'cust-prot-2',
    name: 'JAIRAM DHIRUMAL',
    customerTypes: ['credit_sale'],
    mobile: '9300910015',
    address: 'A-6, Vijay Complex, Camp-2',
    city: 'Bhilai',
    openingBalance: 2500,
    openingBalanceType: 'debit',
    openingCrateBalance: 3,
    active: true,
    createdAt: '2026-10-05T00:00:00.000Z',
  };

  // Persist directly into localStorage (simulating pre-existing database state)
  localStorage.setItem(
    'hk_erp_customers',
    JSON.stringify([
      ...seedCustomers,
      targetCustomerSplit,
      targetCustomerCombinedAddr,
      protectedCust1,
      protectedCust2,
    ])
  );

  // Add historical transactions for cust-navi-1 before migration
  db.saveCreditSale({
    id: 'cs-hist-navi',
    creditSaleNo: 'CS-901',
    sequenceNumber: 901,
    customerId: 'cust-navi-1',
    customerName: 'Hari Kripa Fruits',
    date: '2026-11-10',
    items: [
      {
        id: 'csi-hist-1',
        fruitName: 'Apple',
        quantity: 5,
        unit: 'Crate',
        kg: 100,
        rate: 500,
        amount: 2500,
      },
    ],
    crateIn: 0,
    crateOut: 5,
    crateWeightKg: 20,
    expenses: [],
    productTotal: 2500,
    expenseTotal: 0,
    totalDebit: 2500,
    finalAmount: 2500,
    createdAt: '2026-11-10T10:00:00.000Z',
  });

  db.saveReceipt({
    id: 'rec-hist-navi',
    receiptNo: 'RCP-901',
    sequenceNumber: 901,
    customerId: 'cust-navi-1',
    customerName: 'Hari Kripa Fruits',
    date: '2026-11-11',
    paymentMode: 'Cash',
    amount: 1500,
    createdAt: '2026-11-11T10:00:00.000Z',
  });

  db.saveSaleProceeds({
    id: 'sp-hist-navi',
    proceedsNo: 'SP-901',
    sequenceNumber: 901,
    date: '2026-11-12',
    challanDate: '2026-11-12',
    customerId: 'cust-navi-1',
    customerName: 'Hari Kripa Fruits',
    items: [
      {
        id: 'spi-hist-1',
        fruitId: 'f_apple',
        fruitName: 'Apple',
        quantity: 2,
        unit: 'Crate',
        rate: 1000,
        amount: 2000,
      },
    ],
    quantity: 2,
    unit: 'Crate',
    rate: 1000,
    amount: 2000,
    expenses: [],
    totalExpense: 0,
    netAmount: 2000,
    difference: 0,
    createdAt: '2026-11-12T10:00:00.000Z',
  });

  // Run non-destructive boot migration (must NOT reset or clear DB!)
  initDb(false);

  // 1. Matcher verification
  check(
    isMatchingTargetDeactivatedCustomer(targetCustomerSplit) &&
      isMatchingTargetDeactivatedCustomer(targetCustomerCombinedAddr) &&
      !isMatchingTargetDeactivatedCustomer(protectedCust1) &&
      !isMatchingTargetDeactivatedCustomer(protectedCust2),
    'Matcher strictly identifies target Navi Mumbai customer and protects हरिकृपा फ्रूट कंपनी & JAIRAM DHIRUMAL'
  );

  // 2. Active customers exclude only the matching customer(s)
  const activeCustomers = db.getActiveCustomers();
  const activeIds = new Set(activeCustomers.map((c) => c.id));
  check(
    !activeIds.has('cust-navi-1') &&
      !activeIds.has('cust-navi-2') &&
      activeIds.has('c1') &&
      activeIds.has('c2') &&
      activeIds.has('c3') &&
      activeIds.has('cust-prot-1') &&
      activeIds.has('cust-prot-2'),
    'Active customer list excludes target customer while preserving all other customers including हरिकृपा फ्रूट कंपनी & JAIRAM DHIRUMAL'
  );

  check(
    db.getCustomersByType('credit_sale').every((c) => c.id !== 'cust-navi-1' && c.id !== 'cust-navi-2'),
    'db.getCustomersByType excludes deactivated customer'
  );

  // 3. Verify database was NOT reset/cleared and historical accounting records remain 100% preserved
  const preservedTarget = db.getCustomerById('cust-navi-1');
  const histLedger = getCustomerLedger('cust-navi-1');
  const histCrate = getCustomerCrateStatement('cust-navi-1');
  const histSp = getSaleProceedsLedger({ customerId: 'cust-navi-1' });
  check(
    preservedTarget?.active === false &&
      histLedger.closingBalance === 6000 && // 5000 opening + 2500 credit sale - 1500 receipt
      histLedger.entries.length === 3 &&
      histCrate.closingCrates === 15 && // 10 opening + 5 out
      histSp.closingBalance === 2000,
    'Historical customer record, ledger entries (₹6,000), crate balance (15), and sale proceeds (₹2,000) remain completely preserved'
  );

  // 4. Verify Company Bill Profiles (हरिकृपा फ्रूट कंपनी & JAIRAM DHIRUMAL) are untouched
  const profiles = db.getCompanyProfiles();
  check(
    profiles.some((p) => p.hindiName === 'हरिकृपा फ्रूट कंपनी') &&
      profiles.some((p) => p.name === 'JAIRAM DHIRUMAL'),
    'Company Bill Profiles हरिकृपा फ्रूट कंपनी and JAIRAM DHIRUMAL remain untouched'
  );

  // 5. Verify CustomerDirectoryView UI no longer displays the deactivated customer
  const directoryHtml = renderToStaticMarkup(
    React.createElement(CustomerDirectoryView, {
      onNavigateToLedger: () => {},
      onNavigateToCrate: () => {},
      onNavigateToCreditSales: () => {},
      onNavigateToReceipts: () => {},
      onNavigateToSaleProceedsLedger: () => {},
    })
  );
  check(
    !directoryHtml.includes('9820098765') &&
      !directoryHtml.includes('Gala 22, B-Block, Fruit Yard') &&
      !directoryHtml.includes('Hari Kripa Fruits') &&
      directoryHtml.includes('ABC Customer') &&
      directoryHtml.includes('हरिकृपा फ्रूट कंपनी') &&
      directoryHtml.includes('JAIRAM DHIRUMAL'),
    'CustomerDirectoryView excludes deactivated customer while showing all active customers'
  );

  // 6. Verify CustomerAutocomplete & SearchCustomerModal exclude deactivated customer
  const autocompleteHtml = renderToStaticMarkup(
    React.createElement(CustomerAutocomplete, {
      valueCustomerId: '',
      onChange: () => {},
    })
  );
  const searchModalHtml = renderToStaticMarkup(
    React.createElement(SearchCustomerModal, {
      isOpen: true,
      onClose: () => {},
      onSelectCustomer: () => {},
    })
  );
  check(
    !autocompleteHtml.includes('9820098765') &&
      !searchModalHtml.includes('9820098765') &&
      !searchModalHtml.includes('Hari Kripa Fruits') &&
      searchModalHtml.includes('ABC Customer'),
    'Customer selection dropdowns & SearchCustomerModal exclude deactivated customer'
  );

  console.log(`\n=== SUMMARY: ${passes} passed, ${failures} failed ===`);
  if (failures > 0) process.exit(1);
}

run();
