import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getTodayIso } from '../src/utils/formatters';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { SaleProceedsLedgerView } from '../src/components/accounts/SaleProceedsLedgerView';

function runTests() {
  let passed = 0;
  const check = (cond: boolean, label: string) => {
    assert(cond, `FAILED: ${label}`);
    console.log(`PASS: ${label}`);
    passed++;
  };

  const todayIso = getTodayIso();
  const custId = 'cust-cl-rate-verify';
  const csId = 'cs-cl-rate-verify';
  const spCustId = 'cust-sp-rate-unchanged';
  const spId = 'sp-rate-unchanged';

  db.saveCustomer({
    id: custId,
    name: 'Crate Rate Verify Party',
    customerTypes: ['credit_sale'],
    mobile: '9899001122',
    address: 'Shop 5, Market Yard',
    city: 'Pune',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-01-01T08:00:00.000Z',
  });

  db.saveCreditSale({
    id: csId,
    creditSaleNo: 'CS-7052',
    sequenceNumber: 7052,
    date: todayIso,
    customerId: custId,
    customerName: 'Crate Rate Verify Party',
    items: [
      {
        id: 'item-52',
        fruitId: 'f1',
        fruitName: 'Mango',
        quantity: 1,
        unit: 'Crate',
        rate: 52,
        amount: 52,
      },
    ],
    productTotal: 52,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 52,
    finalAmount: 52,
    crateOut: 1,
    crateIn: 0,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    createdAt: `${todayIso}T10:00:00.000Z`,
  });

  db.saveCustomer({
    id: spCustId,
    name: 'SP Rate Unchanged Party',
    customerTypes: ['sale_proceeds'],
    mobile: '9899003344',
    address: 'Shop 9, Market Yard',
    city: 'Pune',
    openingBalance: 0,
    openingBalanceType: 'credit',
    openingCrateBalance: 0,
    active: true,
    createdAt: '2026-01-01T08:00:00.000Z',
  });

  db.saveSaleProceeds({
    id: spId,
    proceedsNo: 'SP-7052',
    sequenceNumber: 7052,
    date: todayIso,
    challanDate: todayIso,
    customerId: spCustId,
    customerName: 'SP Rate Unchanged Party',
    items: [
      {
        id: 'sp-item-52',
        fruitId: 'f1',
        fruitName: 'Mango',
        quantity: 1,
        unit: 'Crate',
        rate: 52,
        amount: 52,
      },
    ],
    quantity: 1,
    unit: 'Crate',
    rate: 52,
    amount: 52,
    expenses: [],
    totalExpense: 0,
    netAmount: 52,
    difference: 0,
    createdAt: `${todayIso}T10:00:00.000Z`,
  });

  try {
    const clHtml = renderToStaticMarkup(
      React.createElement(CustomerLedgerView, { initialCustomerId: custId })
    );
    const screenArea = clHtml.slice(
      clHtml.indexOf('id="ledger-print-area"'),
      clHtml.indexOf('id="customer-ledger-detailed-print-area"')
    );
    const detailedPrintArea = clHtml.slice(
      clHtml.indexOf('id="customer-ledger-detailed-print-area"'),
      clHtml.indexOf('id="customer-ledger-short-print-area"')
    );

    const screenText = screenArea
      .replace(/<span[^>]*class="[^"]*\bhidden print:inline\b[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const directPrintText = screenArea
      .replace(/<span[^>]*class="[^"]*\bprint:hidden\b[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const detailedPrintText = detailedPrintArea
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    check(
      screenText.includes('1 Crate / ₹52') && !screenText.includes('1 Crate @ ₹52'),
      'On-screen Customer Ledger uses "1 Crate / ₹52"'
    );
    check(
      directPrintText.includes('1 Crate / ₹52') && !directPrintText.includes('1 Crate @ ₹52'),
      'Direct print of Customer Ledger table renders "1 Crate / ₹52" without @'
    );
    check(
      detailedPrintText.includes('1 Crate / ₹52') && !detailedPrintText.includes('1 Crate @ ₹52'),
      'Customer Ledger Detailed Print / A4 Print / PDF renders "1 Crate / ₹52" without @'
    );

    // Ensure SaleProceedsLedgerView screen and print formats also use / without @
    const spHtml = renderToStaticMarkup(
      React.createElement(SaleProceedsLedgerView, { initialCustomerId: spCustId })
    );
    const spScreen = spHtml.slice(
      spHtml.indexOf('id="sale-proceeds-screen-table"'),
      spHtml.indexOf('id="sale-proceeds-short-print-area"')
    );
    const spPrint = spHtml.slice(spHtml.indexOf('id="sale-proceeds-print-area"'));
    check(
      spScreen.includes('1 Crate / ₹52') &&
        !spPrint.includes('1 Crate @') &&
        spPrint.includes('1 Crate') &&
        spPrint.includes('/ 52'),
      'Sale Proceeds Ledger screen and print formats use / without @'
    );

    const clSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/accounts/CustomerLedgerView.tsx'), 'utf-8');
    check(
      clSrc.includes('spRecord.rate ? ` / ₹${spRecord.rate}`') && !clSrc.includes('@ ₹'),
      'CustomerLedgerView Sale Proceeds fallback print branch also formats rate with / ₹ and has no @ ₹'
    );
  } finally {
    db.deleteCreditSale(csId);
    db.deleteCustomer(custId);
    db.deleteSaleProceeds(spId);
    db.deleteCustomer(spCustId);
  }

  console.log(`\nAll ${passed} Customer Ledger print crate rate checks PASSED.`);
}

runTests();
