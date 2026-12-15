import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CompanyProfile, CreditSale, Customer, Receipt } from '../src/types';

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
  console.log('=== Two Company Bill Profiles Only Verification ===\n');

  const mem = createMemoryStorage();

  // Simulate an existing pre-update database in localStorage with:
  // - Customized cp1 (हरिकृपा फ्रूट कंपनी)
  // - Customized cp_jd (JAIRAM DHIRUMAL)
  // - Legacy cp2, cp3, cp4 + an extra custom profile
  // - Existing customer & transaction records
  const customizedCp1: CompanyProfile = {
    id: 'cp1',
    name: 'HARIKRIPA FRUIT COMPANY',
    tradeName: 'HARIKRIPA FRUIT COMPANY',
    shortCode: 'HFC',
    shortName: 'HFC',
    hindiName: 'हरिकृपा फ्रूट कंपनी',
    address: 'Shop-A/6 Custom Market Yard',
    city: 'Bhilai (C.G.)',
    state: 'Chhattisgarh',
    pincode: '490001',
    mobile: '7566996333',
    primaryContactName: 'Vishal',
    alternate1ContactName: 'Ranjeet',
    alternate1Mobile: '9329599950',
    alternateMobile: '9329599950',
    gstin: '27CUSTOMHFC1234Z',
    pan: 'CUSTOMPAN1',
    bankName: 'Custom HDFC Branch',
    accountNumber: '998877665544',
    ifsc: 'HDFC0009999',
    termsAndConditions: 'Custom HFC terms line 1\nCustom HFC terms line 2',
    footerText: 'Custom HFC footer',
    signatureTitle: 'FOR, HARIKRIPA FRUIT COMPANY',
    logo: 'data:image/png;base64,CUSTOM_HFC_LOGO',
    isDefault: false, // Even if previously cp2 was mistakenly default, cp1 should become default cleanly
    createdAt: '2026-10-01T00:00:00.000Z',
  };

  const customizedCpJd: CompanyProfile = {
    id: 'cp_jd',
    name: 'JAIRAM DHIRUMAL',
    tradeName: 'Jairam Dhirumal Custom Trade',
    shortCode: 'JD',
    shortName: 'JD',
    hindiName: 'जय राम घीशूमल',
    address: 'Custom Shop A-6, Vijay Complex',
    city: 'Bhilai',
    state: 'Durg (CG)',
    pincode: '490006',
    mobile: '9826198261',
    gstin: '22CUSTOMJD0000A1',
    bankName: 'SBI Bhilai',
    accountNumber: '112233445566',
    ifsc: 'SBIN0001234',
    termsAndConditions: 'Custom JD terms',
    footerText: 'Custom JD footer',
    signatureTitle: 'FOR, JAIRAM DHIRUMAL',
    logo: 'data:image/png;base64,CUSTOM_JD_LOGO',
    isDefault: false,
    createdAt: '2026-10-01T00:00:00.000Z',
  };

  const removedCp2: CompanyProfile = {
    id: 'cp2',
    name: 'Hari Kripa Fruits',
    hindiName: 'हरि कृपा फ्रूट्स',
    address: 'Gala 22, B-Block, Fruit Yard',
    city: 'Navi Mumbai',
    state: 'Maharashtra',
    pincode: '400703',
    mobile: '9820098765',
    isDefault: true,
    createdAt: '2026-10-02T00:00:00.000Z',
  };

  const removedCp3: CompanyProfile = {
    id: 'cp3',
    name: 'ABC Fruits',
    address: 'Stall No. 5, Subji Mandi Yard',
    city: 'Pune',
    state: 'Maharashtra',
    pincode: '411037',
    mobile: '9765432100',
    isDefault: false,
    createdAt: '2026-10-03T00:00:00.000Z',
  };

  const removedCp4: CompanyProfile = {
    id: 'cp4',
    name: 'XYZ Trading',
    address: 'Plot 45, Industrial Agro Park',
    city: 'Nashik',
    state: 'Maharashtra',
    pincode: '422001',
    mobile: '9422012345',
    isDefault: false,
    createdAt: '2026-10-04T00:00:00.000Z',
  };

  const removedExtra: CompanyProfile = {
    id: 'cp-legacy-extra-99',
    name: 'Extra Legacy Company',
    address: 'Old Yard 99',
    city: 'Nagpur',
    state: 'Maharashtra',
    pincode: '440001',
    mobile: '9000011111',
    isDefault: false,
    createdAt: '2026-10-05T00:00:00.000Z',
  };

  const sampleCustomer: Customer = {
    id: 'cust-preserve-1',
    name: 'Preserved Mandi Customer',
    customerTypes: ['credit_sale', 'sale_proceeds'],
    mobile: '9898989898',
    address: 'Shop 12',
    city: 'Raipur',
    state: 'CG',
    openingBalance: 4500,
    openingBalanceType: 'debit',
    openingCrateBalance: 4,
    active: true,
    createdAt: '2026-10-01T00:00:00.000Z',
  };

  const sampleSale: CreditSale = {
    id: 'cs-preserve-1',
    creditSaleNo: 'Credit Sale No. 101',
    sequenceNumber: 101,
    customerId: 'cust-preserve-1',
    customerName: 'Preserved Mandi Customer',
    date: '2026-10-12',
    items: [
      {
        id: 'item-1',
        fruitName: 'Apple',
        quantity: 5,
        unit: 'Peti',
        rate: 600,
        amount: 3000,
      },
    ],
    crateIn: 0,
    crateOut: 0,
    crateWeightKg: 0,
    expenses: [],
    productTotal: 3000,
    expenseTotal: 0,
    totalDebit: 3000,
    finalAmount: 3000,
    createdAt: '2026-10-12T10:00:00.000Z',
  };

  const sampleReceipt: Receipt = {
    id: 'rec-preserve-1',
    receiptNo: 'Receipt No. 101',
    sequenceNumber: 101,
    customerId: 'cust-preserve-1',
    customerName: 'Preserved Mandi Customer',
    date: '2026-10-13',
    paymentMode: 'Cash',
    amount: 1500,
    createdAt: '2026-10-13T11:00:00.000Z',
  };

  mem.setItem('hk_erp_settings', JSON.stringify({ businessName: 'HariKripa Fruit Company' }));
  mem.setItem(
    'hk_erp_company_profiles',
    JSON.stringify([
      customizedCp1,
      customizedCpJd,
      removedCp2,
      removedCp3,
      removedCp4,
      removedExtra,
    ])
  );
  mem.setItem('hk_erp_customers', JSON.stringify([sampleCustomer]));
  mem.setItem('hk_erp_credit_sales', JSON.stringify([sampleSale]));
  mem.setItem('hk_erp_receipts', JSON.stringify([sampleReceipt]));

  (globalThis as any).localStorage = mem;
  (globalThis as any).sessionStorage = createMemoryStorage();
  (globalThis as any).window = globalThis;

  // Dynamically import db and views so auto-run initDb(false) executes against pre-populated storage
  const { db, initDb } = await import('../src/services/db');
  const { CompanyBillProfilesView } = await import('../src/components/billing/CompanyBillProfilesView');
  const { CreateBillView } = await import('../src/components/billing/CreateBillView');
  const { CustomerLedgerView } = await import('../src/components/accounts/CustomerLedgerView');
  const { SaleProceedsLedgerView } = await import('../src/components/accounts/SaleProceedsLedgerView');
  const { CrateStatementView } = await import('../src/components/accounts/CrateStatementView');
  const { ReportsView } = await import('../src/components/reports/ReportsView');
  const { GroupSaleView } = await import('../src/components/billing/GroupSaleView');

  const migratedProfiles = db.getCompanyProfiles();
  check(
    migratedProfiles.length === 2,
    'Existing DB prunes to strictly 2 Company Bill Profiles',
    `Got ${migratedProfiles.length}: ${migratedProfiles.map((p) => p.name).join(', ')}`
  );

  const keptHfc = migratedProfiles.find((p) => p.id === 'cp1');
  const keptJd = migratedProfiles.find((p) => p.id === 'cp_jd');

  check(
    Boolean(keptHfc && keptHfc.hindiName === 'हरिकृपा फ्रूट कंपनी'),
    'हरिकृपा फ्रूट कंपनी profile remains active'
  );
  check(
    Boolean(keptJd && keptJd.name === 'JAIRAM DHIRUMAL'),
    'JAIRAM DHIRUMAL profile remains active'
  );

  // Verify NO details were overwritten on either of the 2 profiles
  check(
    keptHfc?.address === 'Shop-A/6 Custom Market Yard' &&
      keptHfc?.gstin === '27CUSTOMHFC1234Z' &&
      keptHfc?.bankName === 'Custom HDFC Branch' &&
      keptHfc?.termsAndConditions === 'Custom HFC terms line 1\nCustom HFC terms line 2' &&
      keptHfc?.logo === 'data:image/png;base64,CUSTOM_HFC_LOGO' &&
      keptHfc?.isDefault === true,
    'हरिकृपा फ्रूट कंपनी existing custom details (address, GSTIN, bank, terms, logo) preserved without overwrite'
  );

  check(
    keptJd?.address === 'Custom Shop A-6, Vijay Complex' &&
      keptJd?.mobile === '9826198261' &&
      keptJd?.gstin === '22CUSTOMJD0000A1' &&
      keptJd?.bankName === 'SBI Bhilai' &&
      keptJd?.termsAndConditions === 'Custom JD terms' &&
      keptJd?.logo === 'data:image/png;base64,CUSTOM_JD_LOGO',
    'JAIRAM DHIRUMAL existing custom details (address, mobile, GSTIN, bank, terms, logo) preserved without overwrite'
  );

  // Verify all other profiles were removed
  const forbiddenNames = ['Hari Kripa Fruits', 'ABC Fruits', 'XYZ Trading', 'Extra Legacy Company'];
  check(
    !migratedProfiles.some((p) => forbiddenNames.includes(p.name)),
    'All other Company Bill Profiles (cp2, cp3, cp4, extra) removed'
  );

  // Verify Customer Directory and transactions untouched
  const customersAfter = db.getCustomers();
  const salesAfter = db.getCreditSales();
  const receiptsAfter = db.getReceipts();
  check(
    customersAfter.length === 1 && customersAfter[0].id === 'cust-preserve-1',
    'Customer Directory records remain completely untouched'
  );
  check(
    salesAfter.length === 1 &&
      salesAfter[0].id === 'cs-preserve-1' &&
      receiptsAfter.length === 1 &&
      receiptsAfter[0].id === 'rec-preserve-1',
    'Customer transaction history remains completely untouched'
  );

  // Verify UI views & dropdowns only render the 2 profiles
  const profilesViewHtml = renderToStaticMarkup(React.createElement(CompanyBillProfilesView));
  check(
    profilesViewHtml.includes('HARIKRIPA FRUIT COMPANY') &&
      profilesViewHtml.includes('हरिकृपा फ्रूट कंपनी') &&
      profilesViewHtml.includes('JAIRAM DHIRUMAL') &&
      !forbiddenNames.some((n) => profilesViewHtml.includes(n)),
    'CompanyBillProfilesView renders strictly the two allowed profiles'
  );

  const dropdownViews: Array<{ name: string; el: React.ReactElement }> = [
    { name: 'CreateBillView', el: React.createElement(CreateBillView) },
    { name: 'GroupSaleView', el: React.createElement(GroupSaleView) },
    { name: 'CustomerLedgerView', el: React.createElement(CustomerLedgerView) },
    { name: 'SaleProceedsLedgerView', el: React.createElement(SaleProceedsLedgerView) },
    { name: 'CrateStatementView', el: React.createElement(CrateStatementView) },
    { name: 'ReportsView', el: React.createElement(ReportsView) },
  ];

  for (const view of dropdownViews) {
    const html = renderToStaticMarkup(view.el);
    const hasBoth =
      html.includes('HARIKRIPA FRUIT COMPANY') && html.includes('JAIRAM DHIRUMAL');
    const hasForbidden = forbiddenNames.some((n) => html.includes(n));
    check(
      hasBoth && !hasForbidden,
      `${view.name} profile dropdown contains strictly the two allowed profiles`
    );
  }

  // Verify fresh DB seed (initDb(true)) also produces strictly the 2 profiles
  initDb(true);
  const freshProfiles = db.getCompanyProfiles();
  check(
    freshProfiles.length === 2 &&
      freshProfiles[0].id === 'cp1' &&
      freshProfiles[0].hindiName === 'हरिकृपा फ्रूट कंपनी' &&
      freshProfiles[1].id === 'cp_jd' &&
      freshProfiles[1].name === 'JAIRAM DHIRUMAL',
    'Fresh database initialization seeds strictly the two profiles (हरिकृपा फ्रूट कंपनी & JAIRAM DHIRUMAL)'
  );

  console.log(`\n=== SUMMARY: ${passes} passed, ${failures} failed ===`);
  if (failures > 0) {
    process.exit(1);
  }
}

run();
