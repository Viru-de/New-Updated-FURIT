import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerLedger } from '../src/services/accounting';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { SaleProceedsLedgerView } from '../src/components/accounts/SaleProceedsLedgerView';
import { formatDate, getTodayIso } from '../src/utils/formatters';
import { formatCustomerLedgerShortParticulars } from '../src/utils/shortPrintUtils';

let passed = 0;
let failed = 0;

function check(condition: boolean, label: string) {
  if (condition) {
    console.log(`  PASS: ${label}`);
    passed++;
  } else {
    console.error(`  FAIL: ${label}`);
    failed++;
  }
}

function main() {
  console.log('=== VERIFYING CUSTOMER LEDGER CREDIT SALE HEADING NORMALIZATION ===\n');

  const todayIso = getTodayIso();
  const todayDisplay = formatDate(todayIso);

  const custId = 'cust-cl-heading-verify';
  const groupSaleId = 'cs-group-heading-verify';
  const customNoteGroupSaleId = 'cs-group-custom-note-verify';
  const creditSaleId = 'cs-regular-heading-verify';
  const receiptId = 'rc-heading-verify';

  db.saveCustomer({
    id: custId,
    name: 'Verify Heading Trader',
    mobile: '9999999999',
    customerTypes: ['credit_sale'],
    openingBalance: 1000,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    active: true,
    createdAt: `${todayIso}T06:00:00.000Z`,
  });

  // 1. Group Sale with auto-generated redundant note "Group Sale on DD-MM-YYYY" (matches prompt example)
  db.saveCreditSale({
    id: groupSaleId,
    creditSaleNo: 'Group Sale No. 701',
    sequenceNumber: 701,
    saleType: 'group',
    isGroupSale: true,
    date: todayIso,
    customerId: custId,
    customerName: 'Verify Heading Trader',
    items: [
      {
        id: 'it-gr-1',
        fruitId: 'f1',
        fruitName: 'Grapes Green 20kg',
        quantity: 1,
        unit: 'Crate',
        rate: 51,
        amount: 51,
      },
    ],
    productTotal: 51,
    expenses: [{ id: 'ex-1', name: 'Hamali', amount: 10 }],
    expenseTotal: 10,
    totalDebit: 61,
    finalAmount: 61,
    crateOut: 1,
    crateIn: 0,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    notes: `Group Sale on ${todayDisplay}`,
    createdAt: `${todayIso}T09:00:00.000Z`,
  });

  // 2. Group Sale with genuine user custom note (must keep custom note unchanged)
  db.saveCreditSale({
    id: customNoteGroupSaleId,
    creditSaleNo: 'Group Sale No. 702',
    sequenceNumber: 702,
    saleType: 'group',
    isGroupSale: true,
    date: todayIso,
    customerId: custId,
    customerName: 'Verify Heading Trader',
    items: [
      {
        id: 'it-gr-2',
        fruitId: 'f2',
        fruitName: 'Mango Keshar',
        quantity: 2,
        unit: 'Box',
        rate: 400,
        amount: 800,
      },
    ],
    productTotal: 800,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 800,
    finalAmount: 800,
    crateOut: 0,
    crateIn: 0,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    notes: 'Delivered morning lot',
    createdAt: `${todayIso}T10:00:00.000Z`,
  });

  // 3. Regular Credit Sale (e.g. Credit Sale No. 703)
  db.saveCreditSale({
    id: creditSaleId,
    creditSaleNo: 'Credit Sale No. 703',
    sequenceNumber: 703,
    saleType: 'wholesale',
    isGroupSale: false,
    date: todayIso,
    customerId: custId,
    customerName: 'Verify Heading Trader',
    items: [
      {
        id: 'it-cs-1',
        fruitId: 'f3',
        fruitName: 'Apple Shimla',
        quantity: 3,
        unit: 'Box',
        rate: 500,
        amount: 1500,
      },
    ],
    productTotal: 1500,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 1500,
    finalAmount: 1500,
    crateOut: 0,
    crateIn: 0,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    notes: 'Regular counter bill',
    createdAt: `${todayIso}T11:00:00.000Z`,
  });

  // 4. Receipt (must stay Receipt No. ...)
  db.saveReceipt({
    id: receiptId,
    receiptNo: 'Receipt No. 701',
    sequenceNumber: 701,
    date: todayIso,
    customerId: custId,
    customerName: 'Verify Heading Trader',
    amount: 500,
    paymentMode: 'Cash',
    createdAt: `${todayIso}T12:00:00.000Z`,
  });

  try {
    // A. Accounting & DB source records stay 100% intact
    const storedGroup = db.getCreditSales().find((c) => c.id === groupSaleId);
    const ledgerData = getCustomerLedger(custId, { startDate: todayIso, endDate: todayIso });
    check(
      storedGroup?.saleType === 'group' &&
        storedGroup?.isGroupSale === true &&
        storedGroup?.creditSaleNo === 'Group Sale No. 701' &&
        storedGroup?.notes === `Group Sale on ${todayDisplay}`,
      'DB record preserves original Group Sale type, number, and notes untouched'
    );
    check(
      ledgerData.totalDebit === 2361 &&
        ledgerData.totalCredit === 500 &&
        ledgerData.closingBalance === 2861,
      'Customer Ledger debit (2361), credit (500), and closing balance (2861) remain unchanged'
    );
    const groupLedgerEntry = ledgerData.entries.find((e) => e.id === groupSaleId)!;
    const creditLedgerEntry = ledgerData.entries.find((e) => e.id === creditSaleId)!;
    const receiptLedgerEntry = ledgerData.entries.find((e) => e.id === receiptId)!;
    check(
      groupLedgerEntry.referenceType === 'Group Sale' &&
        groupLedgerEntry.referenceId === groupSaleId &&
        creditLedgerEntry.referenceType === 'Credit Sale',
      'Ledger entry referenceType and referenceId metadata remain intact for Edit lookup'
    );

    // B. formatCustomerLedgerShortParticulars returns 'Credit Sale No. XXX' for sales and keeps Receipt unchanged
    const shortGroup = formatCustomerLedgerShortParticulars(groupLedgerEntry, { csRecord: storedGroup });
    const shortCredit = formatCustomerLedgerShortParticulars(creditLedgerEntry, {});
    const shortReceipt = formatCustomerLedgerShortParticulars(receiptLedgerEntry, {});
    check(
      shortGroup.primaryRef === 'Credit Sale No. 701' &&
        shortCredit.primaryRef === 'Credit Sale No. 703' &&
        shortReceipt.primaryRef === 'Receipt No. 701',
      'Customer Ledger short print formatter maps Group Sale & Credit Sale to "Credit Sale No. XXX" while preserving Receipt'
    );

    // C. Rendered CustomerLedgerView HTML checks across Screen, Detailed Print, and Short Print
    const clHtml = renderToStaticMarkup(
      React.createElement(CustomerLedgerView, { initialCustomerId: custId })
    );
    const screenStart = clHtml.indexOf('id="ledger-print-area"');
    const detStart = clHtml.indexOf('id="customer-ledger-detailed-print-area"');
    const shortStart = clHtml.indexOf('id="customer-ledger-short-print-area"');

    const screenSection = clHtml.slice(screenStart, detStart);
    const detSection = clHtml.slice(detStart, shortStart);
    const shortSection = clHtml.slice(shortStart);

    // Extract screen tbody to verify cell contents without hidden print areas
    const screenTbody = screenSection.slice(
      screenSection.indexOf('<tbody'),
      screenSection.indexOf('</tbody>')
    );

    check(
      screenTbody.includes('>Credit Sale No. 701<') &&
        screenTbody.includes('>Credit Sale No. 702<') &&
        screenTbody.includes('>Credit Sale No. 703<') &&
        !screenTbody.includes('Bill No:') &&
        !screenTbody.includes('Group Sale') &&
        !screenTbody.includes(`Note: Group Sale on ${todayDisplay}`),
      'Customer Ledger screen table shows single "Credit Sale No. XXX" headings with no "Bill No:" label or "Group Sale" wording'
    );

    check(
      screenTbody.includes(todayDisplay) &&
        screenTbody.includes('Grapes Green 20kg') &&
        screenTbody.includes('1 Crate / ₹51') &&
        !screenTbody.includes('1 Crate @ ₹51') &&
        screenTbody.includes('Hamali ₹10') &&
        screenTbody.includes('Note: Delivered morning lot') &&
        screenTbody.includes('Note: Regular counter bill') &&
        screenTbody.includes('Receipt No. 701 (Cash)') &&
        screenTbody.includes('Opening Balance'),
      'Customer Ledger screen preserves DATE column, item breakdown, / rate format, expenses, genuine notes, Receipt, and Opening Balance'
    );

    check(
      detSection.includes('>Credit Sale No. 701<') &&
        detSection.includes('>Credit Sale No. 702<') &&
        detSection.includes('>Credit Sale No. 703<') &&
        !detSection.includes('Bill No:') &&
        !detSection.includes('Group Sale') &&
        detSection.includes('GRAPES GREEN 20KG') === false &&
        detSection.includes('Grapes Green 20kg') &&
        detSection.includes('1 Crate') &&
        detSection.includes('/ ₹51') &&
        !detSection.includes('@ ₹51') &&
        detSection.includes('Receipt No. 701'),
      'Customer Ledger Detailed Print (and A4 Print) shows "Credit Sale No. XXX" with no "Bill No:" or "Group Sale" while preserving items, / ₹51 rate, and Receipt'
    );

    check(
      shortSection.includes('>Credit Sale No. 701<') &&
        shortSection.includes('>Credit Sale No. 702<') &&
        shortSection.includes('>Credit Sale No. 703<') &&
        !shortSection.includes('Bill No:') &&
        !shortSection.includes('Group Sale') &&
        shortSection.includes('Receipt No. 701'),
      'Customer Ledger Short Print shows "Credit Sale No. XXX" with no "Bill No:" or "Group Sale" while preserving Receipt'
    );

    // D. Edit handler supports both 'Credit Sale' and 'Group Sale'
    const clSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/accounts/CustomerLedgerView.tsx'),
      'utf-8'
    );
    check(
      clSrc.includes("entry.referenceType === 'Credit Sale' || entry.referenceType === 'Group Sale'"),
      'CustomerLedgerView handleEditEntry preserves Edit functionality for both Credit Sale and Group Sale'
    );

    // E. Verify other ledgers (SaleProceedsLedgerView) were not altered
    const spSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/accounts/SaleProceedsLedgerView.tsx'),
      'utf-8'
    );
    check(
      !spSrc.includes('getCustomerLedgerParticularsHeading'),
      'SaleProceedsLedgerView was not modified by Customer Ledger heading normalization'
    );
  } finally {
    db.deleteReceipt(receiptId);
    db.deleteCreditSale(creditSaleId);
    db.deleteCreditSale(customNoteGroupSaleId);
    db.deleteCreditSale(groupSaleId);
    db.deleteCustomer(custId);
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
