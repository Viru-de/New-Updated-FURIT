import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { SaleProceedsLedgerView } from '../src/components/accounts/SaleProceedsLedgerView';
import { CrateStatementView } from '../src/components/accounts/CrateStatementView';
import { PrintBusinessHeader } from '../src/components/common/PrintBusinessHeader';
import { CompanyProfile } from '../src/types';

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
  console.log('=== VERIFYING LEDGER PRINT HEADER ADDRESS & CONTACT FONT SIZE ===\n');

  const testProfile: Partial<CompanyProfile> = {
    id: 'prof-header-test',
    shortName: 'HFC',
    name: 'HARIKRIPA FRUIT COMPANY',
    hindiName: 'हरिकृपा फ्रूट कंपनी',
    address: 'Shop-A/6 Wholesale Fruit Market, Camp 2, Power House, Bhilai(C.G.)',
    primaryContactName: 'Vishal',
    mobile: '7566996333',
    alternate1ContactName: 'Ranjeet',
    alternate1Mobile: '9329599950',
    alternate2ContactName: 'Dhirumal',
    alternate2Mobile: '9300910015',
  };

  // 1. Direct PrintBusinessHeader comparison (opt-in ledgerHeaderReadableSize vs default)
  const defaultLedgerHeader = renderToStaticMarkup(
    React.createElement(PrintBusinessHeader, {
      profile: testProfile,
      variant: 'ledger-centered',
    })
  );
  const enlargedLedgerHeader = renderToStaticMarkup(
    React.createElement(PrintBusinessHeader, {
      profile: testProfile,
      variant: 'ledger-centered',
      ledgerHeaderReadableSize: true,
    })
  );

  check(
    defaultLedgerHeader.includes('text-[11px] sm:text-[12px] print:text-[11.5px]') &&
      defaultLedgerHeader.includes('text-[10.5px] sm:text-[11.5px] print:text-[11px]'),
    'Default PrintBusinessHeader preserves existing address (11.5px print) and contact (11px print) sizes for other modules'
  );

  check(
    enlargedLedgerHeader.includes('print-business-header-address') &&
      enlargedLedgerHeader.includes('text-[12.5px] sm:text-[13.5px] print:text-[13.5px]') &&
      enlargedLedgerHeader.includes('text-[12px] sm:text-[13px] print:text-[13px]') &&
      enlargedLedgerHeader.includes('Shop-A/6 Wholesale Fruit Market, Camp 2, Power House, Bhilai(C.G.)') &&
      enlargedLedgerHeader.includes('Vishal: 7566996333') &&
      enlargedLedgerHeader.includes('Ranjeet: 9329599950') &&
      enlargedLedgerHeader.includes('Dhirumal: 9300910015'),
    'Ledger-enabled PrintBusinessHeader increases address (+2px to 13.5px) and contacts (+2px to 13px) while preserving exact text & alignment'
  );

  // 2. Check all 4 print areas across Customer Ledger & Sale Proceeds Ledger (covering all 6 print options)
  const customers = db.getActiveCustomers();
  const clCust = customers[0]?.id;

  const clHtml = renderToStaticMarkup(
    React.createElement(CustomerLedgerView, { initialCustomerId: clCust })
  );
  const clDet = clHtml.slice(
    clHtml.indexOf('id="customer-ledger-detailed-print-area"'),
    clHtml.indexOf('id="customer-ledger-short-print-area"')
  );
  const clShort = clHtml.slice(clHtml.indexOf('id="customer-ledger-short-print-area"'));

  check(
    clDet.includes('text-[12.5px] sm:text-[13.5px] print:text-[13.5px]') &&
      clDet.includes('text-[12px] sm:text-[13px] print:text-[13px]') &&
      !clDet.includes('print:text-[11.5px]'),
    'Customer Ledger Print Ledger & A4 Print (#customer-ledger-detailed-print-area) apply increased address (13.5px) and contact (13px) sizes'
  );

  check(
    clShort.includes('text-[12.5px] sm:text-[13.5px] print:text-[13.5px]') &&
      clShort.includes('text-[12px] sm:text-[13px] print:text-[13px]') &&
      !clShort.includes('print:text-[11.5px]'),
    'Customer Ledger Short Print / Short Ledger (#customer-ledger-short-print-area) applies increased address (13.5px) and contact (13px) sizes'
  );

  const spHtml = renderToStaticMarkup(React.createElement(SaleProceedsLedgerView));
  const spShort = spHtml.slice(
    spHtml.indexOf('id="sale-proceeds-short-print-area"'),
    spHtml.indexOf('id="sale-proceeds-print-area"')
  );
  const spDet = spHtml.slice(spHtml.indexOf('id="sale-proceeds-print-area"'));

  check(
    spDet.includes('text-[12.5px] sm:text-[13.5px] print:text-[13.5px]') &&
      spDet.includes('text-[12px] sm:text-[13px] print:text-[13px]') &&
      !spDet.includes('print:text-[11.5px]'),
    'Sale Proceeds Print Ledger & A4 Print (#sale-proceeds-print-area) apply increased address (13.5px) and contact (13px) sizes'
  );

  check(
    spShort.includes('text-[12.5px] sm:text-[13.5px] print:text-[13.5px]') &&
      spShort.includes('text-[12px] sm:text-[13px] print:text-[13px]') &&
      !spShort.includes('print:text-[11.5px]'),
    'Sale Proceeds Short Print / Short Ledger (#sale-proceeds-short-print-area) applies increased address (13.5px) and contact (13px) sizes'
  );

  // 3. Verify CrateStatementView was NOT altered
  const crateHtml = renderToStaticMarkup(
    React.createElement(CrateStatementView, { initialCustomerId: clCust })
  );
  check(
    !crateHtml.includes('print:text-[13.5px]') && !crateHtml.includes('print:text-[13px]'),
    'Crate Statement header remains completely unchanged'
  );

  // 4. Verify src/index.css retains B7 compact safeguards for narrow PDF/print exports
  const cssSrc = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf-8');
  check(
    cssSrc.includes('[data-pdf-export="true"]#customer-ledger-detailed-print-area[data-paper-size="b7"] .print-business-header--ledger-centered .print-business-header-address') &&
      cssSrc.includes('#erp-isolated-print-mount [data-paper-size="b7"] .print-business-header--ledger-centered .print-business-header-address'),
    'src/index.css preserves compact B7 scaling rules for address and contact lines'
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
