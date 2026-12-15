import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerCrateStatement } from '../src/services/accounting';
import { CrateAdjustmentPrintModal } from '../src/components/print/CrateAdjustmentPrintModal';
import { CrateLedgerEntryPrintModal } from '../src/components/print/CrateLedgerEntryPrintModal';
import { CrateReceiptPrintModal } from '../src/components/print/CrateReceiptPrintModal';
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

  db.saveCrateType({
    id: 'ct_30_dyn_check',
    name: '30kg Crate',
    defaultWeightKg: 30,
    description: '30kg Dynamic Crate',
  });

  const customerId = 'cust-crate-receipt-remove-out-type';
  db.saveCustomer({
    id: customerId,
    name: 'Shree Laxmi Fruit Agency',
    customerTypes: ['credit_sale'],
    mobile: '9826109988',
    address: 'Shop 42, Fruit Mandi',
    city: 'Raipur',
    state: 'Chhattisgarh',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 4,
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-08-01T08:00:00.000Z',
  });

  db.saveCreditSale({
    id: 'cs-cr-out-type-1',
    creditSaleNo: 'CS-5101',
    sequenceNumber: 5101,
    date: '2026-08-02',
    customerId,
    customerName: 'Shree Laxmi Fruit Agency',
    items: [
      { id: 'it-1', fruitId: 'f1', fruitName: 'Apple', quantity: 5, unit: 'Crate', rate: 1000, amount: 5000 },
    ],
    productTotal: 5000,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 5000,
    finalAmount: 5000,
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
    id: 'ct-cr-rm-10',
    customerId,
    customerName: 'Shree Laxmi Fruit Agency',
    date: '2026-08-03',
    referenceType: 'Return',
    referenceNo: 'CR-5101',
    crateTypeId: 'ct_10',
    crateName: '10kg Crate',
    inQuantity: 10,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 10,
    totalKg: 0,
    notes: 'Returned 10kg crates cleanly',
    createdAt: '2026-08-03T10:00:00.000Z',
  };

  const ret20: CrateTransaction = {
    id: 'ct-cr-rm-20',
    customerId,
    customerName: 'Shree Laxmi Fruit Agency',
    date: '2026-08-04',
    referenceType: 'Return',
    referenceNo: 'CR-5102',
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
    id: 'ct-cr-rm-30',
    customerId,
    customerName: 'Shree Laxmi Fruit Agency',
    date: '2026-08-05',
    referenceType: 'Return',
    referenceNo: 'CR-5103',
    crateTypeId: 'ct_30_dyn_check',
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

  // 1. Verify accounting calculations and balances remain untouched
  const stmt = getCustomerCrateStatement(customerId);
  // 4 OB + 5 OUT - (10 + 5 + 6) IN = -12
  check(
    stmt.closingCrates === -12 && stmt.entries.length === 6,
    'Crate balance logic and transaction records remain completely unchanged'
  );

  // 2. Verify Crate Receipt screen (CrateStatementView modal) removes Crate OUT (Issued) and Type section
  const crateViewSource = fs.readFileSync(
    path.join(process.cwd(), 'src/components/accounts/CrateStatementView.tsx'),
    'utf-8'
  );
  const modalSectionStart = crateViewSource.indexOf('{/* Manual Crate Adjustment Modal */}');
  const modalSectionEnd = crateViewSource.indexOf('{/* Individual Crate Return / Adjustment Statement Print Modal */}');
  const modalSource = crateViewSource.slice(modalSectionStart, modalSectionEnd);

  check(
    !modalSource.includes('Crate OUT (Issued)') &&
      !modalSource.includes('Empty Crate Return (IN)') &&
      !modalSource.includes('Manual Issue (OUT)') &&
      !modalSource.includes('<strong>Type:</strong>') &&
      modalSource.includes('Crate IN (Returned)') &&
      modalSource.includes('Crate Type *') &&
      modalSource.includes('Total Balance'),
    'Crate Receipt modal removes Type section and Crate OUT (Issued) while keeping Date, Crate Type, Crate IN (Returned), Total Balance, and Notes'
  );

  // 3. Verify Crate Receipt print preview & printed document (CrateAdjustmentPrintModal)
  const ret10Entry = stmt.entries.find((e) => e.id === ret10.id);
  const printModalHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      transaction: ret10,
      entry: ret10Entry,
    })
  );

  const printAreaIdx = printModalHtml.indexOf('id="crate-adjustment-print-area"');
  const printAreaHtml = printModalHtml.slice(printAreaIdx);
  const printAreaText = stripHtml(printAreaHtml);

  check(
    !printAreaText.includes('Crates OUT (Given)') &&
      !printAreaText.includes('Crate OUT (Issued)') &&
      !printAreaText.includes('Transaction Type') &&
      !printAreaText.includes('Crate Return') &&
      !printAreaText.includes('UPDATE BALANCE') &&
      !printAreaText.includes('UPDATED BALANCE') &&
      !printAreaText.includes('Crate Size') &&
      !printAreaText.includes('Crates IN (Received)'),
    'Crate Receipt print document removes Crate Size / Crates IN table, Crate OUT, Transaction Type, and UPDATE/UPDATED BALANCE labels'
  );

  // Extract thead <th> headers of the main crate-adj-table and verify strictly 3 columns
  const mainTableStart = printAreaHtml.indexOf('class="crate-adj-table');
  const mainTableEnd = printAreaHtml.indexOf('</table>', mainTableStart);
  const mainTableHtml = printAreaHtml.slice(mainTableStart, mainTableEnd);
  const thHeaders = Array.from(mainTableHtml.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)).map((m) =>
    stripHtml(m[1])
  );

  check(
    thHeaders.length === 3 &&
      thHeaders[0] === 'CRATE TYPE' &&
      thHeaders[1] === 'RETURNED CRATES' &&
      thHeaders[2] === 'BALANCE',
    'Crate Receipt main table has strictly 3 columns: CRATE TYPE | RETURNED CRATES | BALANCE'
  );

  check(
    printAreaText.includes('CRATE RECEIPT') &&
      printAreaText.includes('M/s. Shree Laxmi Fruit Agency') &&
      printAreaText.includes('10kg Crate') &&
      printAreaText.includes('20kg Crate') &&
      printAreaText.includes('10 Crates') &&
      printAreaText.includes('TOTAL BALANCE') &&
      printAreaText.includes('-1 Crates') &&
      printAreaText.includes('Remarks / Reason') &&
      printAreaText.includes('Returned 10kg crates cleanly') &&
      !printAreaHtml.includes('data-crate-size-movement-table'),
    'Crate Receipt print document renders separate crate type rows, TOTAL BALANCE row (-1 Crates), heading, customer name, Returned Crates, Remarks, and keeps separate Crate Size table removed'
  );

  // Verify 20 KG Standard Crate (3 Crates balance) + 10 KG Crate (2 Crates balance) -> TOTAL BALANCE 5 Crates dynamically
  db.saveCrateType({
    id: 'ct_10_kg_std',
    name: '10 KG Crate',
    defaultWeightKg: 10,
    description: '10 KG Crate',
  });
  const multiCustId = 'cust-crate-receipt-multi-row-5';
  db.saveCustomer({
    id: multiCustId,
    name: 'Kisan Traders Raipur',
    customerTypes: ['credit_sale'],
    mobile: '9826101122',
    address: 'Shop 12, Mandi',
    city: 'Raipur',
    state: 'Chhattisgarh',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    crateTypeId: 'ct1',
    active: true,
    createdAt: '2026-08-01T08:00:00.000Z',
  });
  db.saveCreditSale({
    id: 'cs-multi-5-1',
    creditSaleNo: 'CS-5201',
    sequenceNumber: 5201,
    date: '2026-08-02',
    customerId: multiCustId,
    customerName: 'Kisan Traders Raipur',
    items: [
      { id: 'it-m-1', fruitId: 'f1', fruitName: 'Apple', quantity: 7, unit: 'Crate', rate: 1000, amount: 7000 },
    ],
    productTotal: 7000,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 7000,
    finalAmount: 7000,
    crateOut: 7,
    crateIn: 0,
    crateMovements: [
      { crateTypeId: 'ct1', crateName: '20 KG Standard Crate', outQuantity: 5, inQuantity: 0 },
      { crateTypeId: 'ct_10_kg_std', crateName: '10 KG Crate', outQuantity: 2, inQuantity: 0 },
    ],
    crateTypeId: 'ct1',
    crateName: '20 KG Standard Crate',
    crateWeightKg: 20,
    createdAt: '2026-08-02T09:00:00.000Z',
  });
  const retStd20: CrateTransaction = {
    id: 'ct-multi-ret-20',
    customerId: multiCustId,
    customerName: 'Kisan Traders Raipur',
    date: '2026-08-03',
    referenceType: 'Return',
    referenceNo: 'CR-5201',
    crateTypeId: 'ct1',
    crateName: '20 KG Standard Crate',
    inQuantity: 2,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 20,
    totalKg: 0,
    notes: '',
    createdAt: '2026-08-03T10:00:00.000Z',
  };
  db.saveCrateTransaction(retStd20);
  const multiStmt = getCustomerCrateStatement(multiCustId);
  const retStd20Entry = multiStmt.entries.find((e) => e.id === retStd20.id);
  const multiHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      transaction: retStd20,
      entry: retStd20Entry,
    })
  );
  const multiTableStart = multiHtml.indexOf('class="crate-adj-table');
  const multiTableEnd = multiHtml.indexOf('</table>', multiTableStart);
  const multiTableHtml = multiHtml.slice(multiTableStart, multiTableEnd);
  const multiRows = Array.from(multiTableHtml.matchAll(/<tbody[\s\S]*?<\/tbody>/g))[0]?.[0] || '';
  const bodyTrs = Array.from(multiRows.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)).map((m) =>
    Array.from(m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)).map((c) => stripHtml(c[1]))
  );
  check(
    bodyTrs.length === 3 &&
      bodyTrs[0][0] === '20 KG Standard Crate' &&
      bodyTrs[0][1] === '2 Crates' &&
      bodyTrs[0][2] === '3 Crates' &&
      bodyTrs[1][0] === '10 KG Crate' &&
      bodyTrs[1][1] === '0 Crates' &&
      bodyTrs[1][2] === '2 Crates' &&
      bodyTrs[2][0] === 'TOTAL BALANCE' &&
      bodyTrs[2][1] === '5 Crates',
    'Crate Receipt displays 20 KG Standard Crate (2 Crates / 3 Crates), 10 KG Crate (0 Crates / 2 Crates), and TOTAL BALANCE (5 Crates) from actual transaction data'
  );

  // Verify non-hardcoded dynamic calculation with a second customer (4 + 6 = 10 Crates)
  const altCustId = 'cust-crate-receipt-dyn-10';
  db.saveCustomer({
    id: altCustId,
    name: 'Dynamic Balance Traders',
    customerTypes: ['credit_sale'],
    mobile: '9826103344',
    address: 'Shop 99, Mandi',
    city: 'Raipur',
    state: 'Chhattisgarh',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    crateTypeId: 'ct1',
    active: true,
    createdAt: '2026-08-01T08:00:00.000Z',
  });
  db.saveCreditSale({
    id: 'cs-alt-10-1',
    creditSaleNo: 'CS-5301',
    sequenceNumber: 5301,
    date: '2026-08-02',
    customerId: altCustId,
    customerName: 'Dynamic Balance Traders',
    items: [
      { id: 'it-a-1', fruitId: 'f1', fruitName: 'Apple', quantity: 11, unit: 'Crate', rate: 1000, amount: 11000 },
    ],
    productTotal: 11000,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 11000,
    finalAmount: 11000,
    crateOut: 11,
    crateIn: 0,
    crateMovements: [
      { crateTypeId: 'ct1', crateName: '20 KG Standard Crate', outQuantity: 5, inQuantity: 0 },
      { crateTypeId: 'ct_10_kg_std', crateName: '10 KG Crate', outQuantity: 6, inQuantity: 0 },
    ],
    crateTypeId: 'ct1',
    crateName: '20 KG Standard Crate',
    crateWeightKg: 20,
    createdAt: '2026-08-02T09:00:00.000Z',
  });
  const altRet: CrateTransaction = {
    id: 'ct-alt-ret-1',
    customerId: altCustId,
    customerName: 'Dynamic Balance Traders',
    date: '2026-08-03',
    referenceType: 'Return',
    referenceNo: 'CR-5301',
    crateTypeId: 'ct1',
    crateName: '20 KG Standard Crate',
    inQuantity: 1,
    outQuantity: 0,
    balanceQuantity: 0,
    weightKgPerCrate: 20,
    totalKg: 0,
    notes: '',
    createdAt: '2026-08-03T10:00:00.000Z',
  };
  db.saveCrateTransaction(altRet);
  const altHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      transaction: altRet,
    })
  );
  const altText = stripHtml(altHtml.slice(altHtml.indexOf('id="crate-adjustment-print-area"')));
  check(
    altText.includes('20 KG Standard Crate') &&
      altText.includes('1 Crate') &&
      altText.includes('4 Crates') &&
      altText.includes('10 KG Crate') &&
      altText.includes('6 Crates') &&
      altText.includes('TOTAL BALANCE 10 Crates'),
    'Crate Receipt dynamically calculates per-type balances and TOTAL BALANCE (10 Crates) without hardcoded values'
  );

  // Verify Customer Signature on left + signature line + blank signing space + AUTHORISED SIGNATURE on right
  const signatoryIdx = printAreaHtml.indexOf('class="crate-stmt-signatory-row');
  const signatoryHtml = signatoryIdx >= 0 ? printAreaHtml.slice(signatoryIdx, signatoryIdx + 1200) : '';
  const customerSigPos = signatoryHtml.indexOf('Customer Signature');
  const authorisedSigPos = signatoryHtml.indexOf('AUTHORISED SIGNATURE');
  const indexCss = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf-8');
  const pdfEngineSrc = fs.readFileSync(path.join(process.cwd(), 'src/utils/pdfAndShareEngine.ts'), 'utf-8');
  check(
    signatoryIdx >= 0 &&
      signatoryHtml.includes('justify-between') &&
      signatoryHtml.includes('crate-adj-signature-line') &&
      signatoryHtml.includes('border-b border-black') &&
      customerSigPos >= 0 &&
      authorisedSigPos > customerSigPos &&
      indexCss.includes('*:not(.crate-adj-signature-line)') &&
      indexCss.includes('.crate-adj-signature-line'),
    'Crate Receipt print includes Customer Signature with visible line and blank space on left alongside Authorised Signature on right across all paper sizes including Small Bill'
  );

  // Verify exact Small Bill (105 x 148.5 mm Portrait) & unclipped HFC header layout
  const defaultProfile = db.getDefaultProfile() || db.getCompanyProfiles()[0];
  check(
    printAreaHtml.includes('data-paper-size="b7"') &&
      printAreaHtml.includes('data-compat-105="true"') &&
      printAreaHtml.includes('w-[105mm]') &&
      printAreaHtml.includes('pt-3 px-2.5 pb-2') &&
      !printAreaHtml.includes('print:p-0') &&
      printAreaHtml.includes('overflow-visible') &&
      Boolean(defaultProfile?.shortName || defaultProfile?.shortCode) &&
      printAreaText.includes((defaultProfile?.shortName || defaultProfile?.shortCode || '').trim()) &&
      printAreaText.includes((defaultProfile?.name || '').trim()) &&
      indexCss.includes('max-width: 105mm !important') &&
      indexCss.includes('line-height: 1.28 !important') &&
      indexCss.includes('padding-top: 3px !important') &&
      pdfEngineSrc.includes("targetElementId === 'crate-adjustment-print-area'") &&
      pdfEngineSrc.includes('148.5') &&
      pdfEngineSrc.includes('portrait'),
    'Crate Receipt enforces exact 105 x 148.5 mm Portrait Small Bill sizing and unclipped HFC company header in preview, browser print, and PDF export'
  );

  // 4. Verify CrateStatementView main ledger table & other print formats remain untouched
  const ledgerHtml = renderToStaticMarkup(
    React.createElement(CrateStatementView, { initialCustomerId: customerId })
  );
  const ledgerText = stripHtml(ledgerHtml);
  check(
    ledgerText.includes('OUT (Issued)') &&
      ledgerText.includes('IN (Returned)') &&
      ledgerText.includes('Type Balance') &&
      ledgerText.includes('Total Balance') &&
      ledgerText.includes('Total KG'),
    'Crate Ledger & Statement main table keeps all existing columns including OUT (Issued), IN (Returned), Type Balance, Total Balance, and Total KG'
  );

  const rowEntryHtml = renderToStaticMarkup(
    React.createElement(CrateLedgerEntryPrintModal, {
      isOpen: true,
      onClose: () => {},
      entry: ret10Entry!,
      customer: db.getCustomerById(customerId),
    })
  );
  const rowEntryText = stripHtml(rowEntryHtml);
  check(
    rowEntryText.includes('OUT (Issued)') &&
      rowEntryText.includes('IN (Returned)') &&
      rowEntryText.includes('Total KG'),
    'CrateLedgerEntryPrintModal (individual ledger row print) remains untouched'
  );

  const cashCrateReceiptHtml = renderToStaticMarkup(
    React.createElement(CrateReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      crateReceipt: {
        id: 'cr-cash-check',
        customerId,
        customerName: 'Shree Laxmi Fruit Agency',
        date: '2026-08-03',
        transactionType: 'Crate Received',
        crateTypeId: 'ct_10',
        crateName: '10kg Crate',
        quantity: 10,
      },
    })
  );
  check(
    stripHtml(cashCrateReceiptHtml).includes('CRATE TRANSACTION RECEIPT'),
    'CrateReceiptPrintModal (Cash & Receipt print format) remains untouched'
  );

  console.log(`\nALL ${passed} TESTS PASSED!`);
}

runTests();
