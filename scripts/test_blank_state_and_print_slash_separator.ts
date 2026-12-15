import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getTodayIso } from '../src/utils/formatters';
import { getCustomerLedger, getSaleProceedsLedger } from '../src/services/accounting';
import { CompanyBillProfilesView } from '../src/components/billing/CompanyBillProfilesView';
import { PrintBusinessHeader } from '../src/components/common/PrintBusinessHeader';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { SaleProceedsLedgerView } from '../src/components/accounts/SaleProceedsLedgerView';
import { CrateStatementView } from '../src/components/accounts/CrateStatementView';
import { CreditSalePrintModal } from '../src/components/print/CreditSalePrintModal';
import { CashSalePrintModal } from '../src/components/print/CashSalePrintModal';
import { SaleProceedPrintModal } from '../src/components/print/SaleProceedPrintModal';
import { ReceiptPrintModal } from '../src/components/print/ReceiptPrintModal';
import { CrateReceiptPrintModal } from '../src/components/print/CrateReceiptPrintModal';
import { CrateAdjustmentPrintModal } from '../src/components/print/CrateAdjustmentPrintModal';
import { CrateLedgerEntryPrintModal } from '../src/components/print/CrateLedgerEntryPrintModal';
import { GroupSaleView } from '../src/components/billing/GroupSaleView';

let passed = 0;
function check(cond: boolean, label: string) {
  assert(cond, `FAILED: ${label}`);
  console.log(`PASS: ${label}`);
  passed++;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function run() {
  console.log('=== VERIFYING BLANK BILLING PROFILE STATE & SLASH (/) SEPARATOR IN ALL PRINT OUTPUTS ===\n');
  const todayIso = getTodayIso();

  // ---------------------------------------------------------------------------
  // 1. Add New Billing Profile – State Default is completely blank
  // ---------------------------------------------------------------------------
  const profileViewSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/billing/CompanyBillProfilesView.tsx'),
    'utf-8'
  );
  check(
    profileViewSrc.includes("const [state, setState] = useState('')") &&
      profileViewSrc.includes("setState('')") &&
      !profileViewSrc.includes("useState('Maharashtra')") &&
      !profileViewSrc.includes("setState('Maharashtra')") &&
      !profileViewSrc.includes('placeholder="e.g. Maharashtra"'),
    'Add New Billing Profile initializes State to blank with no Maharashtra default or placeholder'
  );

  const blankProfId = 'comp-blank-state-check';
  const manualProfId = 'comp-manual-state-check';
  try {
    db.saveCompanyProfile({
      id: blankProfId,
      name: 'Blank State Co',
      address: 'Shop 10 Fruit Market',
      city: 'Raipur',
      state: '',
      pincode: '492001',
      mobile: '9000000010',
      isDefault: false,
      createdAt: `${todayIso}T06:00:00.000Z`,
    });
    const savedBlank = db.getCompanyProfiles().find((p) => p.id === blankProfId)!;
    const blankHeaderText = stripTags(
      renderToStaticMarkup(React.createElement(PrintBusinessHeader, { profile: savedBlank }))
    );
    check(
      savedBlank.state === '' &&
        blankHeaderText.includes('Shop 10 Fruit Market, Raipur') &&
        !blankHeaderText.includes('Maharashtra') &&
        !blankHeaderText.includes('Raipur,'),
      'Billing profile saved without State leaves state blank and does not inject any default state'
    );

    db.saveCompanyProfile({
      id: manualProfId,
      name: 'Manual State Co',
      address: 'Shop 12 Fruit Market',
      city: 'Nagpur',
      state: 'Maharashtra',
      pincode: '440001',
      mobile: '9000000011',
      isDefault: false,
      createdAt: `${todayIso}T06:01:00.000Z`,
    });
    const savedManual = db.getCompanyProfiles().find((p) => p.id === manualProfId)!;
    const manualHeaderText = stripTags(
      renderToStaticMarkup(React.createElement(PrintBusinessHeader, { profile: savedManual }))
    );
    check(
      savedManual.state === 'Maharashtra' && manualHeaderText.includes('Nagpur, Maharashtra'),
      'Manually entered State is saved and shown on billing profile and bills'
    );
  } finally {
    db.deleteCompanyProfile(blankProfId);
    db.deleteCompanyProfile(manualProfId);
  }

  // ---------------------------------------------------------------------------
  // 2. All Print Outputs – Replace @ with / (and preserve emails & calculations)
  // ---------------------------------------------------------------------------
  const custId = 'cust-print-slash-test';
  const csId = 'cs-print-slash-test';
  const gsId = 'gs-print-slash-test';
  const cashId = 'cash-print-slash-test';
  const spId = 'sp-print-slash-test';
  const recId = 'rec-print-slash-test';
  const crateTxId = 'crate-tx-print-slash-test';

  db.saveCustomer({
    id: custId,
    name: 'Slash Print Tester',
    mobile: '9876500001',
    city: 'Bhilai',
    customerTypes: ['credit_sale', 'cash_sale', 'sale_proceeds'],
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    active: true,
    createdAt: `${todayIso}T07:00:00.000Z`,
  });

  const creditSaleRecord = {
    id: csId,
    creditSaleNo: 'Credit Sale No. 981',
    sequenceNumber: 981,
    saleType: 'wholesale' as const,
    date: todayIso,
    customerId: custId,
    customerName: 'Slash Print Tester',
    items: [
      {
        id: 'it-kg',
        fruitId: 'f1',
        fruitName: 'LOOSE GRAPES',
        quantity: 10,
        unit: 'KG',
        rate: 50,
        amount: 500,
      },
      {
        id: 'it-peti',
        fruitId: 'f2',
        fruitName: 'MAHARAJI APPLE',
        quantity: 1,
        unit: 'Peti',
        rate: 500,
        amount: 500,
      },
    ],
    productTotal: 1000,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 1000,
    finalAmount: 1000,
    crateOut: 0,
    crateIn: 0,
    crateWeightKg: 20,
    createdAt: `${todayIso}T08:00:00.000Z`,
  };
  db.saveCreditSale(creditSaleRecord);

  const groupSaleRecord = {
    id: gsId,
    creditSaleNo: 'Group Sale No. 982',
    sequenceNumber: 982,
    saleType: 'group' as const,
    isGroupSale: true,
    date: todayIso,
    customerId: custId,
    customerName: 'Slash Print Tester',
    items: [
      {
        id: 'gs-it-1',
        fruitId: 'f2',
        fruitName: 'MAHARAJI APPLE',
        quantity: 1,
        unit: 'Peti',
        rate: 500,
        amount: 500,
      },
    ],
    productTotal: 500,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 500,
    finalAmount: 500,
    crateOut: 0,
    crateIn: 0,
    crateWeightKg: 20,
    createdAt: `${todayIso}T08:05:00.000Z`,
  };
  db.saveCreditSale(groupSaleRecord);

  const cashSaleRecord = {
    id: cashId,
    cashSaleNo: 'Cash Sale No. 981',
    sequenceNumber: 981,
    date: todayIso,
    customerId: custId,
    customerName: 'Slash Print Tester',
    items: [
      {
        id: 'cs-it-1',
        fruitId: 'f1',
        fruitName: 'LOOSE GRAPES',
        quantity: 10,
        unit: 'KG',
        rate: 50,
        amount: 500,
      },
    ],
    productTotal: 500,
    expenses: [],
    expenseTotal: 0,
    totalAmount: 500,
    finalAmount: 500,
    paymentMode: 'Cash' as const,
    paymentStatus: 'Paid' as const,
    receivedAmount: 500,
    crateOut: 0,
    crateIn: 0,
    crateWeightKg: 20,
    createdAt: `${todayIso}T08:10:00.000Z`,
  };
  db.saveCashSale(cashSaleRecord);

  const spRecord = {
    id: spId,
    proceedsNo: 'Sale Proceed No. 981',
    sequenceNumber: 981,
    date: todayIso,
    challanDate: todayIso,
    customerId: custId,
    customerName: 'Slash Print Tester',
    items: [
      {
        id: 'sp-it-kg',
        fruitId: 'f1',
        fruitName: 'LOOSE GRAPES',
        quantity: 10,
        unit: 'KG',
        rate: 50,
        amount: 500,
      },
      {
        id: 'sp-it-peti',
        fruitId: 'f2',
        fruitName: 'MAHARAJI APPLE',
        quantity: 1,
        unit: 'Peti',
        rate: 500,
        amount: 500,
      },
    ],
    quantity: 11,
    unit: 'KG',
    rate: 50,
    amount: 1000,
    expenses: [],
    totalExpense: 0,
    netAmount: 1000,
    difference: 0,
    createdAt: `${todayIso}T08:15:00.000Z`,
  };
  db.saveSaleProceeds(spRecord);

  const receiptRecord = {
    id: recId,
    receiptNo: 'Receipt No. 981',
    sequenceNumber: 981,
    date: todayIso,
    customerId: custId,
    customerName: 'Slash Print Tester',
    amount: 200,
    paymentMode: 'Cash' as const,
    createdAt: `${todayIso}T08:20:00.000Z`,
  };
  db.saveReceipt(receiptRecord);

  const crateTx = {
    id: crateTxId,
    customerId: custId,
    customerName: 'Slash Print Tester',
    date: todayIso,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    weightKgPerCrate: 20,
    referenceType: 'Manual Adjustment' as const,
    referenceNo: 'CR-981',
    outQuantity: 0,
    inQuantity: 1,
    balanceQuantity: 0,
    totalKg: 0,
    notes: 'Returned test crate',
    createdAt: `${todayIso}T08:25:00.000Z`,
  };
  db.saveCrateTransaction(crateTx);

  try {
    // Customer Ledger (screen + direct print + Detailed/A4 print + Short print)
    const clHtml = renderToStaticMarkup(
      React.createElement(CustomerLedgerView, { initialCustomerId: custId })
    );
    const clScreenArea = clHtml.slice(
      clHtml.indexOf('id="ledger-print-area"'),
      clHtml.indexOf('id="customer-ledger-detailed-print-area"')
    );
    const clDirectPrintText = stripTags(
      clScreenArea.replace(/<span[^>]*class="[^"]*\bprint:hidden\b[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
    );
    const clDetailedPrintText = stripTags(
      clHtml.slice(
        clHtml.indexOf('id="customer-ledger-detailed-print-area"'),
        clHtml.indexOf('id="customer-ledger-short-print-area"')
      )
    );
    const clShortPrintText = stripTags(
      clHtml.slice(clHtml.indexOf('id="customer-ledger-short-print-area"'))
    );

    check(
      clDirectPrintText.includes('10 KG / ₹50') &&
        clDirectPrintText.includes('1 Peti / ₹500') &&
        !clDirectPrintText.includes('@'),
      'Customer Ledger standard print displays "10 KG / ₹50" and "1 Peti / ₹500" with zero @'
    );
    check(
      clDetailedPrintText.includes('10 KG / ₹50 = 500') &&
        clDetailedPrintText.includes('MAHARAJI APPLE') &&
        clDetailedPrintText.includes('1 Peti / ₹500 = 500') &&
        !clDetailedPrintText.includes('@'),
      'Customer Ledger Detailed & A4 Print displays "10 KG / ₹50 = 500" and "MAHARAJI APPLE ... 1 Peti / ₹500 = 500" with zero @'
    );
    check(!clShortPrintText.includes('@'), 'Customer Ledger Short Print contains zero @');

    // Sale Proceeds Ledger (screen + Detailed/A4 print + Short print)
    const spHtml = renderToStaticMarkup(
      React.createElement(SaleProceedsLedgerView, { initialCustomerId: custId })
    );
    const spScreenText = stripTags(
      spHtml.slice(
        spHtml.indexOf('id="sale-proceeds-screen-table"'),
        spHtml.indexOf('id="sale-proceeds-short-print-area"')
      )
    );
    const spShortText = stripTags(
      spHtml.slice(
        spHtml.indexOf('id="sale-proceeds-short-print-area"'),
        spHtml.indexOf('id="sale-proceeds-print-area"')
      )
    );
    const spDetailedText = stripTags(spHtml.slice(spHtml.indexOf('id="sale-proceeds-print-area"')));

    check(
      spScreenText.includes('10 KG / ₹50') &&
        spScreenText.includes('1 Peti / ₹500') &&
        !spScreenText.includes('@'),
      'Sale Proceeds Ledger screen/table print displays "/" separator with zero @'
    );
    check(
      spDetailedText.includes('10 KG / 50 = 500') &&
        spDetailedText.includes('MAHARAJI APPLE') &&
        spDetailedText.includes('1 Peti / 500 = 500') &&
        !spDetailedText.includes('@'),
      'Sale Proceeds Ledger Detailed & A4 Print displays "10 KG / 50 = 500" and "1 Peti / 500 = 500" with zero @'
    );
    check(!spShortText.includes('@'), 'Sale Proceeds Ledger Short Print contains zero @');

    // Other Print Modals & Statements
    const printRenderOutputs = [
      {
        name: 'CreditSalePrintModal (Credit Sale)',
        html: renderToStaticMarkup(
          React.createElement(CreditSalePrintModal, { isOpen: true, creditSale: creditSaleRecord, onClose: () => {} })
        ),
      },
      {
        name: 'CreditSalePrintModal (Group Sale)',
        html: renderToStaticMarkup(
          React.createElement(CreditSalePrintModal, { isOpen: true, creditSale: groupSaleRecord, onClose: () => {} })
        ),
      },
      {
        name: 'CashSalePrintModal',
        html: renderToStaticMarkup(
          React.createElement(CashSalePrintModal, { isOpen: true, cashSale: cashSaleRecord, onClose: () => {} })
        ),
      },
      {
        name: 'SaleProceedPrintModal',
        html: renderToStaticMarkup(
          React.createElement(SaleProceedPrintModal, { isOpen: true, proceeds: spRecord, onClose: () => {} })
        ),
      },
      {
        name: 'ReceiptPrintModal',
        html: renderToStaticMarkup(
          React.createElement(ReceiptPrintModal, { isOpen: true, receipt: receiptRecord, onClose: () => {} })
        ),
      },
      {
        name: 'CrateReceiptPrintModal',
        html: renderToStaticMarkup(
          React.createElement(CrateReceiptPrintModal, {
            isOpen: true,
            crateReceipt: {
              id: 'cr-1',
              customerId: custId,
              customerName: 'Slash Print Tester',
              date: todayIso,
              transactionType: 'Crate Received',
              crateTypeId: 'ct_20',
              crateName: '20kg Crate',
              quantity: 1,
            },
            onClose: () => {},
          })
        ),
      },
      {
        name: 'CrateAdjustmentPrintModal',
        html: renderToStaticMarkup(
          React.createElement(CrateAdjustmentPrintModal, {
            isOpen: true,
            transaction: crateTx,
            onClose: () => {},
          })
        ),
      },
      {
        name: 'CrateLedgerEntryPrintModal',
        html: renderToStaticMarkup(
          React.createElement(CrateLedgerEntryPrintModal, {
            isOpen: true,
            entry: {
              id: crateTxId,
              date: todayIso,
              particulars: 'Crate Return',
              referenceNo: 'CR-981',
              crateTypeId: 'ct_20',
              crateName: '20kg Crate',
              weightKg: 20,
              outQuantity: 0,
              inQuantity: 1,
              balance: 0,
              totalKg: 0,
            },
            onClose: () => {},
          })
        ),
      },
      {
        name: 'CrateStatementView',
        html: renderToStaticMarkup(React.createElement(CrateStatementView, { initialCustomerId: custId })),
      },
      {
        name: 'GroupSaleView',
        html: renderToStaticMarkup(React.createElement(GroupSaleView)),
      },
    ];

    for (const out of printRenderOutputs) {
      const text = stripTags(out.html);
      const nonEmailAt = text.replace(/\b[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}\b/g, '');
      check(!nonEmailAt.includes('@'), `${out.name} print output contains no stray @ separator`);
    }

    // Verify calculations & totals unchanged
    const clLedger = getCustomerLedger(custId);
    const spLedger = getSaleProceedsLedger({ customerId: custId });
    check(
      clLedger.totalDebit === 1500 &&
        clLedger.totalCredit === 200 &&
        clLedger.closingBalance === 1300 &&
        spLedger.totalCredit === 1000 &&
        spLedger.closingBalance === 1000,
      'Customer Ledger & Sale Proceeds Ledger calculations and totals remain completely unchanged'
    );
  } finally {
    db.deleteCrateTransaction(crateTxId);
    db.deleteReceipt(recId);
    db.deleteSaleProceeds(spId);
    db.deleteCashSale(cashId);
    db.deleteCreditSale(gsId);
    db.deleteCreditSale(csId);
    db.deleteCustomer(custId);
  }

  console.log(`\nALL ${passed} BLANK-STATE & PRINT SLASH SEPARATOR CHECKS PASSED!`);
}

run();
