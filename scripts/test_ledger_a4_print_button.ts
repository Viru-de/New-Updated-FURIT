import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { SaleProceedsLedgerView } from '../src/components/accounts/SaleProceedsLedgerView';
import { CrateStatementView } from '../src/components/accounts/CrateStatementView';
import { applyPrintPageSize } from '../src/utils/pdfAndShareEngine';
import { getTodayIso } from '../src/utils/formatters';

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
  console.log('=== VERIFYING A4 PRINT BUTTON IN CUSTOMER LEDGER & SALE PROCEEDS LEDGER ===\n');

  const todayIso = getTodayIso();
  const clCustId = 'cust-a4-print-verify';
  const spCustId = 'cust-sp-a4-print-verify';
  const csId = 'cs-a4-print-verify';
  const spId = 'sp-a4-print-verify';

  db.saveCustomer({
    id: clCustId,
    name: 'A4 Print Customer',
    mobile: '9988776655',
    customerTypes: ['credit_sale'],
    openingBalance: 1000,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    active: true,
    createdAt: `${todayIso}T06:00:00.000Z`,
  });

  db.saveCustomer({
    id: spCustId,
    name: 'A4 Print Vendor',
    mobile: '9988776644',
    customerTypes: ['sale_proceeds'],
    openingBalance: 0,
    openingBalanceType: 'credit',
    openingCrateBalance: 0,
    active: true,
    createdAt: `${todayIso}T06:00:00.000Z`,
  });

  db.saveCreditSale({
    id: csId,
    creditSaleNo: 'Credit Sale No. 801',
    sequenceNumber: 801,
    saleType: 'wholesale',
    isGroupSale: false,
    date: todayIso,
    customerId: clCustId,
    customerName: 'A4 Print Customer',
    items: [
      {
        id: 'a4-it-1',
        fruitId: 'f1',
        fruitName: 'Apple Washington',
        quantity: 4,
        unit: 'Box',
        rate: 1200,
        amount: 4800,
      },
    ],
    productTotal: 4800,
    expenses: [],
    expenseTotal: 0,
    totalDebit: 4800,
    finalAmount: 4800,
    crateOut: 0,
    crateIn: 0,
    crateTypeId: 'ct_20',
    crateName: '20kg Crate',
    crateWeightKg: 20,
    createdAt: `${todayIso}T09:00:00.000Z`,
  });

  db.saveSaleProceeds({
    id: spId,
    proceedsNo: 'Sale Proceed No. 801',
    sequenceNumber: 801,
    date: todayIso,
    challanDate: todayIso,
    customerId: spCustId,
    customerName: 'A4 Print Vendor',
    items: [
      {
        id: 'a4-sp-it-1',
        fruitId: 'f2',
        fruitName: 'Pomegranate',
        quantity: 5,
        unit: 'Box',
        rate: 700,
        amount: 3500,
      },
    ],
    quantity: 5,
    unit: 'Box',
    rate: 700,
    amount: 3500,
    expenses: [],
    totalExpense: 0,
    netAmount: 3500,
    difference: 0,
    createdAt: `${todayIso}T10:00:00.000Z`,
  });

  try {
    // 1. Customer Ledger Statement buttons & complete A4 print area
    const clHtml = renderToStaticMarkup(
      React.createElement(CustomerLedgerView, { initialCustomerId: clCustId })
    );
    check(
      clHtml.includes('Print Ledger') &&
        clHtml.includes('Short Print') &&
        clHtml.includes('Download PDF') &&
        clHtml.includes('A4 Print'),
      'Customer Ledger Statement renders A4 Print alongside existing Print Ledger, Short Print, and Download PDF buttons'
    );

    const clNoCustHtml = renderToStaticMarkup(React.createElement(CustomerLedgerView));
    const clA4BtnMatch = clNoCustHtml.match(/<button[^>]*title="Print complete Customer Ledger statement on A4 Portrait paper"[^>]*>/);
    check(
      Boolean(clA4BtnMatch && clA4BtnMatch[0].includes('disabled=""')),
      'Customer Ledger A4 Print button is properly disabled when no customer is selected'
    );

    // 2. Sale Proceeds Ledger buttons & complete A4 print area
    const spHtml = renderToStaticMarkup(
      React.createElement(SaleProceedsLedgerView, { initialCustomerId: spCustId })
    );
    check(
      spHtml.includes('Print Ledger') &&
        spHtml.includes('Short Print') &&
        spHtml.includes('Download PDF') &&
        spHtml.includes('A4 Print'),
      'Sale Proceeds Ledger renders A4 Print alongside existing Print Ledger, Short Print, and Download PDF buttons'
    );

    // 3. Complete A4 print area contents (headers, columns, data, multi-page attributes)
    const clDetSection = clHtml.slice(
      clHtml.indexOf('id="customer-ledger-detailed-print-area"'),
      clHtml.indexOf('id="customer-ledger-short-print-area"')
    );
    check(
      clDetSection.includes('data-dynamic-page-numbers="true"') &&
        clDetSection.includes('DATE') &&
        clDetSection.includes('PARTICULARS') &&
        clDetSection.includes('DEBIT') &&
        clDetSection.includes('CREDIT') &&
        clDetSection.includes('BALANCE') &&
        clDetSection.includes('Apple Washington') &&
        clDetSection.includes('4800.00') &&
        clDetSection.includes('5800.00 Dr'),
      'Customer Ledger A4 print area includes full details, 5-column headers, items, debit/credit/balance, and dynamic multi-page pagination attribute'
    );

    const spDetSection = spHtml.slice(spHtml.indexOf('id="sale-proceeds-print-area"'));
    check(
      spDetSection.includes('data-dynamic-page-numbers="true"') &&
        spDetSection.includes('DATE') &&
        spDetSection.includes('PARTICULARS') &&
        spDetSection.includes('DEBIT') &&
        spDetSection.includes('CREDIT') &&
        spDetSection.includes('BALANCE') &&
        spDetSection.includes('POMEGRANATE') === false &&
        spDetSection.includes('Pomegranate') &&
        spDetSection.includes('3500.00 Cr'),
      'Sale Proceeds A4 print area includes full details, 5-column headers, items, debit/credit/balance, and dynamic multi-page pagination attribute'
    );

    // 4. Source handler wiring & untouched Crate Statement
    const clSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/accounts/CustomerLedgerView.tsx'),
      'utf-8'
    );
    const spSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/accounts/SaleProceedsLedgerView.tsx'),
      'utf-8'
    );
    check(
      clSrc.includes("const handleA4Print = () => {\n    triggerPrint('a4', 'customer-ledger-detailed-print-area');") &&
        spSrc.includes("const handleA4Print = () => {\n    triggerPrint('a4', 'sale-proceeds-print-area');"),
      'Both handleA4Print handlers trigger A4 print for their complete ledger print areas'
    );

    const crateHtml = renderToStaticMarkup(
      React.createElement(CrateStatementView, { initialCustomerId: clCustId })
    );
    check(
      !crateHtml.includes('A4 Print</button>') && !crateHtml.includes('A4 Portrait'),
      'Crate Statement was not modified (only Customer Ledger Statement and Sale Proceeds Ledger have A4 Print)'
    );

    // 5. Verify @page CSS generated by applyPrintPageSize for A4 Portrait
    const mockStyleEl: { id: string; textContent: string } = { id: '', textContent: '' };
    const origDoc = (globalThis as any).document;
    (globalThis as any).document = {
      getElementById: (id: string) => (id === 'dynamic-print-page-style' ? mockStyleEl : null),
      createElement: () => mockStyleEl,
      head: { appendChild: () => {} },
    };
    try {
      applyPrintPageSize('a4', 'customer-ledger-detailed-print-area');
      const clCss = mockStyleEl.textContent;
      applyPrintPageSize('a4', 'sale-proceeds-print-area');
      const spCss = mockStyleEl.textContent;
      check(
        clCss.includes('size: 210mm 297mm portrait !important;') &&
          clCss.includes('margin: 7mm 6mm 9mm 6mm !important;') &&
          spCss.includes('size: 210mm 297mm portrait !important;') &&
          spCss.includes('margin: 7mm 6mm 9mm 6mm !important;'),
        'applyPrintPageSize enforces 210mm 297mm portrait and multi-page A4 margins for both ledgers'
      );
    } finally {
      (globalThis as any).document = origDoc;
    }

    // 6. Verify paginateDynamicLedgerCloneForPrint repeats thead & colgroup across continuation pages
    const pdfSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/utils/pdfAndShareEngine.ts'),
      'utf-8'
    );
    check(
      pdfSrc.includes('if (colgroup) pageTable.appendChild(colgroup.cloneNode(true));') &&
        pdfSrc.includes('if (thead) pageTable.appendChild(thead.cloneNode(true));') &&
        pdfSrc.includes("pageDiv.style.pageBreakAfter = 'always';"),
      'Multi-page A4 print pagination repeats colgroup & table headers consistently across pages'
    );
  } finally {
    db.deleteSaleProceeds(spId);
    db.deleteCreditSale(csId);
    db.deleteCustomer(spCustId);
    db.deleteCustomer(clCustId);
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
