import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db, initDb } from '../src/services/db';
import { PrintBusinessHeader } from '../src/components/common/PrintBusinessHeader';
import { BillTableCanvas } from '../src/components/common/BillTableCanvas';
import { CreditSalePrintModal } from '../src/components/print/CreditSalePrintModal';
import { CashSalePrintModal } from '../src/components/print/CashSalePrintModal';
import { SaleProceedPrintModal } from '../src/components/print/SaleProceedPrintModal';
import { ReceiptPrintModal } from '../src/components/print/ReceiptPrintModal';
import { CrateReceiptPrintModal } from '../src/components/print/CrateReceiptPrintModal';
import { CrateLedgerEntryPrintModal } from '../src/components/print/CrateLedgerEntryPrintModal';
import { formatCompanySignature } from '../src/utils/formatters';
import { BillPaperSize } from '../src/utils/pdfAndShareEngine';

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

function createMemoryLocalStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
}

async function run() {
  console.log('=== Default Billing Profile Company Rename Verification ===\n');

  // 1. Fresh DB state
  (globalThis as any).localStorage = createMemoryLocalStorage();
  initDb(true);

  const defaultProfile = db.getDefaultProfile();
  check(defaultProfile.id === 'cp1' && defaultProfile.isDefault === true, 'Default Billing Profile is cp1');
  check(
    defaultProfile.name === 'HARIKRIPA FRUIT COMPANY',
    'Default profile English name is HARIKRIPA FRUIT COMPANY',
    defaultProfile.name
  );
  check(
    defaultProfile.tradeName === 'HARIKRIPA FRUIT COMPANY',
    'Default profile tradeName is HARIKRIPA FRUIT COMPANY',
    defaultProfile.tradeName
  );
  check(
    defaultProfile.hindiName === 'हरिकृपा फ्रूट कंपनी',
    'Default profile Hindi name is हरिकृपा फ्रूट कंपनी',
    defaultProfile.hindiName
  );
  check(
    defaultProfile.signatureTitle === 'FOR, HARIKRIPA FRUIT COMPANY',
    'Default profile signatureTitle is FOR, HARIKRIPA FRUIT COMPANY',
    defaultProfile.signatureTitle
  );
  check(
    defaultProfile.footerText === 'Thank you for your business with HARIKRIPA FRUIT COMPANY!',
    'Default profile footerText updated consistently',
    defaultProfile.footerText
  );

  // Verify address, contact numbers, logo, GST, and other fields remain unchanged
  check(
    defaultProfile.address === 'Shop-A/6 Wholesale Fruit Market, Camp 2, Power House' &&
      defaultProfile.city === 'Bhilai (C.G.)' &&
      defaultProfile.mobile === '7566996333' &&
      defaultProfile.primaryContactName === 'Vishal' &&
      defaultProfile.alternate1ContactName === 'Ranjeet' &&
      defaultProfile.alternate1Mobile === '9329599950' &&
      defaultProfile.alternate2ContactName === 'Dhirumal' &&
      defaultProfile.alternate2Mobile === '9300910015' &&
      defaultProfile.gstin === '27AABCH1234F1Z5' &&
      defaultProfile.pan === 'AABCH1234F' &&
      defaultProfile.aadhaarNo === '2345 6789 0123' &&
      defaultProfile.logo === '/assets/hfc_circle_logo.png' &&
      defaultProfile.shortCode === 'HFC',
    'Address, contact numbers, logo, shortCode, and GST/PAN/Aadhaar details are untouched'
  );

  // Verify other billing profiles remain untouched
  const allProfiles = db.getCompanyProfiles();
  const jdProfile = allProfiles.find((p) => p.id === 'cp_jd');
  const cp2Profile = allProfiles.find((p) => p.id === 'cp2');
  const cp3Profile = allProfiles.find((p) => p.id === 'cp3');
  check(
    jdProfile?.name === 'JAIRAM DHIRUMAL' && jdProfile?.hindiName === 'जय राम घीशूमल',
    'cp_jd billing profile is untouched'
  );
  check(
    cp2Profile?.name === 'Hari Kripa Fruits' && cp2Profile?.hindiName === 'हरि कृपा फ्रूट्स',
    'cp2 billing profile is untouched'
  );
  check(
    cp3Profile?.name === 'ABC Fruits' && cp3Profile?.tradeName === 'ABC Commission Agent & Traders',
    'cp3 billing profile is untouched'
  );

  // 2. Verify persistence migration on pre-existing saved localStorage profiles
  const legacySeed = allProfiles.map((p) =>
    p.id === 'cp1'
      ? {
          ...p,
          name: 'HariKripa Fruit Company',
          tradeName: 'HariKripa Fruit Company',
          hindiName: 'श्री हरि कृपा',
          signatureTitle: 'FOR, HariKripa Fruit Company',
          footerText: 'Thank you for your business with HariKripa Fruit Company!',
        }
      : p
  );
  localStorage.setItem('hk_erp_company_profiles', JSON.stringify(legacySeed));
  initDb(false);
  const migratedFromInit = db.getDefaultProfile();
  check(
    migratedFromInit.name === 'HARIKRIPA FRUIT COMPANY' &&
      migratedFromInit.tradeName === 'HARIKRIPA FRUIT COMPANY' &&
      migratedFromInit.hindiName === 'हरिकृपा फ्रूट कंपनी',
    'Existing persisted legacy cp1 migrates automatically on initDb()'
  );
  const rawSavedProfiles = JSON.parse(localStorage.getItem('hk_erp_company_profiles') || '[]');
  const rawCp1 = rawSavedProfiles.find((p: any) => p.id === 'cp1');
  check(
    rawCp1?.name === 'HARIKRIPA FRUIT COMPANY' &&
      rawCp1?.hindiName === 'हरिकृपा फ्रूट कंपनी',
    'Migrated Default Billing Profile is saved and persisted back to localStorage'
  );

  // 3. Signature helper check
  check(
    formatCompanySignature(migratedFromInit) === 'FOR, HARIKRIPA FRUIT COMPANY',
    'formatCompanySignature returns FOR, HARIKRIPA FRUIT COMPANY'
  );
  check(
    formatCompanySignature(null) === 'FOR, HARIKRIPA FRUIT COMPANY',
    'formatCompanySignature fallback returns FOR, HARIKRIPA FRUIT COMPANY'
  );

  // 4. PrintBusinessHeader & BillTableCanvas across paper sizes
  const sizes: BillPaperSize[] = ['b7', 'b6', 'a5', 'compact', 'a4'];
  for (const size of sizes) {
    const headerHtml = renderToStaticMarkup(
      React.createElement(PrintBusinessHeader, {
        profile: migratedFromInit,
        variant: 'bill',
        paperSize: size,
      })
    );
    check(
      headerHtml.includes('>HARIKRIPA FRUIT COMPANY<') &&
        headerHtml.includes('>हरिकृपा फ्रूट कंपनी<') &&
        !headerHtml.includes('श्री हरि कृपा'),
      `PrintBusinessHeader (bill, ${size.toUpperCase()}) displays updated English and Hindi names`
    );
  }

  for (const variant of ['ledger', 'ledger-centered'] as const) {
    const ledgerHeaderHtml = renderToStaticMarkup(
      React.createElement(PrintBusinessHeader, {
        profile: migratedFromInit,
        variant,
        paperSize: 'a4',
      })
    );
    check(
      ledgerHeaderHtml.includes('HARIKRIPA FRUIT COMPANY') &&
        ledgerHeaderHtml.includes('हरिकृपा फ्रूट कंपनी'),
      `PrintBusinessHeader (${variant}) displays updated English and Hindi names`
    );
  }

  const canvasHtml = renderToStaticMarkup(
    React.createElement(BillTableCanvas, {
      saleType: 'CREDIT SALE',
      billNumber: 'CS-101',
      date: '2026-12-03',
      customerName: 'Test Customer',
      items: [
        {
          id: 'i1',
          fruitName: 'Apple',
          quantity: 5,
          unit: 'Crate',
          kg: 100,
          rate: 50,
          amount: 5000,
        },
      ],
      profile: migratedFromInit,
      pageSize: 'a5',
    })
  );
  check(
    canvasHtml.includes('HARIKRIPA FRUIT COMPANY') &&
      canvasHtml.includes('हरिकृपा फ्रूट कंपनी') &&
      canvasHtml.includes('FOR, HARIKRIPA FRUIT COMPANY'),
    'BillTableCanvas renders updated company names and signature'
  );

  // 5. Print Previews across modules
  const creditHtml = renderToStaticMarkup(
    React.createElement(CreditSalePrintModal, {
      isOpen: true,
      onClose: () => {},
      creditSale: {
        id: 'cs-1',
        creditSaleNo: 'CS-1',
        sequenceNumber: 1,
        customerId: 'c1',
        customerName: 'Ramesh Traders',
        date: '2026-12-03',
        items: [{ id: 'i1', fruitName: 'Mango', quantity: 2, unit: 'Crate', kg: 40, rate: 100, amount: 4000 }],
        crateIn: 0,
        crateOut: 2,
        crateWeightKg: 40,
        expenses: [],
        productTotal: 4000,
        expenseTotal: 0,
        totalDebit: 4000,
        finalAmount: 4000,
        createdAt: new Date().toISOString(),
      },
    })
  );
  check(
    creditHtml.includes('HARIKRIPA FRUIT COMPANY') &&
      creditHtml.includes('हरिकृपा फ्रूट कंपनी') &&
      creditHtml.includes('FOR, HARIKRIPA FRUIT COMPANY'),
    'CreditSalePrintModal renders updated Default Billing Profile names'
  );

  const cashHtml = renderToStaticMarkup(
    React.createElement(CashSalePrintModal, {
      isOpen: true,
      onClose: () => {},
      cashSale: {
        id: 'cash-1',
        cashSaleNo: 'CASH-1',
        sequenceNumber: 1,
        customerName: 'Walk-in Buyer',
        date: '2026-12-03',
        items: [{ id: 'i1', fruitName: 'Mango', quantity: 1, unit: 'Crate', kg: 20, rate: 100, amount: 2000 }],
        crateIn: 0,
        crateOut: 0,
        crateWeightKg: 0,
        expenses: [],
        productTotal: 2000,
        expenseTotal: 0,
        totalAmount: 2000,
        finalAmount: 2000,
        paymentMode: 'Cash',
        paymentStatus: 'Paid',
        receivedAmount: 2000,
        createdAt: new Date().toISOString(),
      },
    })
  );
  check(
    cashHtml.includes('HARIKRIPA FRUIT COMPANY') &&
      cashHtml.includes('हरिकृपा फ्रूट कंपनी') &&
      cashHtml.includes('FOR, HARIKRIPA FRUIT COMPANY'),
    'CashSalePrintModal renders updated Default Billing Profile names'
  );

  const spHtml = renderToStaticMarkup(
    React.createElement(SaleProceedPrintModal, {
      isOpen: true,
      onClose: () => {},
      proceeds: {
        id: 'sp-1',
        proceedsNo: 'SP-1',
        sequenceNumber: 1,
        date: '2026-12-03',
        challanDate: '2026-12-03',
        vendorName: 'Nashik Farms',
        items: [{ id: 'i1', fruitId: 'f1', fruitName: 'Grapes', quantity: 5, unit: 'Crate', weight: 100, rate: 80, amount: 8000 }],
        quantity: 5,
        unit: 'Crate',
        rate: 80,
        amount: 8000,
        expenses: [],
        totalExpense: 0,
        netAmount: 8000,
        difference: 0,
        createdAt: new Date().toISOString(),
      },
    })
  );
  check(
    spHtml.includes('HARIKRIPA FRUIT COMPANY') &&
      spHtml.includes('हरिकृपा फ्रूट कंपनी') &&
      spHtml.includes('FOR, HARIKRIPA FRUIT COMPANY'),
    'SaleProceedPrintModal renders updated Default Billing Profile names'
  );

  const receiptHtml = renderToStaticMarkup(
    React.createElement(ReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      receipt: {
        id: 'r-1',
        receiptNo: 'RCP-1',
        sequenceNumber: 1,
        date: '2026-12-03',
        customerId: 'c1',
        customerName: 'Ramesh Traders',
        amount: 2500,
        paymentMode: 'Cash',
        createdAt: new Date().toISOString(),
      },
    })
  );
  check(
    receiptHtml.includes('HARIKRIPA FRUIT COMPANY') &&
      receiptHtml.includes('हरिकृपा फ्रूट कंपनी') &&
      receiptHtml.includes('FOR, HARIKRIPA FRUIT COMPANY'),
    'ReceiptPrintModal renders updated Default Billing Profile names'
  );

  const crateReceiptHtml = renderToStaticMarkup(
    React.createElement(CrateReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      crateReceipt: {
        id: 'cr-1',
        receiptRefNo: 'CR-1',
        customerId: 'c1',
        customerName: 'Ramesh Traders',
        date: '2026-12-03',
        transactionType: 'Crate Received',
        crateTypeId: 'ct_20',
        crateName: '20kg',
        quantity: 5,
      },
    })
  );
  check(
    crateReceiptHtml.includes('HARIKRIPA FRUIT COMPANY') &&
      crateReceiptHtml.includes('हरिकृपा फ्रूट कंपनी') &&
      crateReceiptHtml.includes('FOR, HARIKRIPA FRUIT COMPANY'),
    'CrateReceiptPrintModal renders updated Default Billing Profile names'
  );

  const crateEntryHtml = renderToStaticMarkup(
    React.createElement(CrateLedgerEntryPrintModal, {
      isOpen: true,
      onClose: () => {},
      customer: {
        id: 'c1',
        name: 'Ramesh Traders',
        mobile: '9999999999',
        openingBalance: 0,
        openingBalanceType: 'debit',
        openingCrateBalance: 5,
        active: true,
        createdAt: new Date().toISOString(),
      },
      entry: {
        id: 'ct-1',
        date: '2026-12-03',
        particulars: 'Crate Return',
        referenceNo: 'CR-1',
        crateTypeId: 'ct_20',
        crateName: '20kg',
        outQuantity: 0,
        inQuantity: 5,
        typeBalance: 5,
        balance: 5,
        weightKg: 20,
        totalKg: 100,
      },
    })
  );
  check(
    crateEntryHtml.includes('HARIKRIPA FRUIT COMPANY') &&
      crateEntryHtml.includes('हरिकृपा फ्रूट कंपनी'),
    'CrateLedgerEntryPrintModal renders updated Default Billing Profile names'
  );

  console.log(`\n=== SUMMARY: ${passes} passed, ${failures} failed ===`);
  if (failures > 0) {
    process.exit(1);
  }
}

run();
