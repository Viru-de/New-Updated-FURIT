import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerCrateStatement, getCustomerLedger } from '../src/services/accounting';
import { CrateStatementView } from '../src/components/accounts/CrateStatementView';
import { CrateAdjustmentPrintModal } from '../src/components/print/CrateAdjustmentPrintModal';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { ReceiptPrintModal } from '../src/components/print/ReceiptPrintModal';
import { CrateTransaction } from '../src/types';

function stripHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function runTests() {
  let passed = 0;
  const check = (cond: boolean, label: string) => {
    assert(cond, `FAILED: ${label}`);
    console.log(`PASS: ${label}`);
    passed++;
  };

  // Setup Customer & Transactions for all 3 checks
  const custId = 'cust-three-updates-test';
  db.saveCustomer({
    id: custId,
    name: 'Maheshwari Fruit Traders',
    customerTypes: ['credit_sale'],
    mobile: '9826500111',
    address: 'Shop 12, Fruit Market',
    city: 'Raipur (C.G.)',
    openingBalance: 15000,
    openingBalanceType: 'debit',
    openingCrateBalance: 10,
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-06-01T08:00:00.000Z',
  });

  db.saveCreditSale({
    id: 'cs-three-1',
    creditSaleNo: 'CS-8801',
    sequenceNumber: 8801,
    date: '2026-06-05',
    customerId: custId,
    customerName: 'Maheshwari Fruit Traders',
    items: [
      { id: 'it-3u-1', fruitId: 'f1', fruitName: 'Apple', quantity: 6, unit: 'Crate', rate: 1200, amount: 7200 },
    ],
    productTotal: 7200,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 7200,
    finalAmount: 7200,
    crateOut: 6,
    crateIn: 0,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    createdAt: '2026-06-05T10:00:00.000Z',
  });

  const returnTx: CrateTransaction = {
    id: 'ct-3u-return-1',
    customerId: custId,
    customerName: 'Maheshwari Fruit Traders',
    date: '2026-06-06',
    referenceType: 'Return',
    referenceNo: 'CR-8801',
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    inQuantity: 4,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 20,
    totalKg: 0,
    notes: 'Returned 4 crates cleanly',
    createdAt: '2026-06-06T11:00:00.000Z',
  };

  const adjustTx: CrateTransaction = {
    id: 'ct-3u-adjust-2',
    customerId: custId,
    customerName: 'Maheshwari Fruit Traders',
    date: '2026-06-08',
    referenceType: 'Manual Adjustment',
    referenceNo: 'CR-8802',
    crateTypeId: 'ct_10',
    crateName: '10kg Crate',
    inQuantity: 0,
    outQuantity: 3,
    balanceQuantity: 0,
    weightKgPerCrate: 10,
    totalKg: 0,
    notes: 'Issued 3 small crates',
    createdAt: '2026-06-08T12:00:00.000Z',
  };

  db.saveCrateTransaction(returnTx);
  db.saveCrateTransaction(adjustTx);

  const stmt = getCustomerCrateStatement(custId);
  // Balance math: 10 OB + 6 (CS) - 4 (Return) = 12, then + 3 (Adjust) = 15
  check(stmt.closingCrates === 15, 'Existing crate balance calculation unchanged (15 Crates)');

  // =========================================================================
  // 1. Crate Ledger & Statement -> Crate Receipt: Total Balance
  // =========================================================================
  const crateViewSource = fs.readFileSync(
    path.join(process.cwd(), 'src/components/accounts/CrateStatementView.tsx'),
    'utf-8'
  );
  check(
    crateViewSource.includes('data-crate-receipt-total-balance="true"') &&
      crateViewSource.includes('projectedTotalBalanceAfterReceipt') &&
      crateViewSource.includes('liveStatementForAdjustment.closingCrates + draftIssueVal - draftReturnVal') &&
      crateViewSource.includes('selectedModalEntry.balance') &&
      crateViewSource.includes('<strong>Total Balance:</strong>'),
    'CrateStatementView Crate Receipt modal computes and displays Total Balance for both live form entries and selected saved entries'
  );

  // Saved Return transaction (balance after tx = 12 Crates, even though closing is 15)
  const returnEntry = stmt.entries.find((e) => e.id === returnTx.id);
  const returnPrintHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      transaction: returnTx,
      entry: returnEntry,
    })
  );
  const returnPrintArea = returnPrintHtml.slice(returnPrintHtml.indexOf('id="crate-adjustment-print-area"'));
  const returnPrintText = stripHtml(returnPrintArea);
  check(
    returnPrintText.includes('Total Balance') &&
      returnPrintText.includes('12 Crates') &&
      !returnPrintText.includes('Updated Balance') &&
      !returnPrintText.includes('Total Weight:'),
    'Crate Receipt print preview for saved Return tx shows exact Total Balance (12 Crates)'
  );

  // Saved Crate Receipt / Manual Adjustment transaction (balance after tx = 15 Crates)
  const adjustPrintHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      transaction: adjustTx,
    })
  );
  const adjustPrintArea = adjustPrintHtml.slice(adjustPrintHtml.indexOf('id="crate-adjustment-print-area"'));
  const adjustPrintText = stripHtml(adjustPrintArea);
  check(
    adjustPrintText.includes('CRATE RECEIPT') &&
      adjustPrintText.includes('Total Balance') &&
      adjustPrintText.includes('15 Crates'),
    'Crate Receipt print preview without explicit entry prop looks up running Total Balance (15 Crates) via getCustomerCrateStatement'
  );

  // Draft entry preview with Customer closing=15, returning 5 -> Total Balance = 10 Crates
  const draftTx: CrateTransaction = {
    id: 'preview-draft-3u',
    customerId: custId,
    customerName: 'Maheshwari Fruit Traders',
    date: '2026-06-09',
    referenceType: 'Return',
    referenceNo: '',
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    inQuantity: 5,
    outQuantity: 0,
    balanceQuantity: 10,
    weightKgPerCrate: 20,
    totalKg: 200,
    notes: 'Draft receipt check',
    createdAt: '2026-06-09T10:00:00.000Z',
  };
  const draftPrintHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      transaction: draftTx,
      entry: {
        id: draftTx.id,
        date: draftTx.date,
        particulars: 'Return: Draft receipt check',
        referenceNo: '',
        crateTypeId: 'ct_20',
        crateName: '20kg Crate',
        inQuantity: 5,
        outQuantity: 0,
        balance: 10,
        typeBalance: 7,
        weightKg: 20,
        totalKg: 200,
      },
    })
  );
  const draftPrintText = stripHtml(draftPrintHtml.slice(draftPrintHtml.indexOf('id="crate-adjustment-print-area"')));
  check(
    draftPrintText.includes('Total Balance') && draftPrintText.includes('10 Crates'),
    'Draft Crate Receipt print preview displays projected Total Balance (10 Crates)'
  );

  // =========================================================================
  // 2. Customer Ledger Statement: Remove Active & Wholesale Customer, keep Period
  // =========================================================================
  const ledgerHtml = renderToStaticMarkup(
    React.createElement(CustomerLedgerView, { initialCustomerId: custId })
  );
  const ledgerText = stripHtml(ledgerHtml);
  const ledger = getCustomerLedger(custId);

  check(
    !ledgerText.includes('Wholesale Customer') &&
      !ledgerHtml.includes('Wholesale Customer') &&
      !ledgerText.includes('Period Balance') &&
      !/>Active</.test(ledgerHtml) &&
      ledgerText.includes('Maheshwari Fruit Traders') &&
      ledgerText.includes('9826500111') &&
      ledgerText.includes('Period:') &&
      ledgerText.includes('Closing Balance:') &&
      ledger.closingBalance === 22200,
    'Customer Ledger Statement removes Active, Wholesale Customer, and Period Balance labels while keeping Customer details, Period:, and accounting balances intact'
  );

  // =========================================================================
  // 3. Receipts / Cash A/C: Remove outer print border, keep rest unchanged
  // =========================================================================
  const receipt = {
    id: 'rcpt-3u-1',
    receiptNo: 'Receipt No. 301',
    sequenceNumber: 301,
    customerId: custId,
    customerName: 'Maheshwari Fruit Traders',
    date: '2026-06-10',
    paymentMode: 'Cash' as const,
    amount: 5000,
    createdAt: '2026-06-10T10:00:00.000Z',
  };
  const receiptHtml = renderToStaticMarkup(
    React.createElement(ReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      receipt,
    })
  );
  const receiptIdx = receiptHtml.indexOf('id="receipt-print-area"');
  const receiptTag = receiptHtml.slice(receiptIdx, receiptHtml.indexOf('>', receiptIdx));
  const receiptText = stripHtml(receiptHtml.slice(receiptIdx));

  check(
    receiptTag.includes('print:border-none') &&
      !receiptTag.includes('print:border print:border-black') &&
      receiptTag.includes('data-compat-105="true"') &&
      receiptText.includes('PAYMENT / CASH RECEIPT') &&
      receiptText.includes('Receipt No. 301') &&
      receiptText.includes('Maheshwari Fruit Traders') &&
      receiptText.includes('5,000'),
    'ReceiptPrintModal removes outer print border while keeping receipt content, internal boxes, and layout unchanged'
  );

  const css = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf-8');
  const pdfCssBlock = css.slice(
    css.indexOf('[data-pdf-export="true"]#receipt-print-area'),
    css.indexOf('/* Screen mode: hide isolated print mount completely */')
  );
  const printCssBlock = css.slice(
    css.indexOf('#receipt-print-area,\n  #receipt-print-area.receipt-framed-print'),
    css.indexOf('#receipt-print-area[data-paper-size="a4"]')
  );
  check(
    pdfCssBlock.includes('border: none !important;') &&
      !pdfCssBlock.includes('1px solid #000000') &&
      printCssBlock.includes('border: none !important;') &&
      !printCssBlock.includes('1px solid #000000'),
    'src/index.css removes outer border on #receipt-print-area for both browser print and PDF export'
  );

  const engineSrc = fs.readFileSync(path.join(process.cwd(), 'src/utils/pdfAndShareEngine.ts'), 'utf-8');
  check(
    !engineSrc.includes("isReceiptClone ? '1px solid #000000'") &&
      !engineSrc.includes("isReceiptPdfClone ? '1px solid #000000'") &&
      engineSrc.includes("clone.style.border = 'none'") &&
      engineSrc.includes("clonedElement.style.border = 'none'"),
    'pdfAndShareEngine.ts enforces border = none on #receipt-print-area in both browser print and PDF export'
  );

  console.log(`\nALL ${passed} TESTS PASSED!`);
}

runTests();
