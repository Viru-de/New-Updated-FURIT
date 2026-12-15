import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerLedger } from '../src/services/accounting';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { DatePickerInput } from '../src/components/common/DatePickerInput';
import { formatDate, getTodayIso } from '../src/utils/formatters';

let passed = 0;
let failed = 0;

function check(cond: boolean, label: string) {
  if (cond) {
    console.log(`  PASS: ${label}`);
    passed++;
  } else {
    console.error(`  FAIL: ${label}`);
    failed++;
  }
}

function main() {
  console.log('=== VERIFYING CUSTOMER LEDGER ALL TIME DEFAULT DATE FILTER ===\n');

  const ts = Date.now();
  const custId = `test-alltime-cust-${ts}`;
  const csOld1 = `test-at-cs1-${ts}`;
  const csOld2 = `test-at-cs2-${ts}`;
  const recOld = `test-at-rec-${ts}`;
  const csToday = `test-at-cstoday-${ts}`;
  const todayIso = getTodayIso();

  try {
    db.saveCustomer({
      id: custId,
      name: 'All Time Filter Trader',
      mobile: '9111222333',
      customerTypes: ['credit_sale'],
      openingBalance: 500,
      openingBalanceType: 'debit',
      openingCrateBalance: 0,
      active: true,
      createdAt: '2026-10-01T00:00:00.000Z',
    });

    db.saveCreditSale({
      id: csOld1,
      creditSaleNo: 'Credit Sale No. 801',
      sequenceNumber: 801,
      date: '2026-10-05',
      customerId: custId,
      customerName: 'All Time Filter Trader',
      items: [{ id: 'i1', fruitId: 'f1', fruitName: 'Apple', quantity: 2, unit: 'Box', rate: 500, amount: 1000 }],
      productTotal: 1000,
      expenses: [],
      expenseTotal: 0,
      totalDebit: 1000,
      finalAmount: 1000,
      crateOut: 0,
      crateIn: 0,
      crateWeightKg: 20,
      createdAt: '2026-10-05T09:00:00.000Z',
    });

    db.saveReceipt({
      id: recOld,
      receiptNo: 'Receipt No. 801',
      sequenceNumber: 801,
      date: '2026-10-15',
      customerId: custId,
      customerName: 'All Time Filter Trader',
      amount: 300,
      paymentMode: 'Cash',
      createdAt: '2026-10-15T10:00:00.000Z',
    });

    db.saveCreditSale({
      id: csOld2,
      creditSaleNo: 'Credit Sale No. 802',
      sequenceNumber: 802,
      date: '2026-11-10',
      customerId: custId,
      customerName: 'All Time Filter Trader',
      items: [{ id: 'i2', fruitId: 'f1', fruitName: 'Grapes', quantity: 3, unit: 'Crate', rate: 400, amount: 1200 }],
      productTotal: 1200,
      expenses: [],
      expenseTotal: 0,
      totalDebit: 1200,
      finalAmount: 1200,
      crateOut: 0,
      crateIn: 0,
      crateWeightKg: 20,
      createdAt: '2026-11-10T11:00:00.000Z',
    });

    db.saveCreditSale({
      id: csToday,
      creditSaleNo: 'Credit Sale No. 803',
      sequenceNumber: 803,
      date: todayIso,
      customerId: custId,
      customerName: 'All Time Filter Trader',
      items: [{ id: 'i3', fruitId: 'f1', fruitName: 'Mango', quantity: 1, unit: 'Box', rate: 600, amount: 600 }],
      productTotal: 600,
      expenses: [],
      expenseTotal: 0,
      totalDebit: 600,
      finalAmount: 600,
      crateOut: 0,
      crateIn: 0,
      crateWeightKg: 20,
      createdAt: `${todayIso}T12:00:00.000Z`,
    });

    // 1. Default All Time behavior in CustomerLedgerView
    const html = renderToStaticMarkup(
      React.createElement(CustomerLedgerView, { initialCustomerId: custId })
    );

    check(
      html.includes('Credit Sale No. 801') &&
        html.includes('Receipt No. 801') &&
        html.includes('Credit Sale No. 802') &&
        html.includes('Credit Sale No. 803') &&
        html.includes('Opening Balance'),
      'Opening Customer Ledger Statement shows all historical transactions from beginning to present by default'
    );

    check(
      html.includes('placeholder="All Time"') &&
        !html.includes(`value="${formatDate(todayIso)}" placeholder="All Time"`),
      'From Date and To Date inputs initialize empty (All Time) instead of Today'
    );

    check(
      html.includes('aria-pressed="true"') && html.includes('>All Time</button>'),
      'All Time button is visible and highlighted as active by default'
    );

    check(
      html.includes('3000.00 Dr'),
      'Print formats (Detailed, A4, Short) receive full All Time closing balance (500 + 1000 - 300 + 1200 + 600 = 3000.00 Dr)'
    );

    // 2. DatePickerInput allowEmpty behavior
    const emptyDateInput = renderToStaticMarkup(
      React.createElement(DatePickerInput, {
        label: 'From Date',
        value: '',
        onChange: () => {},
        allowEmpty: true,
        placeholder: 'All Time',
      })
    );
    const filledDateInput = renderToStaticMarkup(
      React.createElement(DatePickerInput, {
        label: 'From Date',
        value: '2026-10-15',
        onChange: () => {},
        allowEmpty: true,
        placeholder: 'All Time',
      })
    );
    check(
      emptyDateInput.includes('value=""') &&
        emptyDateInput.includes('placeholder="All Time"') &&
        filledDateInput.includes('value="15-10-2026"'),
      'DatePickerInput allowEmpty renders empty input when cleared and formatted date when selected'
    );

    // 3. Accounting calculation verification for All Time vs Date Range vs Single Day
    const allTimeLedger = getCustomerLedger(custId, { startDate: undefined, endDate: undefined });
    check(
      allTimeLedger.entries.length === 5 &&
        allTimeLedger.totalDebit === 2800 &&
        allTimeLedger.totalCredit === 300 &&
        allTimeLedger.closingBalance === 3000,
      'All Time ledger calculates Opening Balance (500), Debit (2800), Credit (300), and Closing Balance (3000)'
    );

    const rangeLedger = getCustomerLedger(custId, { startDate: '2026-10-15', endDate: '2026-11-10' });
    // Prior to 2026-10-15: 500 + 1000 = 1500 OB b/f. In range: -300 + 1200 => closing 2400
    check(
      rangeLedger.entries.length === 3 &&
        rangeLedger.periodOpeningBalance === 1500 &&
        rangeLedger.totalDebit === 1200 &&
        rangeLedger.totalCredit === 300 &&
        rangeLedger.closingBalance === 2400,
      'Selected date range [15-10-2026 .. 10-11-2026] filters transactions and computes OB b/f (1500), Debit (1200), Credit (300), Closing (2400)'
    );

    const todayLedger = getCustomerLedger(custId, { startDate: todayIso, endDate: todayIso });
    // Prior to today: 500 + 1000 - 300 + 1200 = 2400 OB b/f. Today: +600 => closing 3000
    check(
      todayLedger.entries.length === 2 &&
        todayLedger.periodOpeningBalance === 2400 &&
        todayLedger.totalDebit === 600 &&
        todayLedger.totalCredit === 0 &&
        todayLedger.closingBalance === 3000,
      'Single-day Today filter computes OB b/f (2400), Debit (600), Credit (0), Closing (3000)'
    );

    // 4. Clearing filter behavior & SaleProceedsLedger isolation check
    const clSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/accounts/CustomerLedgerView.tsx'),
      'utf-8'
    );
    const spSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/accounts/SaleProceedsLedgerView.tsx'),
      'utf-8'
    );
    check(
      clSrc.includes("setFilterStartDate('');") &&
        clSrc.includes("setFilterEndDate('');") &&
        spSrc.includes('useState(() => getTodayIso())'),
      'All Time button clears filterStartDate & filterEndDate, and SaleProceedsLedgerView remains untouched'
    );
  } finally {
    db.deleteCreditSale(csOld1);
    db.deleteCreditSale(csOld2);
    db.deleteCreditSale(csToday);
    db.deleteReceipt(recOld);
    db.deleteCustomer(custId);
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
