import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getSaleProceedsLedger } from '../src/services/accounting';
import { SaleProceedsLedgerView } from '../src/components/accounts/SaleProceedsLedgerView';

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

  // Use default seeded c2 ('Shree Ganesh Fruit Mart') which has active: true and notes: 'Weekly settling customer'
  const c2 = db.getCustomerById('c2');
  assert(c2, 'Expected seeded customer c2 to exist');
  assert(c2.active === true && c2.notes === 'Weekly settling customer', 'Seeded c2 has active=true and notes=Weekly settling customer');

  const ledgerBefore = getSaleProceedsLedger({ customerId: 'c2' });
  const html = renderToStaticMarkup(
    React.createElement(SaleProceedsLedgerView, { initialCustomerId: 'c2' })
  );
  const text = stripHtml(html);

  check(
    !/>Active</.test(html),
    'Sale Proceeds Ledger Statement removes Active badge'
  );
  check(
    !text.includes('Weekly settling customer') && !html.includes('Weekly settling customer'),
    'Sale Proceeds Ledger Statement removes Weekly settling customer'
  );
  check(
    !text.includes('Period Balance') && !html.includes('Period Balance'),
    'Sale Proceeds Ledger Statement removes Period Balance label'
  );
  check(
    html.includes('>Period<') && text.includes('Period:'),
    'Sale Proceeds Ledger Statement renames Period Balance to Period while preserving Period: print label'
  );
  check(
    text.includes('Shree Ganesh Fruit Mart') &&
      html.includes('id="sale-proceeds-print-area"') &&
      html.includes('id="sale-proceeds-short-print-area"') &&
      text.includes('CLOSING BALANCE :'),
    'Sale Proceeds Ledger Statement retains customer name, print layouts, and Closing Balance'
  );

  const ledgerAfter = getSaleProceedsLedger({ customerId: 'c2' });
  check(
    ledgerAfter.totalDebit === ledgerBefore.totalDebit &&
      ledgerAfter.totalCredit === ledgerBefore.totalCredit &&
      ledgerAfter.closingBalance === ledgerBefore.closingBalance,
    'Sale Proceeds Ledger calculations (Debit, Credit, Closing Balance) remain unchanged'
  );

  console.log(`\nALL ${passed} SALE PROCEEDS LEDGER CLEANUP CHECKS PASSED!`);
}

runTests();
