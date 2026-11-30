import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerCrateStatement } from '../src/services/accounting';
import {
  buildCrateSizeBreakdownRows,
  ReturnAdjustmentCrateDetailsTable,
} from '../src/components/accounts/CrateStatementView';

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

  // 1. Standard 10kg (2) + 20kg (3) with zero-quantity crate types omitted
  const customerId = 'cust-crate-table-1';
  db.saveCustomer({
    id: customerId,
    name: 'Shree Ganesh Fruit Traders',
    customerTypes: ['credit_sale'],
    mobile: '9876500011',
    address: 'Shop 4, Fruit Market',
    city: 'Bhilai',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    crateTypeId: 'ct_10',
    active: true,
    createdAt: '2026-07-01T08:00:00.000Z',
  });

  db.saveCreditSale({
    id: 'cs-table-1',
    creditSaleNo: 'CS-9101',
    sequenceNumber: 9101,
    date: '2026-07-02',
    customerId,
    customerName: 'Shree Ganesh Fruit Traders',
    items: [
      { id: 'it-1', fruitId: 'f1', fruitName: 'Mango', quantity: 2, unit: 'Crate', rate: 1000, amount: 2000 },
    ],
    productTotal: 2000,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 2000,
    finalAmount: 2000,
    crateOut: 2,
    crateIn: 0,
    crateTypeId: 'ct_10',
    crateName: '10kg Crate',
    crateWeightKg: 10,
    createdAt: '2026-07-02T09:00:00.000Z',
  });

  db.saveCreditSale({
    id: 'cs-table-2',
    creditSaleNo: 'CS-9102',
    sequenceNumber: 9102,
    date: '2026-07-03',
    customerId,
    customerName: 'Shree Ganesh Fruit Traders',
    items: [
      { id: 'it-2', fruitId: 'f2', fruitName: 'Apple', quantity: 3, unit: 'Crate', rate: 1200, amount: 3600 },
    ],
    productTotal: 3600,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 3600,
    finalAmount: 3600,
    crateOut: 3,
    crateIn: 0,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    createdAt: '2026-07-03T09:00:00.000Z',
  });

  // Also add an issued+returned crate type with net 0 balance (15 kg) to ensure 0-quantity rows are hidden
  db.saveCrateTransaction({
    id: 'ct-zero-out',
    customerId,
    customerName: 'Shree Ganesh Fruit Traders',
    date: '2026-07-04',
    referenceType: 'Manual Adjustment',
    referenceNo: 'CR-001',
    crateTypeId: 'ct3',
    crateName: '15 KG Wooden Peti',
    inQuantity: 0,
    outQuantity: 2,
    balanceQuantity: 0,
    weightKgPerCrate: 15,
    totalKg: 30,
    notes: 'Issued 15kg',
    createdAt: '2026-07-04T09:00:00.000Z',
  });
  db.saveCrateTransaction({
    id: 'ct-zero-in',
    customerId,
    customerName: 'Shree Ganesh Fruit Traders',
    date: '2026-07-04',
    referenceType: 'Return',
    referenceNo: 'CR-002',
    crateTypeId: 'ct3',
    crateName: '15 KG Wooden Peti',
    inQuantity: 2,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 15,
    totalKg: 30,
    notes: 'Returned 15kg',
    createdAt: '2026-07-04T10:00:00.000Z',
  });

  const stmt5 = getCustomerCrateStatement(customerId);
  const { rows: rows5, totalCrates: total5 } = buildCrateSizeBreakdownRows(stmt5.typeBalances);
  check(
    total5 === 5 &&
      rows5.length === 2 &&
      rows5[0].sizeLabel === '10 kg' &&
      rows5[0].quantity === 2 &&
      rows5[1].sizeLabel === '20 kg' &&
      rows5[1].quantity === 3,
    'buildCrateSizeBreakdownRows produces ascending 10 kg (2) and 20 kg (3) rows with TOTAL CRATES = 5 and hides 0-quantity sizes'
  );

  const html5 = renderToStaticMarkup(
    React.createElement(ReturnAdjustmentCrateDetailsTable, { typeBalances: stmt5.typeBalances })
  );
  const text5 = stripHtml(html5);
  check(
    text5.includes('Crate 5') &&
      text5.includes('SIZE QUANTITY') &&
      text5.includes('10 kg 2') &&
      text5.includes('20 kg 3') &&
      text5.includes('TOTAL CRATES 5') &&
      !text5.includes('Crate Details') &&
      !text5.includes('Ref No') &&
      !text5.includes('15 kg') &&
      !text5.includes('24 kg'),
    'ReturnAdjustmentCrateDetailsTable renders minimal Crate 5 header, SIZE/QUANTITY columns, 10 kg (2), 20 kg (3), and TOTAL CRATES 5'
  );

  // 2. Dynamic future crate size support: add 30 kg, 40 kg, 50 kg dynamically
  db.saveCrateType({ id: 'ct_50', name: '50kg Crate', defaultWeightKg: 50, description: '50kg Crate' });
  db.saveCrateType({ id: 'ct_30', name: '30kg Crate', defaultWeightKg: 30, description: '30kg Crate' });
  db.saveCrateType({ id: 'ct_40', name: '40kg Crate', defaultWeightKg: 40, description: '40kg Crate' });

  db.saveCrateTransaction({
    id: 'ct-30-out',
    customerId,
    customerName: 'Shree Ganesh Fruit Traders',
    date: '2026-07-05',
    referenceType: 'Manual Adjustment',
    referenceNo: 'CR-030',
    crateTypeId: 'ct_30',
    crateName: '30kg Crate',
    inQuantity: 0,
    outQuantity: 1,
    balanceQuantity: 0,
    weightKgPerCrate: 30,
    totalKg: 30,
    notes: 'Issued 30kg',
    createdAt: '2026-07-05T09:00:00.000Z',
  });

  const stmt6 = getCustomerCrateStatement(customerId);
  const html6 = renderToStaticMarkup(
    React.createElement(ReturnAdjustmentCrateDetailsTable, { typeBalances: stmt6.typeBalances })
  );
  const text6 = stripHtml(html6);
  const idx10 = text6.indexOf('10 kg 2');
  const idx20 = text6.indexOf('20 kg 3');
  const idx30 = text6.indexOf('30 kg 1');
  check(
    text6.includes('Crate 6') &&
      idx10 !== -1 &&
      idx20 > idx10 &&
      idx30 > idx20 &&
      text6.includes('TOTAL CRATES 6') &&
      !text6.includes('40 kg') &&
      !text6.includes('50 kg'),
    'Adding 30 kg crate type dynamically inserts 30 kg (1) below 20 kg and updates Crate/TOTAL CRATES to 6 while omitting 0-qty 40/50 kg'
  );

  db.saveCrateTransaction({
    id: 'ct-50-out',
    customerId,
    customerName: 'Shree Ganesh Fruit Traders',
    date: '2026-07-06',
    referenceType: 'Manual Adjustment',
    referenceNo: 'CR-050',
    crateTypeId: 'ct_50',
    crateName: '50kg Crate',
    inQuantity: 0,
    outQuantity: 4,
    balanceQuantity: 0,
    weightKgPerCrate: 50,
    totalKg: 200,
    notes: 'Issued 50kg',
    createdAt: '2026-07-06T09:00:00.000Z',
  });
  db.saveCrateTransaction({
    id: 'ct-40-out',
    customerId,
    customerName: 'Shree Ganesh Fruit Traders',
    date: '2026-07-06',
    referenceType: 'Manual Adjustment',
    referenceNo: 'CR-040',
    crateTypeId: 'ct_40',
    crateName: '40kg Crate',
    inQuantity: 0,
    outQuantity: 2,
    balanceQuantity: 0,
    weightKgPerCrate: 40,
    totalKg: 80,
    notes: 'Issued 40kg',
    createdAt: '2026-07-06T10:00:00.000Z',
  });

  const stmt12 = getCustomerCrateStatement(customerId);
  const { rows: rows12, totalCrates: total12 } = buildCrateSizeBreakdownRows(stmt12.typeBalances);
  check(
    total12 === 12 &&
      rows12.map((r) => `${r.sizeLabel}:${r.quantity}`).join(',') ===
        '10 kg:2,20 kg:3,30 kg:1,40 kg:2,50 kg:4',
    '40 kg and 50 kg crate sizes automatically sort in ascending order and sum to Total Crates = 12'
  );

  // 3. Verify change is scoped to Return or Adjustment modal inside CrateStatementView.tsx and removes Ref display clutter
  const viewSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/accounts/CrateStatementView.tsx'),
    'utf8'
  );
  const modalStart = viewSrc.indexOf('Record Crate Return or Adjustment');
  const modalEnd = viewSrc.indexOf('Individual Crate Return / Adjustment Statement Print Modal');
  const modalSlice = viewSrc.slice(modalStart, modalEnd);
  const tableUsageIdx = modalSlice.indexOf('<ReturnAdjustmentCrateDetailsTable');
  check(
    modalStart !== -1 &&
      tableUsageIdx !== -1 &&
      !modalSlice.includes('Ref:') &&
      !modalSlice.includes('Ref No:') &&
      !modalSlice.includes('selectedModalTx.referenceNo') &&
      !modalSlice.includes('tx.referenceNo'),
    'ReturnAdjustmentCrateDetailsTable is rendered inside Return or Adjustment modal without unnecessary Ref No clutter'
  );

  console.log(`\nALL ${passed} TESTS PASSED!`);
}

runTests();
