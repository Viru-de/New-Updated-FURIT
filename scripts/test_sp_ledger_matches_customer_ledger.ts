import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SaleProceedsLedgerView } from '../src/components/accounts/SaleProceedsLedgerView';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { getSaleProceedsLedger } from '../src/services/accounting';
import { getTodayIso, formatDate } from '../src/utils/formatters';
import { db } from '../src/services/db';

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

function run() {
  console.log('=== TEST SUITE: Sale Proceeds Ledger Print Format Matches Customer Ledger ===\n');

  const todayIso = getTodayIso();
  const todayDisplay = formatDate(todayIso);
  const custId = `test-sp-cl-cust-${Date.now()}`;
  const spItemsId = `test-sp-cl-items-${Date.now()}`;
  const spFallbackId = `test-sp-cl-fallback-${Date.now()}`;

  db.saveCustomer({
    id: custId,
    name: 'Shree Sai Orchards',
    customerTypes: ['sale_proceeds'],
    mobile: '9898989898',
    openingBalance: 0,
    openingBalanceType: 'debit',
    saleProceedsOpeningBalance: 2500,
    saleProceedsOpeningBalanceType: 'credit',
    openingCrateBalance: 0,
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  });

  // Entry 1: Multi-item Sale Proceeds with paymentMode, weight, challanDate !== date, expenses, notes
  db.saveSaleProceeds({
    id: spItemsId,
    proceedsNo: 'SP-501',
    sequenceNumber: 501,
    date: todayIso,
    challanDate: '2026-10-01',
    billNumber: 'CH-501',
    items: [
      {
        id: 'it-1',
        fruitId: 'f1',
        fruitName: 'Royal Gala Apple',
        quantity: 10,
        unit: 'Crate',
        weight: 200,
        rate: 120,
        amount: 24000,
      },
      {
        id: 'it-2',
        fruitId: 'f2',
        fruitName: 'Green Grapes',
        quantity: 5,
        unit: 'Box',
        weight: 50,
        rate: 80,
        amount: 4000,
      },
    ],
    quantity: 15,
    unit: 'Crate',
    rate: 100,
    amount: 28000,
    expenses: [
      { id: 'ex1', name: 'Freight', amount: 300 },
      { id: 'ex2', name: 'Hamali', amount: 150 },
    ],
    totalExpense: 450,
    netAmount: 27550,
    difference: -450,
    customerId: custId,
    customerName: 'Shree Sai Orchards',
    paymentMode: 'Cash',
    notes: 'Grade A lot settled',
    createdAt: new Date().toISOString(),
  });

  // Entry 2: Legacy/fallback single-item Sale Proceeds without items array
  db.saveSaleProceeds({
    id: spFallbackId,
    proceedsNo: 'SP-502',
    sequenceNumber: 502,
    date: todayIso,
    challanDate: todayIso,
    items: [],
    quantity: 8,
    unit: 'Peti',
    weight: 160,
    rate: 250,
    amount: 2000,
    expenses: [],
    totalExpense: 0,
    netAmount: 2000,
    difference: 0,
    customerId: custId,
    customerName: 'Shree Sai Orchards',
    paymentMode: 'UPI',
    createdAt: new Date().toISOString(),
  });

  try {
    // 1. Accounting invariants
    const ledgerData = getSaleProceedsLedger({ customerId: custId, startDate: todayIso, endDate: todayIso });
    // Expected: 2500 (OB Cr) + 27550 + 2000 = 32050.00 Cr
    check(
      ledgerData.closingBalance === 32050 &&
        ledgerData.totalCredit === 29550 &&
        ledgerData.totalDebit === 0,
      'Accounting calculations remain 100% intact (OB 2500 + 27550 + 2000 = 32050 Cr)'
    );

    const spHtml = renderToStaticMarkup(React.createElement(SaleProceedsLedgerView, { initialCustomerId: custId }));
    const clHtml = renderToStaticMarkup(React.createElement(CustomerLedgerView, { initialCustomerId: custId }));

    const spScreen = spHtml.slice(
      spHtml.indexOf('id="sale-proceeds-screen-table"'),
      spHtml.indexOf('id="sale-proceeds-short-print-area"')
    );
    const spShort = spHtml.slice(
      spHtml.indexOf('id="sale-proceeds-short-print-area"'),
      spHtml.indexOf('id="sale-proceeds-print-area"')
    );
    const spDet = spHtml.slice(spHtml.indexOf('id="sale-proceeds-print-area"'));

    const clDet = clHtml.slice(
      clHtml.indexOf('id="customer-ledger-detailed-print-area"'),
      clHtml.indexOf('id="customer-ledger-short-print-area"')
    );

    // 2. Detailed Print parity with Customer Ledger
    console.log('\n--- 2. Detailed Print (#sale-proceeds-print-area) vs Customer Ledger ---');
    check(
      spDet.includes('border-t border-b border-black bg-white text-[13.5px] font-extrabold uppercase tracking-wider text-black') &&
        spDet.includes('border-r border-black/35 box-border') &&
        spDet.includes('ledger-tx-row border-b border-black/35') &&
        !spDet.includes('border-r-slate-300') &&
        !spDet.includes('border-b border-slate-300'),
      'Detailed Print uses identical table header & row borders (border-black / border-black/35) as Customer Ledger'
    );

    check(
      spDet.includes('Sale Proceed No. 501') &&
        spDet.includes('Challan Dt: 01-10-2026') &&
        spDet.includes('Cash A/c') &&
        spDet.includes('Qty:15') &&
        spDet.includes('Sale Proceed No. 502') &&
        spDet.includes('UPI A/c') &&
        spDet.includes('Qty:8'),
      'Detailed Print Line 1 matches Customer Ledger pattern (Transaction No. + Challan Dt on left, Account Ref + Qty on right)'
    );

    check(
      spDet.includes('sp-detail-line flex items-baseline justify-between gap-3') &&
        spDet.includes('Royal Gala Apple') &&
        spDet.includes('10 Crate') &&
        spDet.includes('200kg') &&
        spDet.includes('/ 120') &&
        spDet.includes('= 24000') &&
        spDet.includes('Green Grapes') &&
        spDet.includes('5 Box') &&
        spDet.includes('50kg') &&
        spDet.includes('/ 80') &&
        spDet.includes('= 4000'),
      'Detailed Print item breakdown matches Customer Ledger sp-detail-line format with / separator'
    );

    check(
      spDet.includes('8 Peti') &&
        spDet.includes('160kg') &&
        spDet.includes('/ 250') &&
        spDet.includes('= 2000'),
      'Detailed Print fallback single-item line matches Customer Ledger format with / separator and = amount'
    );

    check(
      spDet.includes('Freight 300  Hamali 150') &&
        spDet.includes('>450<'),
      'Detailed Print expenses row matches Customer Ledger left-list / right-total layout'
    );

    check(
      spDet.includes(`Opening Balance (b/f as on ${todayDisplay})`) &&
        spDet.includes('27550.00') &&
        spDet.includes('2000.00') &&
        spDet.includes('29550.00') &&
        spDet.includes('32050.00 Cr') &&
        spDet.includes('AUTHORISED SIGNATURE'),
      'Detailed Print renders exact balances, totals, closing balance (32050.00 Cr), and AUTHORISED SIGNATURE'
    );

    // Check Customer Ledger detailed print shares same key classes
    check(
      clDet.includes('border-t border-b border-black bg-white text-[13.5px] font-extrabold uppercase tracking-wider text-black') &&
        clDet.includes('ledger-tx-row border-b border-black/35') &&
        clDet.includes('AUTHORISED SIGNATURE'),
      'Customer Ledger reference baseline verified unchanged'
    );

    // 3. Short Print parity
    console.log('\n--- 3. Short Print (#sale-proceeds-short-print-area) ---');
    check(
      spShort.includes('Sale Proceed No. 501') &&
        spShort.includes('Cash A/c') &&
        spShort.includes('Qty:15') &&
        spShort.includes('32050.00 Cr') &&
        spShort.includes('AUTHORISED SIGNATURE'),
      'Short Print displays transaction ref, account ref, Qty, Closing Balance, and AUTHORISED SIGNATURE'
    );

    // 4. Screen / Ctrl+P print container parity
    console.log('\n--- 4. Screen / Ctrl+P Table (#sale-proceeds-screen-table) ---');
    check(
      !spScreen.includes('print-bill-canvas') &&
        spScreen.includes('SALE PROCEEDS LEDGER STATEMENT') &&
        spScreen.includes('Particulars / Transaction') &&
        spScreen.includes('Royal Gala Apple') &&
        spScreen.includes('10 Crate (200kg) / ₹120') &&
        spScreen.includes('Expenses:') &&
        spScreen.includes('Freight ₹300 · Hamali ₹150') &&
        spScreen.includes('Note: Grade A lot settled') &&
        spScreen.includes('AUTHORISED SIGNATURE'),
      'Screen / Ctrl+P table matches Customer Ledger Particulars format (items, expenses, notes, signature) without print-bill-canvas'
    );

    // 5. CSS rules verification
    console.log('\n--- 5. Print CSS Border Parity ---');
    const cssSrc = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf-8');
    const spDetRuleBlock = cssSrc.slice(
      cssSrc.indexOf('table.sp-detailed-ref-table'),
      cssSrc.indexOf('/* Borderless closing balance')
    );
    check(
      spDetRuleBlock.includes('#94a3b8') && !spDetRuleBlock.includes('#cbd5e1'),
      'src/index.css aligns sp-detailed-ref-table border color (#94a3b8) with ledger-ref-table'
    );
  } finally {
    db.deleteSaleProceeds(spItemsId);
    db.deleteSaleProceeds(spFallbackId);
    db.deleteCustomer(custId);
  }

  console.log(`\n=== SUMMARY: ${passes} passed, ${failures} failed ===`);
  if (failures > 0) {
    process.exit(1);
  }
}

run();
