import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { SaleProceedPrintModal } from '../src/components/print/SaleProceedPrintModal';
import { SaleProceeds } from '../src/types';

function stripHtml(html: string): string {
  return html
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

  // Seed a real customer and real vendor
  const custId = 'cust-sp-name-fix-1';
  db.saveCustomer({
    id: custId,
    name: 'Mahesh Fruit Agencies',
    customerTypes: ['sale_proceeds'],
    mobile: '9826012345',
    address: 'Shop 12, Camp 2',
    city: 'Bhilai',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    active: true,
    createdAt: '2026-08-01T09:00:00.000Z',
  });

  const vendorId = 'vend-sp-name-fix-1';
  db.saveVendor({
    id: vendorId,
    name: 'Himachal Apple Growers',
    contact: '9811122233',
    address: 'Shimla',
    openingBalance: 0,
    openingBalanceType: 'credit',
    active: true,
    createdAt: '2026-08-01T09:00:00.000Z',
  });

  // Case 1: Customer selected, Whole Sale Vendor NOT selected
  const spCustOnly: SaleProceeds = {
    id: 'sp-name-fix-1',
    proceedsNo: 'Sale Proceeds No. 901',
    sequenceNumber: 901,
    date: '2026-08-05',
    challanDate: '2026-08-05',
    customerId: custId,
    customerName: 'Mahesh Fruit Agencies',
    items: [
      {
        id: 'spi-1',
        fruitId: 'f1',
        fruitName: 'Apple',
        quantity: 10,
        unit: 'Crate',
        weight: 200,
        rate: 1000,
        amount: 10000,
      },
    ],
    quantity: 10,
    unit: 'Crate',
    weight: 200,
    rate: 1000,
    amount: 10000,
    expenses: [{ id: 'e1', name: 'Hamali', amount: 100 }],
    totalExpense: 100,
    netAmount: 9900,
    difference: -100,
    createdAt: '2026-08-05T10:00:00.000Z',
  };
  db.saveSaleProceeds(spCustOnly);

  const html1 = renderToStaticMarkup(
    React.createElement(SaleProceedPrintModal, {
      isOpen: true,
      onClose: () => {},
      proceeds: spCustOnly,
    })
  );
  const printArea1 = stripHtml(html1.slice(html1.indexOf('id="mandi-print-area"')));
  check(
    printArea1.includes('M/s: Mahesh Fruit Agencies') &&
      !html1.includes('RAFAT RANA TRADERS') &&
      /Vendor:\s*NO\.:/.test(printArea1),
    'Case 1: Selected Customer / Buyer Name renders in M/s: and unselected Vendor field stays completely blank'
  );

  // Case 2: Neither Customer nor Whole Sale Vendor selected
  const spNeither: SaleProceeds = {
    ...spCustOnly,
    id: 'sp-name-fix-2',
    proceedsNo: 'Sale Proceeds No. 902',
    sequenceNumber: 902,
    customerId: undefined,
    customerName: undefined,
    vendorId: undefined,
    vendorName: undefined,
  };
  db.saveSaleProceeds(spNeither);

  const html2 = renderToStaticMarkup(
    React.createElement(SaleProceedPrintModal, {
      isOpen: true,
      onClose: () => {},
      proceeds: spNeither,
    })
  );
  const printArea2 = stripHtml(html2.slice(html2.indexOf('id="mandi-print-area"')));
  check(
    /M\/s:\s*Vendor:\s*NO\.:/.test(printArea2) &&
      !html2.includes('RAFAT RANA TRADERS') &&
      !printArea2.includes('Mahesh Fruit Agencies') &&
      !printArea2.includes('ABC Customer'),
    'Case 2: Unselected customer and vendor both remain completely blank with zero random or previous names'
  );

  // Case 3: Both Customer and Vendor selected; customer updated in DB
  db.saveCustomer({
    id: custId,
    name: 'Mahesh Fresh Mart',
    customerTypes: ['sale_proceeds'],
    mobile: '9826012345',
    address: 'Shop 12, Camp 2',
    city: 'Bhilai',
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    active: true,
    createdAt: '2026-08-01T09:00:00.000Z',
  });

  const spBoth: SaleProceeds = {
    ...spCustOnly,
    id: 'sp-name-fix-3',
    proceedsNo: 'Sale Proceeds No. 903',
    sequenceNumber: 903,
    customerId: custId,
    customerName: 'Stale Name',
    vendorId,
    vendorName: 'Himachal Apple Growers',
  };
  db.saveSaleProceeds(spBoth);

  const html3 = renderToStaticMarkup(
    React.createElement(SaleProceedPrintModal, {
      isOpen: true,
      onClose: () => {},
      proceeds: spBoth,
    })
  );
  const printArea3 = stripHtml(html3.slice(html3.indexOf('id="mandi-print-area"')));
  check(
    printArea3.includes('M/s: Mahesh Fresh Mart') &&
      printArea3.includes('Vendor: Himachal Apple Growers') &&
      printArea3.includes('10000.00') &&
      printArea3.includes('9900.00'),
    'Case 3: Fetches latest Customer and Vendor names from DB records while preserving exact amounts'
  );

  // Case 4: Draft preview respects unsaved cleared vendor / changed customer
  const draftClearedVendor: SaleProceeds = {
    ...spBoth,
    customerId: undefined,
    customerName: 'Walk-in Buyer',
    vendorId: undefined,
    vendorName: undefined,
  };
  const html4 = renderToStaticMarkup(
    React.createElement(SaleProceedPrintModal, {
      isOpen: true,
      onClose: () => {},
      proceeds: draftClearedVendor,
      isDraftPreview: true,
    })
  );
  const printArea4 = stripHtml(html4.slice(html4.indexOf('id="mandi-print-area"')));
  check(
    printArea4.includes('M/s: Walk-in Buyer') &&
      !printArea4.includes('Himachal Apple Growers') &&
      /Vendor:\s*NO\.:/.test(printArea4),
    'Case 4: Draft preview reflects cleared vendor and updated customer without leaking old DB names'
  );

  // Case 5: Source check ensures RAFAT RANA TRADERS fallback is completely removed
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/print/SaleProceedPrintModal.tsx'),
    'utf-8'
  );
  check(
    !src.includes('RAFAT RANA TRADERS'),
    'SaleProceedPrintModal.tsx contains zero hardcoded RAFAT RANA TRADERS fallback'
  );

  console.log(`\nALL ${passed} SALE PROCEED NAME TESTS PASSED!`);
}

runTests();
