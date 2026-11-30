import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { ChooseBillPrintFormatModal } from '../src/components/common/ChooseBillPrintFormatModal';
import { CashSalePrintModal } from '../src/components/print/CashSalePrintModal';
import { CreditSalePrintModal } from '../src/components/print/CreditSalePrintModal';
import { SaleProceedPrintModal } from '../src/components/print/SaleProceedPrintModal';
import { ReceiptPrintModal } from '../src/components/print/ReceiptPrintModal';
import { CrateReceiptPrintModal } from '../src/components/print/CrateReceiptPrintModal';
import { CrateAdjustmentPrintModal } from '../src/components/print/CrateAdjustmentPrintModal';
import {
  PAPER_SIZE_SPECS,
  getLastSelectedPaperSize,
  saveLastSelectedPaperSize,
  resolvePaperSizeSpec,
} from '../src/utils/pdfAndShareEngine';
import {
  CashSale,
  CrateTransaction,
  CreditSale,
  Receipt,
  SaleProceeds,
} from '../src/types';

const FORBIDDEN_DESCRIPTIONS = [
  'Designed for fruit mandi & wholesale billing. Compact layout with minimal unnecessary whitespace, keeping all line items, rates, crates, and totals crisp.',
  'Compact portrait bill format (105 × 148.5 mm). Suitable for small wholesale bills and compact records.',
  'ISO B6 standard. Small-format invoices where the printer supports this size, maintaining readable text without content clipping.',
  'Standard A5 dimensions (half of A4). Suitable for smaller invoices, half-sheet printing, and reduced paper consumption.',
  'Standard office & filing paper size. Full-page width with professional margins, suitable for all laser and inkjet office printers.',
];

function assertNoForbiddenStrings(htmlOrSource: string, label: string) {
  for (const desc of FORBIDDEN_DESCRIPTIONS) {
    assert(!htmlOrSource.includes(desc), `${label} must NOT contain "${desc}"`);
  }
}

function runTests() {
  let passed = 0;
  const check = (cond: boolean, label: string) => {
    assert(cond, `FAILED: ${label}`);
    console.log(`PASS: ${label}`);
    passed++;
  };

  // 1. Check ChooseBillPrintFormatModal (compat B7 mode & standard mode)
  const compatModalHtml = renderToStaticMarkup(
    React.createElement(ChooseBillPrintFormatModal, {
      isOpen: true,
      onClose: () => {},
      documentTitle: 'Credit Sale Bill CS-101',
      elementId: 'mandi-print-area',
      filename: 'CS-101',
      defaultSize: 'a5',
      useCompatB7: true,
      optionLabelOverrides: { b7: 'Small Bill', a5: 'A5 Medium Bill' },
    })
  );
  assertNoForbiddenStrings(compatModalHtml, 'ChooseBillPrintFormatModal (compat)');
  check(
    !compatModalHtml.includes('Compact (Mandi)') &&
      !compatModalHtml.includes('>B7<') &&
      !compatModalHtml.includes('>A5<'),
    'ChooseBillPrintFormatModal (compat) removes Compact (Mandi) and raw B7/A5 labels'
  );
  check(
    compatModalHtml.includes('>Small Bill<') &&
      compatModalHtml.includes('105 × 148.5 mm') &&
      compatModalHtml.includes('>B6<') &&
      compatModalHtml.includes('125 × 176 mm') &&
      compatModalHtml.includes('>A5 Medium Bill<') &&
      compatModalHtml.includes('148 × 210 mm') &&
      compatModalHtml.includes('>A4 Standard<') &&
      compatModalHtml.includes('210 × 297 mm'),
    'ChooseBillPrintFormatModal (compat) shows Small Bill (105 × 148.5 mm), B6, A5 Medium Bill, and A4 Standard'
  );

  const standardModalHtml = renderToStaticMarkup(
    React.createElement(ChooseBillPrintFormatModal, {
      isOpen: true,
      onClose: () => {},
      documentTitle: 'Payment Receipt RCP-101',
      elementId: 'receipt-print-area',
      filename: 'RCP-101',
      defaultSize: 'a5',
      useCompatB7: false,
    })
  );
  assertNoForbiddenStrings(standardModalHtml, 'ChooseBillPrintFormatModal (standard)');
  check(
    !standardModalHtml.includes('Compact (Mandi)') &&
      standardModalHtml.includes('>Small Bill<') &&
      standardModalHtml.includes('88 × 125 mm') &&
      standardModalHtml.includes('>B6<') &&
      standardModalHtml.includes('>A5 Medium Bill<') &&
      standardModalHtml.includes('>A4 Standard<'),
    'ChooseBillPrintFormatModal (standard) displays Small Bill (88 × 125 mm), B6, A5 Medium Bill, and A4 Standard'
  );

  // 2. Check all account print modals
  const cashSale: CashSale = {
    id: 'cs-rem-1',
    cashSaleNo: 'CASH-101',
    sequenceNumber: 101,
    date: '2026-06-10',
    customerName: 'Cash Buyer',
    items: [
      { id: 'i1', fruitId: 'f1', fruitName: 'Apple', quantity: 2, unit: 'Crate', rate: 1000, amount: 2000 },
    ],
    productTotal: 2000,
    expenses: [],
    expenseTotal: 0,
    totalAmount: 2000,
    finalAmount: 2000,
    paymentMode: 'Cash',
    paymentStatus: 'Paid',
    receivedAmount: 2000,
    crateOut: 2,
    crateIn: 0,
    crateWeightKg: 20,
    createdAt: '2026-06-10T10:00:00.000Z',
  };
  const cashHtml = renderToStaticMarkup(
    React.createElement(CashSalePrintModal, { isOpen: true, onClose: () => {}, cashSale })
  );
  assertNoForbiddenStrings(cashHtml, 'CashSalePrintModal');
  check(
    cashHtml.includes('>Small Bill</button>') &&
      cashHtml.includes('>B6</button>') &&
      cashHtml.includes('>A5 Medium Bill</button>') &&
      cashHtml.includes('>A4</button>') &&
      !cashHtml.includes('>B7</button>') &&
      !cashHtml.includes('>A5</button>') &&
      !cashHtml.includes('>Compact</button>'),
    'CashSalePrintModal renders Small Bill, B6, A5 Medium Bill, A4 buttons'
  );

  const creditSale: CreditSale = {
    id: 'cr-rem-1',
    creditSaleNo: 'CS-202',
    sequenceNumber: 202,
    date: '2026-06-10',
    customerId: db.getCustomers()[0]?.id || 'c1',
    customerName: db.getCustomers()[0]?.name || 'Test Customer',
    items: [
      { id: 'i2', fruitId: 'f1', fruitName: 'Mango', quantity: 3, unit: 'Crate', rate: 800, amount: 2400 },
    ],
    productTotal: 2400,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 2400,
    finalAmount: 2400,
    crateOut: 3,
    crateIn: 0,
    crateWeightKg: 20,
    createdAt: '2026-06-10T10:00:00.000Z',
  };
  const creditHtml = renderToStaticMarkup(
    React.createElement(CreditSalePrintModal, { isOpen: true, onClose: () => {}, creditSale })
  );
  assertNoForbiddenStrings(creditHtml, 'CreditSalePrintModal');
  check(
    creditHtml.includes('>Small Bill</button>') &&
      creditHtml.includes('>B6</button>') &&
      creditHtml.includes('>A5 Medium Bill</button>') &&
      creditHtml.includes('>A4</button>') &&
      !creditHtml.includes('>B7</button>') &&
      !creditHtml.includes('>A5</button>') &&
      !creditHtml.includes('>Compact</button>'),
    'CreditSalePrintModal renders Small Bill, B6, A5 Medium Bill, A4 buttons'
  );

  const proceeds: SaleProceeds = {
    id: 'sp-rem-1',
    proceedsNo: 'SP-303',
    sequenceNumber: 303,
    date: '2026-06-10',
    challanDate: '2026-06-10',
    vendorId: db.getVendors()[0]?.id || 'v1',
    vendorName: db.getVendors()[0]?.name || 'Test Consignor',
    items: [
      { id: 'i3', fruitId: 'f1', fruitName: 'Banana', quantity: 5, unit: 'Crate', kg: 100, weight: 100, rate: 40, amount: 4000 },
    ],
    quantity: 5,
    unit: 'Crate',
    kg: 100,
    weight: 100,
    rate: 40,
    amount: 4000,
    expenses: [],
    totalExpense: 0,
    netAmount: 4000,
    difference: 0,
    createdAt: '2026-06-10T10:00:00.000Z',
  };
  const spHtml = renderToStaticMarkup(
    React.createElement(SaleProceedPrintModal, { isOpen: true, onClose: () => {}, proceeds })
  );
  assertNoForbiddenStrings(spHtml, 'SaleProceedPrintModal');
  check(
    spHtml.includes('>Small Bill</button>') &&
      spHtml.includes('>B6</button>') &&
      spHtml.includes('>A5 Medium Bill</button>') &&
      spHtml.includes('>A4</button>') &&
      !spHtml.includes('>B7</button>') &&
      !spHtml.includes('>A5</button>') &&
      !spHtml.includes('>Compact</button>'),
    'SaleProceedPrintModal renders Small Bill, B6, A5 Medium Bill, A4 buttons'
  );

  const receipt: Receipt = {
    id: 'rc-rem-1',
    receiptNo: 'RCP-404',
    sequenceNumber: 404,
    date: '2026-06-10',
    customerId: db.getCustomers()[0]?.id || 'c1',
    customerName: db.getCustomers()[0]?.name || 'Test Customer',
    amount: 1500,
    paymentMode: 'Cash',
    createdAt: '2026-06-10T10:00:00.000Z',
  };
  const receiptHtml = renderToStaticMarkup(
    React.createElement(ReceiptPrintModal, { isOpen: true, onClose: () => {}, receipt })
  );
  assertNoForbiddenStrings(receiptHtml, 'ReceiptPrintModal');
  check(
    receiptHtml.includes('>Small Bill</button>') &&
      receiptHtml.includes('>B6</button>') &&
      receiptHtml.includes('>A5 Medium Bill</button>') &&
      receiptHtml.includes('>A4</button>') &&
      !receiptHtml.includes('>B7</button>') &&
      !receiptHtml.includes('>A5</button>') &&
      !receiptHtml.includes('>Compact</button>'),
    'ReceiptPrintModal renders Small Bill, B6, A5 Medium Bill, A4 buttons'
  );

  const crateReceiptHtml = renderToStaticMarkup(
    React.createElement(CrateReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      crateReceipt: {
        id: 'cr-rc-1',
        customerId: db.getCustomers()[0]?.id || 'c1',
        customerName: db.getCustomers()[0]?.name || 'Test Customer',
        date: '2026-06-10',
        transactionType: 'Crate Received',
        crateTypeId: 'ct_20',
        crateName: '20kg Crate',
        quantity: 4,
      },
    })
  );
  assertNoForbiddenStrings(crateReceiptHtml, 'CrateReceiptPrintModal');
  check(
    crateReceiptHtml.includes('>Small Bill</button>') &&
      crateReceiptHtml.includes('>B6</button>') &&
      crateReceiptHtml.includes('>A5 Medium Bill</button>') &&
      crateReceiptHtml.includes('>A4</button>') &&
      !crateReceiptHtml.includes('>B7</button>') &&
      !crateReceiptHtml.includes('>A5</button>') &&
      !crateReceiptHtml.includes('>Compact</button>'),
    'CrateReceiptPrintModal renders Small Bill, B6, A5 Medium Bill, A4 buttons'
  );

  const crateTx: CrateTransaction = {
    id: 'ct-rem-1',
    customerId: db.getCustomers()[0]?.id || 'c1',
    customerName: db.getCustomers()[0]?.name || 'Test Customer',
    date: '2026-06-10',
    referenceType: 'Return',
    referenceNo: 'CR-505',
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    inQuantity: 3,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 20,
    totalKg: 60,
    notes: 'Returned',
    createdAt: '2026-06-10T10:00:00.000Z',
  };
  const crateAdjHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, { isOpen: true, onClose: () => {}, transaction: crateTx })
  );
  assertNoForbiddenStrings(crateAdjHtml, 'CrateAdjustmentPrintModal');
  check(
    crateAdjHtml.includes('>Small Bill</button>') &&
      crateAdjHtml.includes('>B6</button>') &&
      crateAdjHtml.includes('>A5 Medium Bill</button>') &&
      crateAdjHtml.includes('>A4</button>') &&
      !crateAdjHtml.includes('>B7</button>') &&
      !crateAdjHtml.includes('>A5</button>') &&
      !crateAdjHtml.includes('>Compact</button>'),
    'CrateAdjustmentPrintModal renders Small Bill, B6, A5 Medium Bill, A4 buttons'
  );

  // 3. Verify sessionStorage fallback when 'compact' was previously saved
  const mockStore = new Map<string, string>();
  (globalThis as any).window = globalThis;
  (globalThis as any).sessionStorage = {
    getItem: (k: string) => (mockStore.has(k) ? mockStore.get(k)! : null),
    setItem: (k: string, v: string) => mockStore.set(k, String(v)),
    removeItem: (k: string) => mockStore.delete(k),
  };
  mockStore.set('hari_kripa_last_paper_size', 'compact');
  check(
    getLastSelectedPaperSize('a5') === 'a5' && getLastSelectedPaperSize('a4') === 'a4',
    'getLastSelectedPaperSize safely falls back from legacy compact to defaultSize'
  );
  saveLastSelectedPaperSize('compact');
  check(
    mockStore.get('hari_kripa_last_paper_size') === 'a5',
    'saveLastSelectedPaperSize never persists compact'
  );

  // 4. Verify PAPER_SIZE_SPECS & resolvePaperSizeSpec dimensions preserved & names updated
  check(
    PAPER_SIZE_SPECS.b7.name === 'Small Bill' &&
      PAPER_SIZE_SPECS.b7.widthMm === 88 &&
      PAPER_SIZE_SPECS.b7.heightMm === 125 &&
      PAPER_SIZE_SPECS.b6.name === 'B6' &&
      PAPER_SIZE_SPECS.b6.widthMm === 125 &&
      PAPER_SIZE_SPECS.b6.heightMm === 176 &&
      PAPER_SIZE_SPECS.a5.name === 'A5 Medium Bill' &&
      PAPER_SIZE_SPECS.a5.widthMm === 148 &&
      PAPER_SIZE_SPECS.a5.heightMm === 210 &&
      PAPER_SIZE_SPECS.a4.name === 'A4 Standard' &&
      PAPER_SIZE_SPECS.a4.widthMm === 210 &&
      PAPER_SIZE_SPECS.a4.heightMm === 297,
    'B7->Small Bill and A5->A5 Medium Bill labels updated while all paper dimensions & B6/A4 names remain untouched'
  );

  const compatElMock = {
    getAttribute: (name: string) => (name === 'data-compat-105' ? 'true' : null),
  } as unknown as HTMLElement;
  const resolvedCompatB7 = resolvePaperSizeSpec('b7', compatElMock);
  check(
    resolvedCompatB7.name === 'Small Bill' &&
      resolvedCompatB7.widthMm === 105 &&
      resolvedCompatB7.heightMm === 148.5 &&
      resolvedCompatB7.description === '',
    'resolvePaperSizeSpec preserves 105 × 148.5 mm B7 dimensions with Small Bill label and no description'
  );

  // 5. Source scan across all src/ files (excluding index.css)
  const srcFiles = [
    'src/utils/pdfAndShareEngine.ts',
    'src/components/common/ChooseBillPrintFormatModal.tsx',
    'src/components/print/CashSalePrintModal.tsx',
    'src/components/print/CreditSalePrintModal.tsx',
    'src/components/print/SaleProceedPrintModal.tsx',
    'src/components/print/ReceiptPrintModal.tsx',
    'src/components/print/CrateReceiptPrintModal.tsx',
    'src/components/print/CrateAdjustmentPrintModal.tsx',
    'src/components/billing/CreateBillView.tsx',
    'src/components/billing/BillHistoryView.tsx',
  ];
  for (const relPath of srcFiles) {
    const content = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
    assertNoForbiddenStrings(content, relPath);
  }
  check(true, 'All print/billing source files remain clean of the 5 removed descriptions');

  console.log(`\nALL ${passed} TESTS PASSED!`);
}

runTests();
