import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerLedger, getSaleProceedsLedger } from '../src/services/accounting';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { SaleProceedsLedgerView } from '../src/components/accounts/SaleProceedsLedgerView';
import { formatDate, getTodayIso } from '../src/utils/formatters';

let passes = 0;
let failures = 0;

function check(condition: boolean, name: string, detail?: string) {
  if (condition) {
    console.log(`[PASS] ${name}`);
    passes++;
  } else {
    console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
    failures++;
  }
}

async function run() {
  console.log('=== TEST SUITE: Dynamic Date Printing in Customer Ledger & Sale Proceeds Ledger ===\n');

  const todayIso = getTodayIso();
  const todayDisplay = formatDate(todayIso);

  const clSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/accounts/CustomerLedgerView.tsx'), 'utf-8');
  const spSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/accounts/SaleProceedsLedgerView.tsx'), 'utf-8');

  // 1. Source hygiene checks: default today, no hardcoded dates
  console.log('--- 1. Source Date Filter & Hardcode Checks ---');
  check(
    clSrc.includes("const [filterStartDate, setFilterStartDate] = useState('')") &&
      clSrc.includes("const [filterEndDate, setFilterEndDate] = useState('')") &&
      spSrc.includes('useState(() => getTodayIso())'),
    'CustomerLedgerView initializes filterStartDate & filterEndDate to empty (All Time) while SaleProceedsLedgerView keeps Today default'
  );
  check(
    !clSrc.includes('01-04-2026') && !spSrc.includes('01-04-2026'),
    'Neither ledger contains hardcoded 01-04-2026 date'
  );
  check(
    !clSrc.includes('To Today') && !spSrc.includes('To Today'),
    'Neither ledger contains hardcoded "To Today" print date fallback'
  );
  check(
    clSrc.includes('printedDateLabel') && spSrc.includes('printedDateLabel'),
    'Both ledgers derive all print/share dates from active filter printedDateLabel'
  );

  // 2. Seed isolated test data: past, today, future for Customer Ledger and Sale Proceeds Ledger
  console.log('\n--- 2. Accounting Period Calculations & Isolation ---');
  const ts = Date.now();
  const custId = `test-dyn-cust-${ts}`;
  const csPastId = `test-cs-past-${ts}`;
  const csTodayId = `test-cs-today-${ts}`;
  const csFutureId = `test-cs-future-${ts}`;
  const rcptPastId = `test-rcpt-past-${ts}`;

  const spCustId = `test-sp-cust-${ts}`;
  const spPastId = `test-sp-past-${ts}`;
  const spTodayId = `test-sp-today-${ts}`;
  const spFutureId = `test-sp-future-${ts}`;

  const pastDate = '2026-10-10';
  const emptyMidDate = '2026-10-15';
  const futureDate = '2099-12-31';

  db.saveCustomer({
    id: custId,
    name: 'Dynamic Date Test Buyer',
    mobile: '9999900001',
    customerTypes: ['credit_sale'],
    openingBalance: 1000,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    active: true,
    createdAt: '2026-10-01T00:00:00.000Z',
  });

  db.saveCreditSale({
    id: csPastId,
    creditSaleNo: 'CS-DYN-PAST',
    sequenceNumber: 9001,
    date: pastDate,
    customerId: custId,
    customerName: 'Dynamic Date Test Buyer',
    items: [{ id: 'i1', fruitId: 'f1', fruitName: 'APPLE PAST', quantity: 5, unit: 'Box', kg: 0, rate: 500, amount: 2500 }],
    crateIn: 0,
    crateOut: 0,
    crateWeightKg: 0,
    expenses: [],
    productTotal: 2500,
    expenseTotal: 0,
    totalDebit: 2500,
    finalAmount: 2500,
    netTotal: 2500,
    oldBalance: 1000,
    totalBalance: 3500,
    createdAt: '2026-10-10T10:00:00.000Z',
  });

  db.saveReceipt({
    id: rcptPastId,
    receiptNo: 'RCP-DYN-PAST',
    sequenceNumber: 9002,
    date: pastDate,
    customerId: custId,
    customerName: 'Dynamic Date Test Buyer',
    amount: 500,
    paymentMode: 'Cash',
    createdAt: '2026-10-10T12:00:00.000Z',
  });
  // Balance after pastDate = 1000 + 2500 - 500 = 3000

  db.saveCreditSale({
    id: csTodayId,
    creditSaleNo: 'CS-DYN-TODAY',
    sequenceNumber: 9003,
    date: todayIso,
    customerId: custId,
    customerName: 'Dynamic Date Test Buyer',
    items: [{ id: 'i2', fruitId: 'f2', fruitName: 'MANGO TODAY', quantity: 4, unit: 'Box', kg: 0, rate: 500, amount: 2000 }],
    crateIn: 0,
    crateOut: 0,
    crateWeightKg: 0,
    expenses: [],
    productTotal: 2000,
    expenseTotal: 0,
    totalDebit: 2000,
    finalAmount: 2000,
    netTotal: 2000,
    oldBalance: 3000,
    totalBalance: 5000,
    createdAt: `${todayIso}T10:00:00.000Z`,
  });
  // Balance after todayIso = 3000 + 2000 = 5000

  db.saveCreditSale({
    id: csFutureId,
    creditSaleNo: 'CS-DYN-FUTURE',
    sequenceNumber: 9004,
    date: futureDate,
    customerId: custId,
    customerName: 'Dynamic Date Test Buyer',
    items: [{ id: 'i3', fruitId: 'f3', fruitName: 'GRAPES FUTURE', quantity: 10, unit: 'Box', kg: 0, rate: 900, amount: 9000 }],
    crateIn: 0,
    crateOut: 0,
    crateWeightKg: 0,
    expenses: [],
    productTotal: 9000,
    expenseTotal: 0,
    totalDebit: 9000,
    finalAmount: 9000,
    netTotal: 9000,
    oldBalance: 5000,
    totalBalance: 14000,
    createdAt: `${futureDate}T10:00:00.000Z`,
  });

  db.saveCustomer({
    id: spCustId,
    name: 'Dynamic Date SP Grower',
    mobile: '9999900002',
    customerTypes: ['sale_proceeds'],
    openingBalance: 0,
    openingBalanceType: 'credit',
    saleProceedsOpeningBalance: 1500,
    saleProceedsOpeningBalanceType: 'credit',
    openingCrateBalance: 0,
    active: true,
    createdAt: '2026-10-01T00:00:00.000Z',
  });

  db.saveSaleProceeds({
    id: spPastId,
    proceedsNo: 'SP-9101',
    sequenceNumber: 9101,
    date: pastDate,
    challanDate: pastDate,
    customerId: spCustId,
    customerName: 'Dynamic Date SP Grower',
    items: [{ id: 'spi1', fruitId: 'f1', fruitName: 'APPLE PAST', quantity: 5, unit: 'Box', rate: 400, amount: 2000 }],
    quantity: 5,
    unit: 'Box',
    rate: 400,
    amount: 2000,
    expenses: [],
    totalExpense: 0,
    netAmount: 2000,
    difference: 0,
    paymentMode: 'Cash',
    createdAt: '2026-10-10T10:00:00.000Z',
  });
  // SP Balance after pastDate = 1500 + 2000 = 3500

  db.saveSaleProceeds({
    id: spTodayId,
    proceedsNo: 'SP-9102',
    sequenceNumber: 9102,
    date: todayIso,
    challanDate: todayIso,
    customerId: spCustId,
    customerName: 'Dynamic Date SP Grower',
    items: [{ id: 'spi2', fruitId: 'f2', fruitName: 'MANGO TODAY', quantity: 3, unit: 'Box', rate: 500, amount: 1500 }],
    quantity: 3,
    unit: 'Box',
    rate: 500,
    amount: 1500,
    expenses: [],
    totalExpense: 0,
    netAmount: 1500,
    difference: 0,
    paymentMode: 'Cash',
    createdAt: `${todayIso}T10:00:00.000Z`,
  });
  // SP Balance after todayIso = 3500 + 1500 = 5000

  db.saveSaleProceeds({
    id: spFutureId,
    proceedsNo: 'SP-9103',
    sequenceNumber: 9103,
    date: futureDate,
    challanDate: futureDate,
    customerId: spCustId,
    customerName: 'Dynamic Date SP Grower',
    items: [{ id: 'spi3', fruitId: 'f3', fruitName: 'GRAPES FUTURE', quantity: 8, unit: 'Box', rate: 1000, amount: 8000 }],
    quantity: 8,
    unit: 'Box',
    rate: 1000,
    amount: 8000,
    expenses: [],
    totalExpense: 0,
    netAmount: 8000,
    difference: 0,
    paymentMode: 'Cash',
    createdAt: `${futureDate}T10:00:00.000Z`,
  });

  try {
    // Customer Ledger same-day (today)
    const clToday = getCustomerLedger(custId, { startDate: todayIso, endDate: todayIso });
    check(
      clToday.periodOpeningBalance === 3000 &&
        clToday.totalDebit === 2000 &&
        clToday.totalCredit === 0 &&
        clToday.closingBalance === 5000 &&
        clToday.entries.length === 2,
      'Customer Ledger same-day filter computes exact OB (3000), period Debit (2000), and Closing (5000), excluding past & future txs'
    );

    // Customer Ledger empty single day
    const clEmptyDay = getCustomerLedger(custId, { startDate: emptyMidDate, endDate: emptyMidDate });
    check(
      clEmptyDay.periodOpeningBalance === 3000 &&
        clEmptyDay.totalDebit === 0 &&
        clEmptyDay.totalCredit === 0 &&
        clEmptyDay.closingBalance === 3000 &&
        clEmptyDay.entries.length === 1,
      'Customer Ledger empty-day filter keeps exact Closing Balance (3000) without leaking future transactions'
    );

    // Sale Proceeds Ledger same-day (today)
    const spToday = getSaleProceedsLedger({ customerId: spCustId, startDate: todayIso, endDate: todayIso });
    check(
      spToday.periodOpeningBalance === 3500 &&
        spToday.totalCredit === 1500 &&
        spToday.totalDebit === 0 &&
        spToday.closingBalance === 5000 &&
        spToday.entries.length === 2 &&
        spToday.entries[0].referenceType === 'Opening Balance' &&
        spToday.entries[0].balance === 3500,
      'Sale Proceeds Ledger same-day filter includes Opening Balance b/f (3500), today Credit (1500), and Closing (5000)'
    );

    // Sale Proceeds Ledger empty single day (must NOT leak future spFutureId!)
    const spEmptyDay = getSaleProceedsLedger({ customerId: spCustId, startDate: emptyMidDate, endDate: emptyMidDate });
    check(
      spEmptyDay.periodOpeningBalance === 3500 &&
        spEmptyDay.totalCredit === 0 &&
        spEmptyDay.totalDebit === 0 &&
        spEmptyDay.closingBalance === 3500 &&
        spEmptyDay.entries.length === 1 &&
        spEmptyDay.entries[0].balance === 3500,
      'Sale Proceeds Ledger empty-day filter keeps exact Closing Balance (3500) without leaking future transactions'
    );

    // Sale Proceeds Ledger date range [pastDate .. todayIso]
    const spRange = getSaleProceedsLedger({ customerId: spCustId, startDate: pastDate, endDate: todayIso });
    check(
      spRange.periodOpeningBalance === 1500 &&
        spRange.totalCredit === 3500 &&
        spRange.closingBalance === 5000 &&
        !spRange.entries.some((e) => e.id === spFutureId),
      'Sale Proceeds Ledger range [past..today] includes past & today txs (totalCredit 3500, closing 5000) and excludes future'
    );

    // 3. Default SSR Print Markup Checks
    console.log('\n--- 3. Default SSR Print Markup Verification (Both Ledgers) ---');
    const clHtml = renderToStaticMarkup(React.createElement(CustomerLedgerView, { initialCustomerId: custId }));
    const clDetSection = clHtml.slice(
      clHtml.indexOf('id="customer-ledger-detailed-print-area"'),
      clHtml.indexOf('id="customer-ledger-short-print-area"')
    );
    const clShortSection = clHtml.slice(
      clHtml.indexOf('id="customer-ledger-short-print-area"'),
      clHtml.indexOf('id="customer-ledger-short-print-area"') + 12000
    );

    const allTimeRangeLabel = `${formatDate('2026-10-01')} To ${formatDate(futureDate)}`;
    for (const [label, sec] of [
      ['Customer Ledger Detailed Print', clDetSection],
      ['Customer Ledger Short Print', clShortSection],
    ] as const) {
      check(
        sec.includes(`<span>${allTimeRangeLabel}</span>`),
        `${label} displays full All Time chronological range (${allTimeRangeLabel}) by default`
      );
      check(
        !sec.includes('01-04-2026'),
        `${label} does not show hardcoded 01-04-2026`
      );
      check(
        sec.includes('CS-DYN-PAST') &&
          sec.includes('RCP-DYN-PAST') &&
          sec.includes('CS-DYN-TODAY') &&
          sec.includes('CS-DYN-FUTURE') &&
          sec.includes('Opening Balance'),
        `${label} prints all historical and current transactions + Opening Balance by default (All Time)`
      );
      check(
        sec.includes('14000.00 Dr'),
        `${label} prints accurate All Time closing balance (14000.00 Dr)`
      );
    }

    const spHtml = renderToStaticMarkup(React.createElement(SaleProceedsLedgerView, { initialCustomerId: spCustId }));
    const spShortSection = spHtml.slice(
      spHtml.indexOf('id="sale-proceeds-short-print-area"'),
      spHtml.indexOf('id="sale-proceeds-print-area"')
    );
    const spDetSection = spHtml.slice(spHtml.indexOf('id="sale-proceeds-print-area"'));

    for (const [label, sec] of [
      ['Sale Proceeds Short Print', spShortSection],
      ['Sale Proceeds Detailed Print', spDetSection],
    ] as const) {
      check(
        sec.includes(`<span>${todayDisplay}</span>`),
        `${label} displays today's single date (${todayDisplay}) by default`
      );
      check(
        !sec.includes('Complete Statement') && !sec.includes('All Transactions') && !sec.includes('01-04-2026'),
        `${label} does not show Complete Statement, All Transactions, or hardcoded 01-04-2026`
      );
      check(
        sec.includes('Sale Proceed No. 9102') &&
          !sec.includes('Sale Proceed No. 9101') &&
          !sec.includes('Sale Proceed No. 9103') &&
          sec.includes(`Opening Balance (b/f as on ${todayDisplay})`),
        `${label} prints today's Sale Proceed (9102) + Opening Balance b/f and excludes past/future transactions`
      );
      check(
        sec.includes('5000.00 Cr'),
        `${label} prints accurate today closing balance (5000.00 Cr)`
      );
    }
  } finally {
    db.deleteCreditSale(csPastId);
    db.deleteCreditSale(csTodayId);
    db.deleteCreditSale(csFutureId);
    db.deleteReceipt(rcptPastId);
    db.deleteCustomer(custId);
    db.deleteSaleProceeds(spPastId);
    db.deleteSaleProceeds(spTodayId);
    db.deleteSaleProceeds(spFutureId);
    db.deleteCustomer(spCustId);
  }

  console.log(`\n=== SUMMARY: ${passes} passed, ${failures} failed ===`);
  if (failures > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
