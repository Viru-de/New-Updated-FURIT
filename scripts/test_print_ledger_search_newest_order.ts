import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import {
  getCustomerLedger,
  getSaleProceedsLedger,
  getCustomerCrateStatement,
} from '../src/services/accounting';
import { getTodayIso } from '../src/utils/formatters';
import { sortLedgerEntriesNewestFirst, sortTransactionsNewestFirst } from '../src/utils/transactionSort';
import { TopNavbar } from '../src/components/layout/TopNavbar';
import { ThemeProvider } from '../src/context/ThemeContext';
import { SaleProceedsLedgerView } from '../src/components/accounts/SaleProceedsLedgerView';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { CrateStatementView } from '../src/components/accounts/CrateStatementView';
import { SaleProceedsListView } from '../src/components/accounts/SaleProceedsListView';
import { CreditSaleListView } from '../src/components/accounts/CreditSaleListView';
import { CashSaleListView } from '../src/components/accounts/CashSaleListView';
import { ReceiptListView } from '../src/components/accounts/ReceiptListView';
import { BillHistoryView } from '../src/components/billing/BillHistoryView';

function runTests() {
  let passed = 0;
  const check = (cond: boolean, label: string) => {
    assert(cond, `FAILED: ${label}`);
    console.log(`PASS: ${label}`);
    passed++;
  };

  const todayIso = getTodayIso();

  // =========================================================================
  // 1. PRINT LEDGER BUTTON VISIBILITY & TARGET PRINT AREAS
  // =========================================================================
  const spCustId = 'cust-verify-sp-order';
  const clCustId = 'cust-verify-cl-order';

  db.saveCustomer({
    id: spCustId,
    name: 'Verify SP Customer',
    customerTypes: ['sale_proceeds'],
    mobile: '9811111111',
    address: 'Plot 10, Fruit Yard',
    city: 'Navi Mumbai',
    openingBalance: 1000,
    openingBalanceType: 'credit',
    openingCrateBalance: 0,
    active: true,
    createdAt: '2026-01-01T08:00:00.000Z',
  });

  db.saveCustomer({
    id: clCustId,
    name: 'Verify CL Customer',
    customerTypes: ['credit_sale', 'cash_sale'],
    mobile: '9822222222',
    address: 'Plot 20, Fruit Yard',
    city: 'Navi Mumbai',
    openingBalance: 500,
    openingBalanceType: 'debit',
    openingCrateBalance: 4,
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-01-01T08:00:00.000Z',
  });

  // Save earlier and newer transactions on todayIso so default ledger date filter displays them cleanly
  db.saveSaleProceeds({
    id: 'sp-verify-old',
    proceedsNo: 'SP-9901',
    sequenceNumber: 9901,
    date: todayIso,
    challanDate: todayIso,
    customerId: spCustId,
    customerName: 'Verify SP Customer',
    items: [{ id: 'i1', fruitId: 'f1', fruitName: 'Apple', quantity: 10, unit: 'Box', rate: 500, amount: 5000 }],
    quantity: 10,
    unit: 'Box',
    rate: 500,
    amount: 5000,
    expenses: [],
    totalExpense: 0,
    netAmount: 5000,
    difference: 0,
    createdAt: `${todayIso}T09:00:00.000Z`,
  });
  db.saveSaleProceeds({
    id: 'sp-verify-new',
    proceedsNo: 'SP-9902',
    sequenceNumber: 9902,
    date: todayIso,
    challanDate: todayIso,
    customerId: spCustId,
    customerName: 'Verify SP Customer',
    items: [{ id: 'i2', fruitId: 'f1', fruitName: 'Mango', quantity: 5, unit: 'Box', rate: 800, amount: 4000 }],
    quantity: 5,
    unit: 'Box',
    rate: 800,
    amount: 4000,
    expenses: [],
    totalExpense: 0,
    netAmount: 4000,
    difference: 0,
    createdAt: `${todayIso}T15:00:00.000Z`,
  });

  db.saveCreditSale({
    id: 'cs-verify-old',
    creditSaleNo: 'CS-9901',
    sequenceNumber: 9901,
    date: todayIso,
    customerId: clCustId,
    customerName: 'Verify CL Customer',
    items: [{ id: 'ci1', fruitId: 'f1', fruitName: 'Banana', quantity: 10, unit: 'Crate', rate: 400, amount: 4000 }],
    productTotal: 4000,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 4000,
    finalAmount: 4000,
    crateOut: 10,
    crateIn: 0,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    createdAt: `${todayIso}T10:00:00.000Z`,
  });
  db.saveCreditSale({
    id: 'cs-verify-new',
    creditSaleNo: 'CS-9902',
    sequenceNumber: 9902,
    date: todayIso,
    customerId: clCustId,
    customerName: 'Verify CL Customer',
    items: [{ id: 'ci2', fruitId: 'f1', fruitName: 'Papaya', quantity: 8, unit: 'Crate', rate: 600, amount: 4800 }],
    productTotal: 4800,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 4800,
    finalAmount: 4800,
    crateOut: 8,
    crateIn: 2,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    createdAt: `${todayIso}T14:00:00.000Z`,
  });

  db.saveCashSale({
    id: 'ch-verify-old',
    cashSaleNo: 'CH-9901',
    sequenceNumber: 9901,
    date: '2026-08-02',
    customerId: clCustId,
    customerName: 'Verify CL Customer',
    items: [{ id: 'chi1', fruitId: 'f1', fruitName: 'Guava', quantity: 3, unit: 'Box', rate: 500, amount: 1500 }],
    productTotal: 1500,
    expenses: [],
    expenseTotal: 0,
    totalAmount: 1500,
    finalAmount: 1500,
    paymentMode: 'Cash',
    paymentStatus: 'Paid',
    receivedAmount: 1500,
    crateOut: 0,
    crateIn: 0,
    crateWeightKg: 20,
    createdAt: '2026-08-02T10:30:00.000Z',
  });
  db.saveCashSale({
    id: 'ch-verify-new',
    cashSaleNo: 'CH-9902',
    sequenceNumber: 9902,
    date: '2026-08-06',
    customerId: clCustId,
    customerName: 'Verify CL Customer',
    items: [{ id: 'chi2', fruitId: 'f1', fruitName: 'Orange', quantity: 4, unit: 'Box', rate: 700, amount: 2800 }],
    productTotal: 2800,
    expenses: [],
    expenseTotal: 0,
    totalAmount: 2800,
    finalAmount: 2800,
    paymentMode: 'Cash',
    paymentStatus: 'Paid',
    receivedAmount: 2800,
    crateOut: 0,
    crateIn: 0,
    crateWeightKg: 20,
    createdAt: '2026-08-06T14:00:00.000Z',
  });

  db.saveReceipt({
    id: 'rc-verify-old',
    receiptNo: 'RC-9901',
    sequenceNumber: 9901,
    date: todayIso,
    customerId: clCustId,
    customerName: 'Verify CL Customer',
    amount: 1200,
    paymentMode: 'Cash',
    createdAt: `${todayIso}T11:00:00.000Z`,
  });
  db.saveReceipt({
    id: 'rc-verify-new',
    receiptNo: 'RC-9902',
    sequenceNumber: 9902,
    date: todayIso,
    customerId: clCustId,
    customerName: 'Verify CL Customer',
    amount: 2500,
    paymentMode: 'UPI',
    createdAt: `${todayIso}T16:00:00.000Z`,
  });

  const spLedgerHtml = renderToStaticMarkup(
    React.createElement(SaleProceedsLedgerView, { initialCustomerId: spCustId })
  );
  const clLedgerHtml = renderToStaticMarkup(
    React.createElement(CustomerLedgerView, { initialCustomerId: clCustId })
  );

  check(
    spLedgerHtml.includes('Print Ledger') && spLedgerHtml.includes('Download PDF'),
    'Sale Proceeds Ledger renders both Print Ledger and Download PDF buttons'
  );
  check(
    clLedgerHtml.includes('Print Ledger') && clLedgerHtml.includes('Download PDF'),
    'Customer Ledger renders both Print Ledger and Download PDF buttons'
  );

  const spSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/accounts/SaleProceedsLedgerView.tsx'), 'utf-8');
  const clSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/accounts/CustomerLedgerView.tsx'), 'utf-8');
  check(
    spSrc.includes("triggerPrint('a4', 'sale-proceeds-print-area')") &&
      clSrc.includes("triggerPrint('a4', 'customer-ledger-detailed-print-area')"),
    'Both Print Ledger buttons open their respective full A4 ledger print areas'
  );

  // =========================================================================
  // 2. ENLARGED & CENTERED SEARCH BUTTONS
  // =========================================================================
  const navbarHtml = renderToStaticMarkup(
    React.createElement(
      ThemeProvider,
      null,
      React.createElement(TopNavbar, {
        currentView: 'dashboard',
        onNavigate: () => {},
        onLogout: () => {},
      })
    )
  );

  check(
    navbarHtml.includes('lg:grid-cols-[1fr_auto_1fr]') &&
      navbarHtml.includes('h-11 min-h-[44px]') &&
      navbarHtml.includes('w-[220px] xl:w-[280px]') &&
      navbarHtml.includes('flex lg:hidden items-center justify-center') &&
      navbarHtml.includes('inline-flex items-center justify-center'),
    'Main Menu TopNavbar Search button is horizontally centered across desktop, tablet, and mobile and enlarged (h-11 min-h-[44px])'
  );
  check(
    spLedgerHtml.includes('Search Customer') &&
      spLedgerHtml.includes('min-h-[40px]') &&
      spLedgerHtml.includes('px-4 sm:px-5 py-2') &&
      clLedgerHtml.includes('Search Customer') &&
      clLedgerHtml.includes('min-h-[40px]') &&
      clLedgerHtml.includes('px-4 sm:px-5 py-2'),
    'Both Sale Proceeds Ledger and Customer Ledger render enlarged centered Search Customer buttons'
  );
  check(
    clSrc.includes('SearchCustomerModal') && clSrc.includes('customerType="credit_sale"'),
    'Customer Ledger wires SearchCustomerModal with credit_sale customerType'
  );

  // =========================================================================
  // 3. NEWEST TRANSACTIONS AT THE TOP (WITH INTACT BALANCES & PRINT LAYOUTS)
  // =========================================================================
  const sortedMixed = sortTransactionsNewestFirst([
    { id: 'a', date: '2026-08-01', createdAt: '2026-08-01T10:00:00Z', sequenceNumber: 1 },
    { id: 'b', date: '2026-08-05', createdAt: '2026-08-05T09:00:00Z', sequenceNumber: 2 },
    { id: 'c', date: '2026-08-05', createdAt: '2026-08-05T15:00:00Z', sequenceNumber: 3 },
  ]);
  check(
    sortedMixed.map((x) => x.id).join(',') === 'c,b,a',
    'sortTransactionsNewestFirst orders newest date and latest timestamp first'
  );

  const spListHtml = renderToStaticMarkup(React.createElement(SaleProceedsListView));
  check(
    spListHtml.indexOf('SP-9902') !== -1 &&
      spListHtml.indexOf('SP-9901') !== -1 &&
      spListHtml.indexOf('SP-9902') < spListHtml.indexOf('SP-9901'),
    'SaleProceedsListView displays newest Sale Proceeds (SP-9902) above older (SP-9901)'
  );

  const csListHtml = renderToStaticMarkup(React.createElement(CreditSaleListView));
  check(
    csListHtml.indexOf('CS-9902') !== -1 &&
      csListHtml.indexOf('CS-9901') !== -1 &&
      csListHtml.indexOf('CS-9902') < csListHtml.indexOf('CS-9901'),
    'CreditSaleListView displays newest Credit Sale (CS-9902) above older (CS-9901)'
  );

  const chListHtml = renderToStaticMarkup(React.createElement(CashSaleListView));
  check(
    chListHtml.indexOf('CH-9902') !== -1 &&
      chListHtml.indexOf('CH-9901') !== -1 &&
      chListHtml.indexOf('CH-9902') < chListHtml.indexOf('CH-9901'),
    'CashSaleListView displays newest Cash Sale (CH-9902) above older (CH-9901)'
  );

  const rcListHtml = renderToStaticMarkup(React.createElement(ReceiptListView));
  check(
    rcListHtml.indexOf('RC-9902') !== -1 &&
      rcListHtml.indexOf('RC-9901') !== -1 &&
      rcListHtml.indexOf('RC-9902') < rcListHtml.indexOf('RC-9901'),
    'ReceiptListView displays newest Receipt (RC-9902) above older (RC-9901)'
  );

  const cpProfile = db.getCompanyProfiles()[0];
  db.saveBill({
    id: 'bill-verify-old',
    billNo: 'BILL-9901',
    sequenceNumber: 9901,
    companyProfileId: cpProfile.id,
    companyProfileSnapshot: cpProfile,
    customerId: clCustId,
    customerName: 'Verify CL Customer',
    date: '2026-08-02',
    items: [{ id: 'bi1', fruitId: 'f1', fruitName: 'Apple', quantity: 5, unit: 'Box', rate: 500, amount: 2500 }],
    expenses: [],
    expenseTotal: 0,
    subtotal: 2500,
    totalAmount: 2500,
    status: 'Paid',
    createdAt: '2026-08-02T10:00:00.000Z',
  });
  db.saveBill({
    id: 'bill-verify-new',
    billNo: 'BILL-9902',
    sequenceNumber: 9902,
    companyProfileId: cpProfile.id,
    companyProfileSnapshot: cpProfile,
    customerId: clCustId,
    customerName: 'Verify CL Customer',
    date: '2026-08-07',
    items: [{ id: 'bi2', fruitId: 'f1', fruitName: 'Mango', quantity: 6, unit: 'Box', rate: 700, amount: 4200 }],
    expenses: [],
    expenseTotal: 0,
    subtotal: 4200,
    totalAmount: 4200,
    status: 'Paid',
    createdAt: '2026-08-07T16:00:00.000Z',
  });

  const bhHtml = renderToStaticMarkup(React.createElement(BillHistoryView));
  check(
    bhHtml.indexOf('BILL-9902') !== -1 &&
      bhHtml.indexOf('BILL-9901') !== -1 &&
      bhHtml.indexOf('BILL-9902') < bhHtml.indexOf('BILL-9901'),
    'BillHistoryView displays newest bill (BILL-9902) above older (BILL-9901)'
  );

  // Check Sale Proceeds Ledger on-screen table vs print area + exact running/closing balance preservation
  const spLedgerObj = getSaleProceedsLedger({
    startDate: todayIso,
    endDate: todayIso,
    customerId: spCustId,
  });
  const spDisplay = sortLedgerEntriesNewestFirst(spLedgerObj.entries);
  check(
    spDisplay[0].referenceNo === 'SP-9902' &&
      spDisplay[1].referenceNo === 'SP-9901' &&
      spDisplay[2].referenceType === 'Opening Balance',
    'Sale Proceeds Ledger display entries order newest -> older -> Opening Balance'
  );
  check(
    spDisplay[0].balance === spLedgerObj.closingBalance && spLedgerObj.closingBalance === 10000,
    'Sale Proceeds Ledger preserves exact running and closing balances (10000)'
  );

  const spScreenStart = spLedgerHtml.indexOf('id="sale-proceeds-screen-table"');
  const spPrintStart = spLedgerHtml.indexOf('id="sale-proceeds-print-area"');
  const spScreenHtml = spLedgerHtml.slice(spScreenStart, spPrintStart);
  const spPrintHtml = spLedgerHtml.slice(spPrintStart);
  check(
    spScreenHtml.indexOf('SP-9902') !== -1 &&
      spScreenHtml.indexOf('SP-9901') !== -1 &&
      spScreenHtml.indexOf('SP-9902') < spScreenHtml.indexOf('SP-9901') &&
      spScreenHtml.indexOf('SP-9901') < spScreenHtml.indexOf('Opening Balance'),
    'Sale Proceeds Ledger on-screen table shows newest transaction at top and Opening Balance at bottom'
  );
  check(
    spPrintHtml.indexOf('Opening Balance') !== -1 &&
      spPrintHtml.indexOf('Opening Balance') < spPrintHtml.indexOf('Sale Proceed No. 9901') &&
      spPrintHtml.indexOf('Sale Proceed No. 9901') < spPrintHtml.indexOf('Sale Proceed No. 9902'),
    'Sale Proceeds Ledger PDF/Print area keeps original chronological accounting order'
  );

  // Check Customer Ledger on-screen table vs print area + exact running/closing balance preservation
  const clLedgerObj = getCustomerLedger(clCustId, {
    startDate: todayIso,
    endDate: todayIso,
  });
  const clDisplay = sortLedgerEntriesNewestFirst(clLedgerObj.entries);
  check(
    clDisplay[0].referenceNo === 'RC-9902' &&
      clDisplay[clDisplay.length - 1].referenceType === 'Opening Balance' &&
      clDisplay[0].balance === clLedgerObj.closingBalance,
    'Customer Ledger display entries order newest first, Opening Balance last, and preserve running/closing balance'
  );

  const clScreenStart = clLedgerHtml.indexOf('id="ledger-print-area"');
  const clPrintStart = clLedgerHtml.indexOf('id="customer-ledger-detailed-print-area"');
  const clScreenHtml = clLedgerHtml.slice(clScreenStart, clPrintStart);
  const clPrintHtml = clLedgerHtml.slice(clPrintStart);
  check(
    clScreenHtml.indexOf('RC-9902') !== -1 &&
      clScreenHtml.indexOf('RC-9902') < clScreenHtml.indexOf('Papaya') &&
      clScreenHtml.indexOf('Papaya') < clScreenHtml.indexOf('RC-9901') &&
      clScreenHtml.indexOf('RC-9901') < clScreenHtml.indexOf('Banana') &&
      clScreenHtml.indexOf('Banana') < clScreenHtml.indexOf('Opening Balance'),
    'Customer Ledger on-screen table shows newest transaction at top and Opening Balance at bottom'
  );
  check(
    clPrintHtml.indexOf('Opening Balance') !== -1 &&
      clPrintHtml.indexOf('Opening Balance') < clPrintHtml.indexOf('Banana') &&
      clPrintHtml.indexOf('Banana') < clPrintHtml.indexOf('RC-9902'),
    'Customer Ledger PDF/Print area keeps original chronological accounting order'
  );

  // Check Crate Statement screen rows vs print rows
  const crateStmtObj = getCustomerCrateStatement(clCustId);
  const crateHtml = renderToStaticMarkup(
    React.createElement(CrateStatementView, { initialCustomerId: clCustId })
  );
  const crateTbodyStart = crateHtml.indexOf('<tbody');
  const crateTbodyEnd = crateHtml.indexOf('</tbody>');
  const crateTbodyHtml = crateHtml.slice(crateTbodyStart, crateTbodyEnd);
  const screenRowsHtml =
    crateTbodyHtml.match(/<tr[^>]*class="[^"]*\bprint:hidden\b[^"]*"[^>]*>[\s\S]*?<\/tr>/g)?.join('\n') || '';
  const printRowsHtml =
    crateTbodyHtml.match(/<tr[^>]*class="[^"]*\bhidden print:table-row\b[^"]*"[^>]*>[\s\S]*?<\/tr>/g)?.join('\n') || '';

  check(
    screenRowsHtml.indexOf('CS-9902') !== -1 &&
      screenRowsHtml.indexOf('CS-9901') !== -1 &&
      screenRowsHtml.indexOf('CS-9902') < screenRowsHtml.indexOf('CS-9901') &&
      screenRowsHtml.indexOf('CS-9901') < screenRowsHtml.indexOf('Opening Crate Balance'),
    'Crate Statement on-screen rows display newest transaction at top and Opening Crate Balance at bottom'
  );
  check(
    printRowsHtml.indexOf('Opening Crate Balance') !== -1 &&
      printRowsHtml.indexOf('Opening Crate Balance') < printRowsHtml.indexOf('CS-9901') &&
      printRowsHtml.indexOf('CS-9901') < printRowsHtml.indexOf('CS-9902') &&
      crateStmtObj.closingCrates === 20,
    'Crate Statement print rows preserve chronological order and exact closing crate balance (20)'
  );

  console.log(`\nAll ${passed} checks PASSED.`);
}

runTests();
