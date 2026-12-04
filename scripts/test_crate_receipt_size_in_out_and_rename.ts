import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerCrateStatement } from '../src/services/accounting';
import { CrateAdjustmentPrintModal } from '../src/components/print/CrateAdjustmentPrintModal';
import { CrateStatementView } from '../src/components/accounts/CrateStatementView';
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

  // Add dynamic 30 kg crate type
  db.saveCrateType({
    id: 'ct_30_dyn',
    name: '30kg Crate',
    defaultWeightKg: 30,
    description: '30kg Dynamic Crate',
  });

  const customerId = 'cust-crate-receipt-size-test';
  db.saveCustomer({
    id: customerId,
    name: 'Kisan Wholesale Traders',
    customerTypes: ['credit_sale'],
    mobile: '9826112233',
    address: 'Plot 88, Secret Address Road',
    city: 'Durg',
    state: 'Chhattisgarh',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 4, // Should NOT be counted as transaction Crates OUT
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-08-01T08:00:00.000Z',
  });

  // 10 kg: 10 IN, 2 OUT (quantities != weights 100kg / 20kg)
  // 20 kg: 5 IN, 3 OUT
  // 30 kg: 6 IN, 0 OUT (tests dynamic size + zero in one direction)
  db.saveCreditSale({
    id: 'cs-cr-size-1',
    creditSaleNo: 'CS-4101',
    sequenceNumber: 4101,
    date: '2026-08-02',
    customerId,
    customerName: 'Kisan Wholesale Traders',
    items: [
      { id: 'it-1', fruitId: 'f1', fruitName: 'Apple', quantity: 2, unit: 'Crate', rate: 1000, amount: 2000 },
    ],
    productTotal: 2000,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 2000,
    finalAmount: 2000,
    crateOut: 5,
    crateIn: 0,
    crateMovements: [
      { crateTypeId: 'ct_10', crateName: '10kg Crate', outQuantity: 2, inQuantity: 0 },
      { crateTypeId: 'ct_20', crateName: '20kg Crate', outQuantity: 3, inQuantity: 0 },
    ],
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    createdAt: '2026-08-02T09:00:00.000Z',
  });

  const ret10: CrateTransaction = {
    id: 'ct-cr-ret-10',
    customerId,
    customerName: 'Kisan Wholesale Traders',
    date: '2026-08-03',
    referenceType: 'Return',
    referenceNo: 'CR-4101',
    crateTypeId: 'ct_10',
    crateName: '10kg Crate',
    inQuantity: 10,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 10,
    totalKg: 0,
    notes: 'Returned 10kg crates',
    createdAt: '2026-08-03T10:00:00.000Z',
  };

  const ret20: CrateTransaction = {
    id: 'ct-cr-ret-20',
    customerId,
    customerName: 'Kisan Wholesale Traders',
    date: '2026-08-04',
    referenceType: 'Return',
    referenceNo: 'CR-4102',
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    inQuantity: 5,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 20,
    totalKg: 0,
    notes: 'Returned 20kg crates',
    createdAt: '2026-08-04T10:00:00.000Z',
  };

  const ret30: CrateTransaction = {
    id: 'ct-cr-ret-30',
    customerId,
    customerName: 'Kisan Wholesale Traders',
    date: '2026-08-05',
    referenceType: 'Return',
    referenceNo: 'CR-4103',
    crateTypeId: 'ct_30_dyn',
    crateName: '30kg Crate',
    inQuantity: 6,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 30,
    totalKg: 0,
    notes: 'Returned 30kg crates',
    createdAt: '2026-08-05T10:00:00.000Z',
  };

  db.saveCrateTransaction(ret10);
  db.saveCrateTransaction(ret20);
  db.saveCrateTransaction(ret30);

  const stmt = getCustomerCrateStatement(customerId);
  // Balance check: 4 OB + 5 OUT - (10 + 5 + 6) IN = -12
  check(stmt.closingCrates === -12, 'Existing crate balance calculation unchanged');

  const html = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      transaction: ret10,
      entry: stmt.entries.find((e) => e.id === ret10.id),
    })
  );

  const printAreaIdx = html.indexOf('id="crate-adjustment-print-area"');
  const previewHeaderText = stripHtml(html.slice(0, printAreaIdx));
  const printAreaHtml = html.slice(printAreaIdx);
  const printText = stripHtml(printAreaHtml);

  // 1. Customer address removed, name & contact kept
  check(
    !printText.includes('Plot 88') &&
      !printText.includes('Secret Address Road') &&
      !printText.includes('Chhattisgarh') &&
      !printText.includes('Durg') &&
      printText.includes('M/s. Kisan Wholesale Traders') &&
      printText.includes('Contact: 9826112233'),
    'Customer complete address removed from Crate Receipt print preview & document while keeping customer name and contact'
  );

  // 2. Renamed statement consistently across preview & printed heading
  check(
    previewHeaderText.includes('Crate Receipt Print Preview') &&
      !previewHeaderText.includes('Crate Return Print Preview') &&
      printText.includes('CRATE RECEIPT') &&
      !printText.includes('CRATE RETURN STATEMENT'),
    'Crate Return Statement renamed to Crate Receipt in print preview and printed heading'
  );

  // 3. Size-wise IN/OUT table renders 10 kg, 20 kg, and dynamic 30 kg with exact quantities & totals
  const sizeTableStart = printAreaHtml.indexOf('data-crate-size-movement-table="true"');
  const sizeTableEnd = printAreaHtml.indexOf('</table>', sizeTableStart);
  const sizeTableText = stripHtml(printAreaHtml.slice(sizeTableStart, sizeTableEnd));

  check(
    sizeTableText.includes('Crate Size') &&
      sizeTableText.includes('Crates IN (Received)') &&
      sizeTableText.includes('Crates OUT (Given)') &&
      sizeTableText.includes('10 kg 10 2') &&
      sizeTableText.includes('20 kg 5 3') &&
      sizeTableText.includes('30 kg 6 0') &&
      sizeTableText.includes('Total 21 5'),
    'Size-wise IN/OUT table displays dynamic sizes (10 kg, 20 kg, 30 kg), 0 for missing direction, crate quantities (not weights), and separate Totals (21 IN, 5 OUT)'
  );

  // 4. Draft preview includes unsaved draft quantities in size-wise table
  const draftTx: CrateTransaction = {
    id: 'preview-draft-size-check',
    customerId,
    customerName: 'Kisan Wholesale Traders',
    date: '2026-08-06',
    referenceType: 'Manual Adjustment',
    referenceNo: '',
    crateTypeId: 'ct_30_dyn',
    crateName: '30kg Crate',
    inQuantity: 0,
    outQuantity: 4,
    balanceQuantity: -8,
    weightKgPerCrate: 30,
    totalKg: 0,
    notes: 'Draft 30kg out',
    createdAt: '2026-08-06T10:00:00.000Z',
  };
  const draftHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      transaction: draftTx,
    })
  );
  const draftTableStart = draftHtml.indexOf('data-crate-size-movement-table="true"');
  const draftTableEnd = draftHtml.indexOf('</table>', draftTableStart);
  const draftTableText = stripHtml(draftHtml.slice(draftTableStart, draftTableEnd));
  check(
    draftTableText.includes('30 kg 6 4') && draftTableText.includes('Total 21 9'),
    'Draft Crate Receipt preview dynamically adds draft quantities (30 kg OUT +4 -> 6 IN, 4 OUT; Total 21 IN, 9 OUT)'
  );

  // 5. CrateStatementView uses Crate Receipt consistently
  const viewHtml = renderToStaticMarkup(
    React.createElement(CrateStatementView, { initialCustomerId: customerId })
  );
  check(
    viewHtml.includes('Crate Receipt') && !viewHtml.includes('CRATE RETURN STATEMENT'),
    'CrateStatementView uses Crate Receipt consistently'
  );

  const srcModal = fs.readFileSync(
    path.join(process.cwd(), 'src/components/print/CrateAdjustmentPrintModal.tsx'),
    'utf-8'
  );
  check(
    !srcModal.includes('CRATE RETURN STATEMENT'),
    'CrateAdjustmentPrintModal source no longer contains CRATE RETURN STATEMENT'
  );

  console.log(`\nALL ${passed} TESTS PASSED!`);
}

runTests();
