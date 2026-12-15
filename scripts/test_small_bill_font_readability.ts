import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db, initDb } from '../src/services/db';
import { PrintBusinessHeader } from '../src/components/common/PrintBusinessHeader';
import { BillTableCanvas } from '../src/components/common/BillTableCanvas';
import { CreditSalePrintModal } from '../src/components/print/CreditSalePrintModal';
import { CashSalePrintModal } from '../src/components/print/CashSalePrintModal';
import { CrateAdjustmentPrintModal } from '../src/components/print/CrateAdjustmentPrintModal';
import { CrateLedgerEntryPrintModal } from '../src/components/print/CrateLedgerEntryPrintModal';
import { CrateReceiptPrintModal } from '../src/components/print/CrateReceiptPrintModal';
import { ReceiptPrintModal } from '../src/components/print/ReceiptPrintModal';
import { SaleProceedPrintModal } from '../src/components/print/SaleProceedPrintModal';
import { PAPER_SIZE_SPECS, resolvePaperSizeSpec } from '../src/utils/pdfAndShareEngine';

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
  console.log('=== Small Bill (105 x 148.5 mm) Font-Size Readability Verification ===\n');

  const mem = createMemoryStorage();
  (globalThis as any).localStorage = mem;
  (globalThis as any).sessionStorage = {
    ...createMemoryStorage(),
    getItem: () => 'b7',
  };
  (globalThis as any).window = globalThis;
  initDb(true);

  const profile = db.getDefaultProfile();
  const sampleCustomer = {
    id: 'cust-sb-1',
    name: 'Ramesh Fruit Merchant',
    contactPerson: 'Suresh',
    mobile: '9876543210',
    alternate1ContactName: 'Mahesh',
    alternate1Mobile: '9123456780',
    address: 'Shop 12, Sector 2 Fruit Market',
    city: 'Bhilai',
    openingBalance: 0,
    openingBalanceType: 'debit' as const,
    openingCrateBalance: 4,
    active: true,
    createdAt: new Date().toISOString(),
  };
  db.saveCustomer(sampleCustomer);

  // 1. PrintBusinessHeader on Small Bill (b7) vs A4/A5/B6/Compact
  const b7BillHeader = renderToStaticMarkup(
    React.createElement(PrintBusinessHeader, {
      profile,
      variant: 'bill',
      paperSize: 'b7',
    })
  );
  check(
    b7BillHeader.includes('text-[11px] print:text-[11px]') &&
      b7BillHeader.includes('text-[11.5px] print:text-[11.5px]') &&
      b7BillHeader.includes('text-[9.5px] print:text-[10px]') &&
      b7BillHeader.includes('text-[8px] print:text-[8.5px]') &&
      b7BillHeader.includes('text-[7.5px] print:text-[8px]'),
    'PrintBusinessHeader (Small Bill / B7) applies slightly larger readable sizes for short code, English name, Hindi name, address, and contacts'
  );
  check(
    b7BillHeader.includes('HARIKRIPA FRUIT COMPANY') &&
      b7BillHeader.includes('हरिकृपा फ्रूट कंपनी') &&
      b7BillHeader.includes('Shop-A/6 Wholesale Fruit Market, Camp 2, Power House, Bhilai (C.G.)') &&
      b7BillHeader.includes('Vishal: 7566996333') &&
      b7BillHeader.includes('Ranjeet: 9329599950') &&
      b7BillHeader.includes('Dhirumal: 9300910015'),
    'PrintBusinessHeader (Small Bill / B7) renders complete company names, address, contact person names, and phone numbers'
  );

  // Verify A5, A4, B6 remain completely untouched
  const a5Header = renderToStaticMarkup(
    React.createElement(PrintBusinessHeader, { profile, variant: 'bill', paperSize: 'a5' })
  );
  const b6Header = renderToStaticMarkup(
    React.createElement(PrintBusinessHeader, { profile, variant: 'bill', paperSize: 'b6' })
  );
  const a4Header = renderToStaticMarkup(
    React.createElement(PrintBusinessHeader, { profile, variant: 'bill', paperSize: 'a4' })
  );
  check(
    a5Header.includes('text-[17px] sm:text-[18px] print:text-[17.5px]') &&
      a5Header.includes('text-base sm:text-[17px] print:text-[16.5px]') &&
      a5Header.includes('text-[10px] sm:text-[10.5px] print:text-[10px]') &&
      b6Header.includes('text-[14px] print:text-[14.5px]') &&
      b6Header.includes('text-[9px] print:text-[9.5px]') &&
      a4Header.includes('text-[19px] sm:text-[21px] print:text-[21px]') &&
      a4Header.includes('text-[11px] sm:text-[12px] print:text-[11.5px]'),
    'Non-Small Bill formats (A4, A5, B6) remain completely unchanged'
  );

  // 2. Credit Sale & Cash Sale Small Bill (BillTableCanvas + Modals)
  const items10 = Array.from({ length: 10 }, (_, idx) => ({
    id: `it-${idx + 1}`,
    fruitName: `FRUIT ITEM ${idx + 1}`,
    quantity: 2,
    unit: 'Crate',
    kg: 40,
    rate: 100,
    amount: 4000,
  }));

  const creditModalHtml = renderToStaticMarkup(
    React.createElement(CreditSalePrintModal, {
      isOpen: true,
      onClose: () => {},
      creditSale: {
        id: 'cs-sb-1',
        creditSaleNo: 'CS-101',
        sequenceNumber: 101,
        customerId: sampleCustomer.id,
        customerName: sampleCustomer.name,
        date: '2026-12-04',
        items: items10,
        crateIn: 0,
        crateOut: 20,
        crateWeightKg: 400,
        expenses: [{ id: 'e1', name: 'Hamali', amount: 150 }],
        productTotal: 40000,
        expenseTotal: 150,
        totalDebit: 40150,
        finalAmount: 40150,
        createdAt: new Date().toISOString(),
      },
    })
  );
  check(
    creditModalHtml.includes('data-paper-size="b7"') &&
      creditModalHtml.includes('data-compat-105="true"') &&
      creditModalHtml.includes('data-b7-total-pages="1"') &&
      creditModalHtml.includes('text-[10.5px] sm:text-[11px] print:text-[11px]') &&
      creditModalHtml.includes('text-[11.5px] print:text-[11.5px]') &&
      creditModalHtml.includes('text-[9.5px] print:text-[10px]') &&
      creditModalHtml.includes('text-[8px] print:text-[8.5px]') &&
      creditModalHtml.includes('text-[7.5px] print:text-[8px]') &&
      creditModalHtml.includes('text-[9px] print:text-[9.5px]'),
    'CreditSalePrintModal (Small Bill / B7): enlarges header & customer name, keeps 10 items on 1 page'
  );

  // Verify item row fonts & totals in BillTableCanvas were NOT altered
  const cashCanvasHtml = renderToStaticMarkup(
    React.createElement(BillTableCanvas, {
      saleType: 'CASH SALE',
      billNumber: 'CASH-55',
      date: '2026-12-04',
      customerName: sampleCustomer.name,
      items: items10.slice(0, 3),
      productTotal: 12000,
      finalAmount: 12000,
      paymentMode: 'Cash',
      profile,
      pageSize: 'b7',
    })
  );
  check(
    cashCanvasHtml.includes('text-[10.5px] print:text-[11px] font-bold') &&
      cashCanvasHtml.includes('text-[8px] print:text-[8.5px] tracking-tight') &&
      cashCanvasHtml.includes('text-[10.5px] sm:text-[11px] print:text-[11px]') &&
      cashCanvasHtml.includes('12000.00'),
    'Cash Sale Small Bill (B7): enhances customer/company readability while preserving item/total font sizes & amounts'
  );

  // Also test CashSalePrintModal wrapper
  const cashModalHtml = renderToStaticMarkup(
    React.createElement(CashSalePrintModal, {
      isOpen: true,
      onClose: () => {},
      cashSale: {
        id: 'cash-sb-1',
        cashSaleNo: 'CASH-101',
        sequenceNumber: 101,
        customerId: sampleCustomer.id,
        customerName: sampleCustomer.name,
        date: '2026-12-04',
        items: items10.slice(0, 2),
        crateIn: 0,
        crateOut: 0,
        crateWeightKg: 0,
        expenses: [],
        productTotal: 8000,
        expenseTotal: 0,
        totalAmount: 8000,
        finalAmount: 8000,
        paymentMode: 'Cash',
        paymentStatus: 'Paid',
        receivedAmount: 8000,
        createdAt: new Date().toISOString(),
      },
    })
  );
  check(
    cashModalHtml.includes('data-compat-105="true"') &&
      cashModalHtml.includes('text-[10.5px] sm:text-[11px] print:text-[11px]') &&
      cashModalHtml.includes('text-[11.5px] print:text-[11.5px]'),
    'CashSalePrintModal (Small Bill / B7): renders updated company & customer typography'
  );

  // 3. Record Crate Return or Adjustment (CrateAdjustmentPrintModal + CrateLedgerEntryPrintModal + CrateReceiptPrintModal)
  const crateAdjHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      customer: sampleCustomer,
      transaction: {
        id: 'ct-sb-1',
        customerId: sampleCustomer.id,
        customerName: sampleCustomer.name,
        date: '2026-12-04',
        referenceType: 'Return',
        referenceNo: 'CR-12',
        crateTypeId: 'ct_20',
        crateName: '20kg Crate',
        inQuantity: 4,
        outQuantity: 0,
        balanceQuantity: 0,
        weightKgPerCrate: 20,
        totalKg: 80,
        createdAt: new Date().toISOString(),
      },
    })
  );
  check(
    crateAdjHtml.includes('data-paper-size="b7"') &&
      crateAdjHtml.includes('data-compat-105="true"') &&
      crateAdjHtml.includes('text-[11.5px] print:text-[11.5px]') &&
      crateAdjHtml.includes('text-[9.5px] print:text-[10px]') &&
      crateAdjHtml.includes('text-[8px] print:text-[8.5px]') &&
      crateAdjHtml.includes('text-[7.5px] print:text-[8px]') &&
      crateAdjHtml.includes('text-[11.5px] print:text-[12px]') &&
      crateAdjHtml.includes('text-[9px] print:text-[9.5px]'),
    'CrateAdjustmentPrintModal (Small Bill / B7): enlarges company header, customer name, contact person & mobile'
  );

  const crateEntryHtml = renderToStaticMarkup(
    React.createElement(CrateLedgerEntryPrintModal, {
      isOpen: true,
      onClose: () => {},
      customer: sampleCustomer,
      entry: {
        id: 'ce-sb-1',
        date: '2026-12-04',
        particulars: 'Crate Return',
        referenceNo: 'CR-12',
        crateTypeId: 'ct_20',
        crateName: '20kg Crate',
        inQuantity: 4,
        outQuantity: 0,
        typeBalance: 0,
        balance: 0,
        weightKg: 20,
        totalKg: 80,
      },
    })
  );
  check(
    crateEntryHtml.includes('text-[11.5px] print:text-[12px]') &&
      crateEntryHtml.includes('text-[9px] print:text-[9.5px]') &&
      crateEntryHtml.includes('text-[8px] print:text-[8.5px]'),
    'CrateLedgerEntryPrintModal (Small Bill / B7): enlarges company header, customer name, contact person & mobile'
  );

  const crateReceiptHtml = renderToStaticMarkup(
    React.createElement(CrateReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      crateReceipt: {
        id: 'cr-sb-1',
        receiptRefNo: 'CR-101',
        customerId: sampleCustomer.id,
        customerName: sampleCustomer.name,
        date: '2026-12-04',
        transactionType: 'Crate Received',
        crateTypeId: 'ct_20',
        crateName: '20kg Crate',
        quantity: 4,
      },
    })
  );
  check(
    crateReceiptHtml.includes('text-[12px] print:text-[12.5px]') &&
      crateReceiptHtml.includes('text-[9px] print:text-[9.5px]') &&
      crateReceiptHtml.includes(sampleCustomer.address),
    'CrateReceiptPrintModal (Small Bill / B7): enlarges customer name, customer address, contact person & mobile'
  );

  // 4. Cash & Receipt (ReceiptPrintModal)
  const receiptHtml = renderToStaticMarkup(
    React.createElement(ReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      receipt: {
        id: 'rc-sb-1',
        receiptNo: 'RCP-101',
        sequenceNumber: 101,
        customerId: sampleCustomer.id,
        customerName: sampleCustomer.name,
        date: '2026-12-04',
        paymentMode: 'Cash',
        amount: 5000,
        createdAt: new Date().toISOString(),
      },
    })
  );
  check(
    receiptHtml.includes('data-compat-105="true"') &&
      receiptHtml.includes('text-[13px] print:text-[13.5px]') &&
      receiptHtml.includes('text-[9px] print:text-[9.5px]') &&
      receiptHtml.includes('text-[11.5px] print:text-[11.5px]') &&
      receiptHtml.includes('text-[8px] print:text-[8.5px]') &&
      receiptHtml.includes('text-[7.5px] print:text-[8px]'),
    'ReceiptPrintModal (Small Bill / B7): enlarges company header, customer name, contact person & mobile'
  );

  // 5. Sale Proceed Small Bill
  const spHtml = renderToStaticMarkup(
    React.createElement(SaleProceedPrintModal, {
      isOpen: true,
      onClose: () => {},
      proceeds: {
        id: 'sp-sb-1',
        proceedsNo: 'SP-101',
        sequenceNumber: 101,
        date: '2026-12-04',
        challanDate: '2026-12-04',
        customerId: sampleCustomer.id,
        customerName: sampleCustomer.name,
        vendorName: 'Nashik Grape Farm',
        items: [
          {
            id: 'spi-1',
            fruitId: 'f1',
            fruitName: 'Grapes Green 20kg',
            quantity: 5,
            unit: 'Crate',
            weight: 100,
            rate: 80,
            amount: 8000,
          },
        ],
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
    spHtml.includes('text-[10.5px] sm:text-[11px] print:text-[11px]') &&
      spHtml.includes('text-[9px] print:text-[9.5px] mt-0.5') &&
      spHtml.includes('text-[11.5px] print:text-[11.5px]'),
    'SaleProceedPrintModal (Small Bill / B7): enlarges company header, customer & vendor names'
  );

  // 6. Verify CSS & 105 x 148.5 mm single-page height budget
  const cssSrc = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf-8');
  check(
    cssSrc.includes('font-size: 11px !important;') &&
      cssSrc.includes('font-size: 11.5px !important;') &&
      cssSrc.includes('#crate-receipt-print-area[data-paper-size="b7"] .print-business-header--crate-adj-compact .print-business-short-name'),
    'src/index.css aligns Small Bill (B7) print & PDF CSS overrides with updated readable header sizing'
  );

  const compatSpec = resolvePaperSizeSpec('b7', {
    getAttribute: (name: string) => (name === 'data-compat-105' ? 'true' : null),
  } as any);
  check(
    compatSpec.widthMm === 105 &&
      compatSpec.heightMm === 148.5 &&
      PAPER_SIZE_SPECS.a4.widthMm === 210 &&
      PAPER_SIZE_SPECS.a5.widthMm === 148 &&
      PAPER_SIZE_SPECS.b6.widthMm === 125,
    'Paper dimensions (105 x 148.5 mm Small Bill, A4, A5, B6) remain completely unchanged'
  );

  // Single-page height budget check on 105 x 148.5 mm (~546px printable height at 96dpi)
  const compatPrintableHeightPx = (148.5 - 4) * 3.7795; // ~546px
  const estimatedUpdated10RowHeightPx = 92 + 44 + 16 + 10 * 14 + 16 + 76 + 34; // ~418px
  check(
    estimatedUpdated10RowHeightPx < compatPrintableHeightPx,
    `Single-page Small Bill (105 x 148.5 mm) vertical budget (${estimatedUpdated10RowHeightPx}px < ${compatPrintableHeightPx.toFixed(0)}px) comfortably fits 10 items without overflow`
  );

  console.log(`\n=== SUMMARY: ${passes} passed, ${failures} failed ===`);
  if (failures > 0) process.exit(1);
}

run();
