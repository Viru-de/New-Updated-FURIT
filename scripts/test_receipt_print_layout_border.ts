import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { ReceiptPrintModal } from '../src/components/print/ReceiptPrintModal';
import { CrateReceiptPrintModal } from '../src/components/print/CrateReceiptPrintModal';
import { PAPER_SIZE_SPECS } from '../src/utils/pdfAndShareEngine';

function runTests() {
  let passed = 0;
  const check = (cond: boolean, label: string) => {
    assert(cond, `FAILED: ${label}`);
    console.log(`PASS: ${label}`);
    passed++;
  };

  const custId = 'cust-receipt-layout-test';
  db.saveCustomer({
    id: custId,
    name: 'Shree Ganesh Fruit Co.',
    customerTypes: ['credit_sale'],
    mobile: '9826100123',
    address: 'Shop 4, Fruit Mandi',
    city: 'Raipur (C.G.)',
    openingBalance: 12000,
    openingBalanceType: 'debit',
    openingCrateBalance: 5,
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-06-01T09:00:00.000Z',
  });

  const sampleReceipt = {
    id: 'rcpt-layout-1',
    receiptNo: 'Receipt No. 105',
    sequenceNumber: 105,
    customerId: custId,
    customerName: 'Shree Ganesh Fruit Co.',
    date: '2026-06-15',
    paymentMode: 'Cash' as const,
    amount: 4500,
    createdAt: '2026-06-15T10:30:00.000Z',
  };

  // 1. Render ReceiptPrintModal and verify outer frame class, 4-sided border, and upward top spacing
  const html = renderToStaticMarkup(
    React.createElement(ReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      receipt: sampleReceipt,
    })
  );

  const areaIdx = html.indexOf('id="receipt-print-area"');
  check(areaIdx !== -1, 'ReceiptPrintModal renders #receipt-print-area');

  const areaTagEnd = html.indexOf('>', areaIdx);
  const areaTag = html.slice(areaIdx, areaTagEnd);
  check(
    areaTag.includes('receipt-framed-print') &&
      areaTag.includes('border border-slate-800') &&
      areaTag.includes('print:border print:border-black') &&
      !areaTag.includes('print:border-none') &&
      areaTag.includes('box-border'),
    'ReceiptPrintModal renders a crisp 4-sided outer border in preview and print'
  );

  check(
    html.includes('pt-2 px-3 pb-3 sm:pt-3 sm:px-6 sm:pb-6'),
    'ReceiptPrintModal moves receipt preview slightly upward with reduced top outer whitespace'
  );

  // 2. Verify existing content, headings, text, fonts, and calculations remain intact
  const textContent = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  check(
    textContent.includes('PAYMENT / CASH RECEIPT') &&
      textContent.includes('Receipt No:') &&
      textContent.includes('Receipt No. 105') &&
      textContent.includes('Received From (M/s)') &&
      textContent.includes('Shree Ganesh Fruit Co.') &&
      textContent.includes('9826100123') &&
      textContent.includes('Payment Mode') &&
      textContent.includes('Cash') &&
      textContent.includes('Amount Received') &&
      textContent.includes('4,500') &&
      textContent.includes('Customer Current Balance:') &&
      textContent.includes('Customer Signature') &&
      textContent.includes('Authorized Signatory'),
    'ReceiptPrintModal preserves all existing content, headings, labels, customer details, and calculations'
  );

  // 3. Verify paper size specs were NOT modified
  check(
    PAPER_SIZE_SPECS.a4.widthMm === 210 &&
      PAPER_SIZE_SPECS.a4.heightMm === 297 &&
      PAPER_SIZE_SPECS.a5.widthMm === 148 &&
      PAPER_SIZE_SPECS.a5.heightMm === 210 &&
      PAPER_SIZE_SPECS.b6.widthMm === 125 &&
      PAPER_SIZE_SPECS.b6.heightMm === 176 &&
      PAPER_SIZE_SPECS.b7.widthMm === 88 &&
      PAPER_SIZE_SPECS.b7.heightMm === 125,
    'Paper size dimensions (A4, A5, B6, Small Bill/B7) remain unchanged'
  );

  // 4. Verify src/index.css & pdfAndShareEngine.ts enforce 4-sided border and upward top positioning ONLY for #receipt-print-area
  const indexCss = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf-8');
  check(
    indexCss.includes('[data-pdf-export="true"]#receipt-print-area') &&
      indexCss.includes('#erp-isolated-print-mount #receipt-print-area.receipt-framed-print') &&
      indexCss.includes('border: 1px solid #000000 !important;') &&
      indexCss.includes('width: calc(100% - 1px) !important;'),
    'src/index.css enforces straight, unclipped 4-sided thin outer border in both print and PDF export for #receipt-print-area'
  );

  const engineSrc = fs.readFileSync(path.join(process.cwd(), 'src/utils/pdfAndShareEngine.ts'), 'utf-8');
  check(
    engineSrc.includes("const isReceiptPrint = targetElementId === 'receipt-print-area'") &&
      engineSrc.includes("const isReceiptClone = clone.id === 'receipt-print-area'") &&
      engineSrc.includes("const isReceiptPdfClone = clonedElement.id === 'receipt-print-area'") &&
      engineSrc.includes("const isReceiptPdf = elementId === 'receipt-print-area'") &&
      engineSrc.includes("isReceiptClone ? '1px solid #000000' : 'none'") &&
      engineSrc.includes("isReceiptPdfClone ? '1px solid #000000' : 'none'"),
    'pdfAndShareEngine.ts preserves thin outer border, balanced padding, and upper-page placement strictly for #receipt-print-area'
  );

  // 5. Verify other print formats (e.g., CrateReceiptPrintModal) remain completely untouched
  const crateHtml = renderToStaticMarkup(
    React.createElement(CrateReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      crateReceipt: {
        id: 'cr-unchanged',
        customerId: custId,
        customerName: 'Shree Ganesh Fruit Co.',
        date: '2026-06-15',
        transactionType: 'Crate Received',
        crateTypeId: 'ct_20',
        crateName: '20kg Crate',
        quantity: 4,
      },
    })
  );
  check(
    crateHtml.includes('id="crate-receipt-print-area"') && !crateHtml.includes('receipt-framed-print'),
    'Other print formats such as CrateReceiptPrintModal (#crate-receipt-print-area) remain untouched'
  );

  console.log(`\nAll ${passed} Receipt Print Layout & Outer Border checks PASSED.`);
}

runTests();
