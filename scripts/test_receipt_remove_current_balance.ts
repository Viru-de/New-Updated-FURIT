import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerLedger } from '../src/services/accounting';
import { ReceiptPrintModal } from '../src/components/print/ReceiptPrintModal';
import { Receipt } from '../src/types';

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function runTests() {
  let passed = 0;
  const check = (cond: boolean, label: string) => {
    assert(cond, `FAILED: ${label}`);
    console.log(`PASS: ${label}`);
    passed++;
  };

  const custId = 'cust-rcpt-no-cur-bal';
  db.saveCustomer({
    id: custId,
    name: 'Anand Fruit Suppliers',
    customerTypes: ['credit_sale'],
    mobile: '9826055667',
    address: 'Shop 4, Fruit Mandi',
    city: 'Raipur',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    crateTypeId: 'ct_20',
    active: true,
    createdAt: '2026-07-01T08:00:00.000Z',
  });

  const receipt: Receipt = {
    id: 'rcpt-remove-bal-1',
    receiptNo: 'Receipt No. 501',
    sequenceNumber: 501,
    customerId: custId,
    customerName: 'Anand Fruit Suppliers',
    date: '2026-07-10',
    paymentMode: 'Cash',
    amount: 5630,
    notes: 'Cash advance received',
    createdAt: '2026-07-10T10:00:00.000Z',
  };
  db.saveReceipt(receipt);

  const ledgerBefore = getCustomerLedger(custId);
  check(ledgerBefore.closingBalance === -5630, 'Customer ledger closing balance (-5630 Cr advance) unchanged');

  for (const size of ['b7', 'b6', 'a5', 'a4'] as const) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('hk_erp_last_paper_size', size);
    }
    const html = renderToStaticMarkup(
      React.createElement(ReceiptPrintModal, {
        isOpen: true,
        onClose: () => {},
        receipt,
      })
    );
    const areaStart = html.indexOf('id="receipt-print-area"');
    const areaHtml = html.slice(areaStart);
    const areaText = stripHtml(areaHtml);

    check(
      !areaText.includes('Customer Current Balance') &&
        !areaText.includes('(Cr - Advance)') &&
        !areaText.includes('(Dr - Due)') &&
        !areaText.includes('(Settled)'),
      `ReceiptPrintModal (${size.toUpperCase()}) omits Customer Current Balance and balance status`
    );

    check(
      areaText.includes('PAYMENT / CASH RECEIPT') &&
        areaText.includes('Receipt No. 501') &&
        areaText.includes('10-07-2026') &&
        areaText.includes('Anand Fruit Suppliers') &&
        areaText.includes('Cash') &&
        areaText.includes('5,630.00') &&
        areaText.includes('Amount in Words'),
      `ReceiptPrintModal (${size.toUpperCase()}) retains receipt number, date, customer name, payment mode, amount, and words`
    );

    // Ensure no empty wrapper between Amount Box and bill-bottom-footer
    const amountLabelIdx = areaHtml.indexOf('Amount Received');
    const bottomFooterIdx = areaHtml.indexOf('class="bill-bottom-footer"');
    const between = areaHtml.slice(amountLabelIdx, bottomFooterIdx);
    check(
      amountLabelIdx !== -1 &&
        bottomFooterIdx !== -1 &&
        !between.includes('border-t border-b'),
      `ReceiptPrintModal (${size.toUpperCase()}) leaves no empty container or blank line after Amount Box`
    );
  }

  const ledgerAfter = getCustomerLedger(custId);
  check(
    ledgerAfter.closingBalance === ledgerBefore.closingBalance &&
      ledgerAfter.totalCredit === ledgerBefore.totalCredit,
    'Customer balance calculations and saved transaction records remain completely unchanged'
  );

  console.log(`\nALL ${passed} RECEIPT PRINT BALANCE REMOVAL CHECKS PASSED!`);
}

runTests();
