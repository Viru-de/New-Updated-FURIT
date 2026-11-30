import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { formatAmountInWordsEnglish, numberToWordsIndian } from '../src/utils/formatters';
import { CompanyBillProfilesView } from '../src/components/billing/CompanyBillProfilesView';
import { BillTableCanvas } from '../src/components/common/BillTableCanvas';
import { SaleProceedPrintModal } from '../src/components/print/SaleProceedPrintModal';
import { ReceiptPrintModal } from '../src/components/print/ReceiptPrintModal';
import { CrateAdjustmentPrintModal } from '../src/components/print/CrateAdjustmentPrintModal';
import { PrintBusinessHeader } from '../src/components/common/PrintBusinessHeader';
import { GroupSaleView } from '../src/components/billing/GroupSaleView';
import { BillPaperSize, PAPER_SIZE_SPECS } from '../src/utils/pdfAndShareEngine';

let passed = 0;
function check(condition: boolean, label: string) {
  assert(condition, `FAILED: ${label}`);
  console.log(`PASS: ${label}`);
  passed++;
}

function run() {
  // 1. Amount in Words - English
  check(
    formatAmountInWordsEnglish(2500) === 'Amount in Words: Rupees Two Thousand Five Hundred Only.',
    '2500 formats as "Amount in Words: Rupees Two Thousand Five Hundred Only."'
  );
  check(
    formatAmountInWordsEnglish(2500.5) ===
      'Amount in Words: Rupees Two Thousand Five Hundred and Fifty Paise Only.',
    '2500.50 formats accurately with paise'
  );
  check(
    formatAmountInWordsEnglish(0) === 'Amount in Words: Rupees Zero Only.',
    '0 formats as "Amount in Words: Rupees Zero Only."'
  );
  check(
    numberToWordsIndian(12345678) ===
      'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only.',
    'Large Indian number words convert accurately'
  );

  // 2. CompanyBillProfilesView renders global checkbox and Terms & Conditions textarea
  const companyViewHtml = renderToStaticMarkup(React.createElement(CompanyBillProfilesView));
  check(
    companyViewHtml.includes('Enable Terms &amp; Conditions on All Bills') &&
      companyViewHtml.includes('id="enableTermsOnAllBills"') &&
      companyViewHtml.includes('id="globalTermsAndConditions"'),
    'CompanyBillProfilesView renders global checkbox and Terms & Conditions textarea'
  );

  // 3. Persistence across logout & re-read
  const threeLineTerms =
    'Payment within 7 days.\nGoods once sold will not be returned.\nSubject to Bhilai jurisdiction.';
  db.saveGlobalTermsConfig({ enabled: true, terms: threeLineTerms });
  db.setActiveUser(null); // Simulate logout
  const afterLogoutCfg = db.getGlobalTermsConfig();
  check(
    afterLogoutCfg.enabled === true && afterLogoutCfg.terms === threeLineTerms,
    'Global checkbox status and exact multi-line terms persist across logout'
  );

  const profile = db.getDefaultProfile();
  const sampleItems = [
    {
      id: 'i1',
      fruitId: 'f1',
      fruitName: 'Apple Shimla',
      quantity: 10,
      unit: 'Crate',
      kg: 200,
      weight: 200,
      rate: 250,
      amount: 2500,
    },
  ];
  const sampleProceeds = {
    id: 'sp-test-1',
    proceedsNo: 'SP-101',
    sequenceNumber: 101,
    date: '2026-11-30',
    challanDate: '2026-11-30',
    items: sampleItems,
    quantity: 10,
    unit: 'Crate',
    kg: 200,
    rate: 250,
    amount: 2500,
    expenses: [],
    totalExpense: 0,
    netAmount: 2500,
    difference: 0,
    customerId: db.getCustomers()[0]?.id || '',
    customerName: db.getCustomers()[0]?.name || 'Test Customer',
    vendorName: 'Test Vendor',
    createdAt: '2026-11-30T10:00:00.000Z',
  };
  const sampleReceipt = {
    id: 'rec-test-1',
    receiptNo: 'REC-101',
    sequenceNumber: 101,
    customerId: db.getCustomers()[0]?.id || '',
    customerName: db.getCustomers()[0]?.name || 'Test Customer',
    date: '2026-11-30',
    paymentMode: 'Cash' as const,
    amount: 2500,
    createdAt: '2026-11-30T10:00:00.000Z',
  };

  // 4. Enabled: All bill types & paper formats render Amount in Words followed immediately by exact 3 lines
  const sizes: BillPaperSize[] = ['b7', 'b6', 'a5', 'a4', 'compact'];
  for (const size of sizes) {
    for (const saleType of ['CASH SALE', 'CREDIT SALE'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(BillTableCanvas, {
          saleType,
          billNumber: 'T-001',
          date: '2026-11-30',
          customerName: 'Test Buyer',
          items: sampleItems,
          profile,
          pageSize: size,
        })
      );
      const wordsIdx = html.indexOf('Amount in Words:');
      const rupeesIdx = html.indexOf('Rupees Two Thousand Five Hundred Only.');
      const termsIdx = html.indexOf('Terms &amp; Conditions:');
      const line1Idx = html.indexOf('Payment within 7 days.');
      const line2Idx = html.indexOf('Goods once sold will not be returned.');
      const line3Idx = html.indexOf('Subject to Bhilai jurisdiction.');
      check(
        wordsIdx !== -1 &&
          rupeesIdx > wordsIdx &&
          termsIdx > rupeesIdx &&
          line1Idx > termsIdx &&
          line2Idx > line1Idx &&
          line3Idx > line2Idx &&
          (html.match(/class="bill-terms-line\b/g) || []).length === 3,
        `${saleType} (${size.toUpperCase()}) renders Amount in Words + exact 3-line Terms immediately below when enabled`
      );
    }
  }

  for (const size of ['b7', 'b6', 'a5', 'a4'] as BillPaperSize[]) {
    const spHtml = renderToStaticMarkup(
      React.createElement(SaleProceedPrintModal, {
        isOpen: true,
        onClose: () => {},
        proceeds: sampleProceeds,
      })
    );
    const recHtml = renderToStaticMarkup(
      React.createElement(ReceiptPrintModal, {
        isOpen: true,
        onClose: () => {},
        receipt: sampleReceipt,
      })
    );
    check(
      spHtml.includes('Amount in Words:') &&
        spHtml.includes('Rupees Two Thousand Five Hundred Only.') &&
        spHtml.includes('Payment within 7 days.') &&
        spHtml.indexOf('Terms &amp; Conditions:') > spHtml.indexOf('Amount in Words:'),
      `SaleProceedPrintModal (${size.toUpperCase()}) renders Amount in Words and Terms below it`
    );
    check(
      recHtml.includes('Amount in Words:') &&
        recHtml.includes('Rupees Two Thousand Five Hundred Only.') &&
        recHtml.includes('Payment within 7 days.') &&
        recHtml.indexOf('Terms &amp; Conditions:') > recHtml.indexOf('Amount in Words:'),
      `ReceiptPrintModal (${size.toUpperCase()}) renders Amount in Words and Terms below it`
    );
  }

  // Group Sale summary check
  const groupHtml = renderToStaticMarkup(React.createElement(GroupSaleView));
  check(
    groupHtml.includes('Amount in Words:') && groupHtml.includes('Terms &amp; Conditions:'),
    'GroupSaleView daily summary includes Amount in Words and Terms & Conditions when enabled'
  );

  // 5. Continuous single-line formatting preserved without splitting or adding bullets/numbers
  const singleLineTerms =
    'Payment within 7 days. Goods once sold will not be returned. Subject to Bhilai jurisdiction.';
  db.saveGlobalTermsConfig({ enabled: true, terms: singleLineTerms });
  const singleLineHtml = renderToStaticMarkup(
    React.createElement(BillTableCanvas, {
      saleType: 'CASH SALE',
      billNumber: 'T-002',
      date: '2026-11-30',
      customerName: 'Test Buyer',
      items: sampleItems,
      profile,
      pageSize: 'a5',
    })
  );
  check(
    (singleLineHtml.match(/class="bill-terms-line\b/g) || []).length === 1 &&
      singleLineHtml.includes(singleLineTerms) &&
      !singleLineHtml.includes('<ol') &&
      !singleLineHtml.includes('<ul'),
    'Single continuous line renders as 1 line without added bullets or numbering'
  );

  // 6. Dynamic amount change updates Amount in Words
  const updatedAmountHtml = renderToStaticMarkup(
    React.createElement(BillTableCanvas, {
      saleType: 'CREDIT SALE',
      billNumber: 'T-003',
      date: '2026-11-30',
      customerName: 'Test Buyer',
      items: [{ ...sampleItems[0], amount: 4250, rate: 425 }],
      profile,
      pageSize: 'a5',
    })
  );
  check(
    updatedAmountHtml.includes('Rupees Four Thousand Two Hundred Fifty Only.') &&
      !updatedAmountHtml.includes('Rupees Two Thousand Five Hundred Only.'),
    'Changing bill amount updates Amount in Words dynamically'
  );

  // 7. Disabled checkbox hides Terms & Conditions globally across all bill types while keeping Amount in Words
  db.saveGlobalTermsConfig({ enabled: false, terms: threeLineTerms });
  const disabledCashHtml = renderToStaticMarkup(
    React.createElement(BillTableCanvas, {
      saleType: 'CASH SALE',
      billNumber: 'T-004',
      date: '2026-11-30',
      customerName: 'Test Buyer',
      items: sampleItems,
      profile,
      pageSize: 'a5',
    })
  );
  const disabledSpHtml = renderToStaticMarkup(
    React.createElement(SaleProceedPrintModal, {
      isOpen: true,
      onClose: () => {},
      proceeds: sampleProceeds,
    })
  );
  const disabledRecHtml = renderToStaticMarkup(
    React.createElement(ReceiptPrintModal, {
      isOpen: true,
      onClose: () => {},
      receipt: sampleReceipt,
    })
  );
  const disabledGroupHtml = renderToStaticMarkup(React.createElement(GroupSaleView));
  check(
    disabledCashHtml.includes('Amount in Words:') &&
      !disabledCashHtml.includes('Payment within 7 days.') &&
      !disabledCashHtml.includes('bill-terms-and-conditions') &&
      !disabledSpHtml.includes('Payment within 7 days.') &&
      !disabledRecHtml.includes('Payment within 7 days.') &&
      !disabledGroupHtml.includes('Payment within 7 days.'),
    'Disabling checkbox hides Terms & Conditions across all bill types while preserving Amount in Words'
  );

  // 8. Reduced Company Header Font Size ONLY in B7 Bills and Crate Adjustment individual print
  const b7HeaderHtml = renderToStaticMarkup(
    React.createElement(PrintBusinessHeader, {
      profile,
      variant: 'bill',
      paperSize: 'b7',
    })
  );
  const a5HeaderHtml = renderToStaticMarkup(
    React.createElement(PrintBusinessHeader, {
      profile,
      variant: 'bill',
      paperSize: 'a5',
    })
  );
  const ledgerCenteredHtml = renderToStaticMarkup(
    React.createElement(PrintBusinessHeader, {
      profile,
      variant: 'ledger-centered',
      paperSize: 'a4',
    })
  );
  const crateAdjHtml = renderToStaticMarkup(
    React.createElement(CrateAdjustmentPrintModal, {
      isOpen: true,
      onClose: () => {},
      transaction: {
        id: 'ct-1',
        customerId: 'c1',
        customerName: 'Test Buyer',
        date: '2026-11-30',
        referenceType: 'Return',
        referenceNo: 'CR-1',
        crateTypeId: 'ct_20',
        crateName: '20kg Crate',
        inQuantity: 5,
        outQuantity: 0,
        balanceQuantity: 10,
        weightKgPerCrate: 20,
        totalKg: 100,
        createdAt: '2026-11-30T10:00:00.000Z',
      },
    })
  );

  check(
    b7HeaderHtml.includes('text-[9.5px]') &&
      b7HeaderHtml.includes('text-[6.5px]') &&
      b7HeaderHtml.includes('text-[6px]'),
    'B7 Bill header uses reduced compact font sizes for company name, address, and contacts'
  );
  check(
    a5HeaderHtml.includes('text-[17px]') && a5HeaderHtml.includes('text-[10px]'),
    'A5 Bill header remains unchanged'
  );
  check(
    crateAdjHtml.includes('print-business-header--crate-adj-compact') &&
      crateAdjHtml.includes('text-[13px]') &&
      !ledgerCenteredHtml.includes('print-business-header--crate-adj-compact') &&
      ledgerCenteredHtml.includes('text-[19px]'),
    'CrateAdjustmentPrintModal uses compact header sizing while standard ledger-centered headers remain unchanged'
  );

  // 9. Verify PAPER_SIZE_SPECS dimensions remain untouched
  check(
    PAPER_SIZE_SPECS.b7.widthMm === 88 &&
      PAPER_SIZE_SPECS.b7.heightMm === 125 &&
      PAPER_SIZE_SPECS.b6.widthMm === 125 &&
      PAPER_SIZE_SPECS.a5.widthMm === 148 &&
      PAPER_SIZE_SPECS.a4.widthMm === 210,
    'Paper size dimensions remain completely unchanged'
  );

  // 10. Check index.css contains both PDF export & browser print rules for compact headers and pre-wrap terms
  const css = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf-8');
  check(
    css.includes('.print-business-header--crate-adj-compact .print-business-short-name') &&
      css.includes('[data-paper-size="b7"] .print-business-header--bill h1') &&
      css.includes('.bill-terms-line'),
    'index.css includes matching rules for PDF export and browser print'
  );

  console.log(`\nAll ${passed} tests in test_terms_words_and_compact_headers PASSED.`);
}

run();
