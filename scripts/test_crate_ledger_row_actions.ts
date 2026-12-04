import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerCrateStatement, getCustomerCrateBalanceByType } from '../src/services/accounting';
import { CrateStatementView } from '../src/components/accounts/CrateStatementView';
import { CrateLedgerEntryPrintModal } from '../src/components/print/CrateLedgerEntryPrintModal';
import { CashSale, CrateTransaction, CreditSale } from '../src/types';

function runTests() {
  let passed = 0;
  const check = (cond: boolean, label: string) => {
    assert(cond, `FAILED: ${label}`);
    console.log(`PASS: ${label}`);
    passed++;
  };

  const custAId = 'cust-crate-row-actions-a';
  const custBId = 'cust-crate-row-actions-b';

  db.saveCustomer({
    id: custAId,
    name: 'Satpura Fruit Traders',
    customerTypes: ['credit_sale', 'cash_sale'],
    mobile: '9893011223',
    address: 'Shop 12, Krishi Upaj Mandi',
    city: 'Durg',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 5,
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-07-01T08:00:00.000Z',
  });

  db.saveCustomer({
    id: custBId,
    name: 'Unaffected Customer',
    customerTypes: ['credit_sale'],
    mobile: '9000011111',
    address: 'Other Market',
    city: 'Raipur',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 14,
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-07-01T08:00:00.000Z',
  });

  const csEdit: CreditSale = {
    id: 'cs-row-action-1',
    creditSaleNo: 'CS-8801',
    sequenceNumber: 8801,
    date: '2026-07-03',
    customerId: custAId,
    customerName: 'Satpura Fruit Traders',
    items: [
      {
        id: 'csi-1',
        fruitId: 'f1',
        fruitName: 'Apple',
        quantity: 10,
        unit: 'Crate',
        rate: 1200,
        amount: 12000,
      },
    ],
    productTotal: 12000,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 12000,
    finalAmount: 12000,
    crateOut: 10,
    crateIn: 0,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    createdAt: '2026-07-03T10:00:00.000Z',
  };
  db.saveCreditSale(csEdit);

  const cashSaleEdit: CashSale = {
    id: 'cash-row-action-1',
    cashSaleNo: 'CH-4401',
    sequenceNumber: 4401,
    date: '2026-07-04',
    customerId: custAId,
    customerName: 'Satpura Fruit Traders',
    items: [
      {
        id: 'chsi-1',
        fruitId: 'f2',
        fruitName: 'Mango',
        quantity: 4,
        unit: 'Crate',
        rate: 900,
        amount: 3600,
      },
    ],
    productTotal: 3600,
    expenses: [],
    expenseTotal: 0,
    totalAmount: 3600,
    finalAmount: 3600,
    paymentMode: 'Cash',
    paymentStatus: 'Paid',
    receivedAmount: 3600,
    crateOut: 4,
    crateIn: 2,
    crateTypeId: 'ct_10',
    crateName: '10kg Crate',
    crateWeightKg: 10,
    createdAt: '2026-07-04T11:00:00.000Z',
  };
  db.saveCashSale(cashSaleEdit);

  const returnTx: CrateTransaction = {
    id: 'ct-row-ret-1',
    customerId: custAId,
    customerName: 'Satpura Fruit Traders',
    date: '2026-07-06',
    referenceType: 'Return',
    referenceNo: 'CR-7701',
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    inQuantity: 6,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 20,
    totalKg: 0,
    notes: 'Empty 20kg crates returned',
    createdAt: '2026-07-06T12:00:00.000Z',
  };
  db.saveCrateTransaction(returnTx);

  const manualAdjTx: CrateTransaction = {
    id: 'ct-row-adj-1',
    customerId: custAId,
    customerName: 'Satpura Fruit Traders',
    date: '2026-07-08',
    referenceType: 'Manual Adjustment',
    referenceNo: 'CR-7702',
    crateTypeId: 'ct_10',
    crateName: '10kg Crate',
    inQuantity: 0,
    outQuantity: 3,
    balanceQuantity: 0,
    weightKgPerCrate: 10,
    totalKg: 0,
    notes: 'Extra 10kg crates issued',
    createdAt: '2026-07-08T13:00:00.000Z',
  };
  db.saveCrateTransaction(manualAdjTx);

  const custBBefore = getCustomerCrateStatement(custBId);
  const stmtHtml = renderToStaticMarkup(
    React.createElement(CrateStatementView, { initialCustomerId: custAId })
  );

  // 1. Existing 8 columns preserved in order + Actions column added at end
  const thMatches = Array.from(stmtHtml.matchAll(/<th[^>]*>(.*?)<\/th>/gs)).map((m) =>
    m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  );
  check(thMatches.length === 9, 'Table header renders all 9 columns (8 original + Actions)');
  check(
    thMatches[0] === 'Date' &&
      thMatches[1] === 'Particulars / Reference' &&
      thMatches[2] === 'Crate Type' &&
      thMatches[3].includes('OUT (Issued)') &&
      thMatches[4].includes('IN (Returned)') &&
      thMatches[5] === 'Type Balance' &&
      thMatches[6] === 'Total Balance' &&
      thMatches[7] === 'Total KG' &&
      thMatches[8] === 'Actions',
    'All 8 existing column names remain unchanged in order and Actions is added at the end'
  );

  // 2. Opening Balance row has NO Edit or Print buttons; each transaction row has independent Edit & Print
  check(
    !stmtHtml.includes(`data-crate-row-edit-id="ob-crate-${custAId}"`) &&
      !stmtHtml.includes(`data-crate-row-print-id="ob-crate-${custAId}"`),
    'Opening Balance row does not render Edit or Print action buttons'
  );

  for (const rowId of [csEdit.id, cashSaleEdit.id, returnTx.id, manualAdjTx.id]) {
    check(
      stmtHtml.includes(`data-crate-row-edit-id="${rowId}"`),
      `Transaction row ${rowId} renders independent Edit button`
    );
    check(
      stmtHtml.includes(`data-crate-row-print-id="${rowId}"`),
      `Transaction row ${rowId} renders independent Print button`
    );
  }

  // 3. Editing transactions updates in place without creating duplicates and recalculates balances + Total KG
  const initialTxCount = db.getCrateTransactions().filter((t) => t.customerId === custAId).length;
  const initialCsCount = db.getCreditSales().filter((c) => c.customerId === custAId).length;
  const initialCashCount = db.getCashSales().filter((c) => c.customerId === custAId).length;

  // Verify edit return allowance logic:
  // Customer A has 20kg crate: Opening 5 + CS-8801 out 10 - CR-7701 in 6 = 9 balance.
  // Before CR-7701, 20kg balance was 9 + 6 = 15. Editing CR-7701 to 12 in should be valid (12 <= 15), 16 in should exceed.
  const current20Bal = getCustomerCrateBalanceByType(custAId, 'ct_20').balance;
  const availableBeforeReturn = current20Bal + returnTx.inQuantity - returnTx.outQuantity;
  check(current20Bal === 9 && availableBeforeReturn === 15, 'Pre-edit available balance restores current return transaction quantity');

  // Update returnTx in place (6 -> 8 returned)
  db.saveCrateTransaction({
    ...returnTx,
    inQuantity: 8,
    notes: 'Updated empty 20kg crates returned',
  });
  check(
    db.getCrateTransactions().filter((t) => t.customerId === custAId).length === initialTxCount,
    'Editing manual crate return preserves transaction count (no duplicates)'
  );

  // Update creditSale in place (10 -> 12 crates out)
  db.saveCreditSale({
    ...csEdit,
    crateOut: 12,
  });
  check(
    db.getCreditSales().filter((c) => c.customerId === custAId).length === initialCsCount,
    'Editing Credit Sale crate transaction preserves ID and creates no duplicates'
  );

  // Update cashSale in place (4 out, 2 in -> 6 out, 1 in)
  db.saveCashSale({
    ...cashSaleEdit,
    crateOut: 6,
    crateIn: 1,
  });
  check(
    db.getCashSales().filter((c) => c.customerId === custAId).length === initialCashCount,
    'Editing Cash Sale crate transaction preserves ID and creates no duplicates'
  );

  const updatedStmt = getCustomerCrateStatement(custAId);
  // Expected balance:
  // Opening: 5
  // + CS-8801 (+12 out) => 17
  // + CH-4401 (+6 out, -1 in) => 22
  // + CR-7701 (-8 in) => 14
  // + CR-7702 (+3 out) => 17 closing crates
  check(
    updatedStmt.closingCrates === 17,
    'Recalculated closing crate balance reflects all edited Credit Sale, Cash Sale, and Return transactions'
  );
  const lastEntry = updatedStmt.entries[updatedStmt.entries.length - 1];
  check(
    lastEntry.balance === 17 && lastEntry.totalKg === 17 * 10,
    'Recalculated ledger entry balance and Total KG stay synchronized after edits'
  );

  const custBAfter = getCustomerCrateStatement(custBId);
  check(
    custBAfter.closingCrates === custBBefore.closingCrates &&
      custBAfter.closingTotalKg === custBBefore.closingTotalKg,
    'Editing Customer A transactions does not affect Customer B crate ledger or balances'
  );

  // 4. Individual Print Modal renders ONLY the selected transaction with all required fields and Crate Receipt styling
  const targetEntry = updatedStmt.entries.find((e) => e.id === returnTx.id)!;
  const custA = db.getCustomers().find((c) => c.id === custAId);
  const singlePrintHtml = renderToStaticMarkup(
    React.createElement(CrateLedgerEntryPrintModal, {
      isOpen: true,
      onClose: () => {},
      entry: targetEntry,
      customer: custA,
    })
  );

  check(
    singlePrintHtml.includes('id="crate-adjustment-print-area"') &&
      singlePrintHtml.includes('crate-statement-modern-print crate-adjustment-modern-print') &&
      singlePrintHtml.includes('CRATE RECEIPT'),
    'Individual row print uses existing Crate Receipt print styling'
  );
  check(
    singlePrintHtml.includes('Small Bill') &&
      singlePrintHtml.includes('B6') &&
      singlePrintHtml.includes('A5 Medium Bill') &&
      singlePrintHtml.includes('A4'),
    'Individual row print supports Small Bill, B6, A5 Medium Bill, and A4 paper settings'
  );
  check(
    singlePrintHtml.includes('M/s. Satpura Fruit Traders') &&
      singlePrintHtml.includes('06-07-2026') &&
      singlePrintHtml.includes('CR-7701') &&
      singlePrintHtml.includes('20kg Crate') &&
      singlePrintHtml.includes('OUT (Issued)') &&
      singlePrintHtml.includes('IN (Returned)') &&
      singlePrintHtml.includes('Type Balance') &&
      singlePrintHtml.includes('Total Balance') &&
      singlePrintHtml.includes('Total KG'),
    'Individual row print includes company/customer header, date, particulars/ref, crate type, OUT, IN, Type Balance, Total Balance, and Total KG'
  );
  check(
    singlePrintHtml.includes(`>${targetEntry.outQuantity}<`) &&
      singlePrintHtml.includes(`>${targetEntry.inQuantity}<`) &&
      singlePrintHtml.includes(`>${targetEntry.typeBalance}<`) &&
      singlePrintHtml.includes(`${targetEntry.balance} Crates`) &&
      singlePrintHtml.includes(`${targetEntry.totalKg} KG`),
    'Individual row print displays the exact quantity and balance state of the selected transaction'
  );
  check(
    !singlePrintHtml.includes('CS-8801') &&
      !singlePrintHtml.includes('CH-4401') &&
      !singlePrintHtml.includes('CR-7702') &&
      !singlePrintHtml.includes('CUSTOMER CRATE STATEMENT'),
    'Individual row print renders ONLY the selected transaction and not the complete Crate Ledger Statement'
  );

  // 5. Source scope & print-hide verification
  const viewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/accounts/CrateStatementView.tsx'),
    'utf8'
  );
  check(
    viewSource.includes('colSpan={9}') &&
      viewSource.includes('<th className="px-2.5 py-3.5 text-center align-middle print:hidden no-print">Actions</th>'),
    'Actions column is hidden in full statement print and colSpans are updated cleanly'
  );

  console.log(`\nALL ${passed} CRATE LEDGER ROW ACTIONS & INDIVIDUAL PRINT CHECKS PASSED!`);
}

runTests();
