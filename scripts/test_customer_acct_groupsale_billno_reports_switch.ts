import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/services/db';
import { getCustomerLedger, getAllCustomerOutstandings } from '../src/services/accounting';
import { BillTableCanvas } from '../src/components/common/BillTableCanvas';
import { ReceiptPrintModal } from '../src/components/print/ReceiptPrintModal';
import { SaleProceedPrintModal } from '../src/components/print/SaleProceedPrintModal';
import { CreditSalePrintModal } from '../src/components/print/CreditSalePrintModal';
import { CashSalePrintModal } from '../src/components/print/CashSalePrintModal';
import { CompanyBillProfilesView } from '../src/components/billing/CompanyBillProfilesView';
import { BillHistoryView } from '../src/components/billing/BillHistoryView';
import { CustomerLedgerView } from '../src/components/accounts/CustomerLedgerView';
import { ReportsView } from '../src/components/reports/ReportsView';
import { AddCustomerModal } from '../src/components/modals/AddCustomerModal';
import { CustomerDirectoryView } from '../src/components/master/CustomerDirectoryView';
import { PrintBusinessHeader } from '../src/components/common/PrintBusinessHeader';
import { formatSequence, getTodayIso } from '../src/utils/formatters';
import { DUPLICATE_ACCOUNT_NO_1_ERROR } from '../src/utils/customerAccountUtils';
import { normalizeCustomerLedgerSaleHeading } from '../src/utils/shortPrintUtils';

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
  console.log('=== VERIFYING BILLING PROFILE DEFAULT STATE, CUSTOMER LEDGER ACCOUNT NO., BILL EXCLUSION, AND UNIQUENESS ===\n');

  const todayIso = getTodayIso();
  const custWithAcctId = 'cust-verify-acct1-with';
  const custWithoutAcctId = 'cust-verify-acct1-without';
  const custBlankSpaceAcctId = 'cust-verify-acct1-blankspace';
  const custDupAttemptId = 'cust-verify-acct1-dup-attempt';
  const custConcurrentId = 'cust-verify-acct1-concurrent';
  const newFruitId = 'fruit-verify-groupsale-new';
  const csId1 = 'cs-verify-groupsale-bill-1';
  const csId2 = 'cs-verify-groupsale-bill-2';
  const csId008 = 'cs-verify-groupsale-bill-008';
  const cashId = 'cash-verify-acct1';
  const recId = 'rec-verify-acct1';
  const spId = 'sp-verify-acct1';
  const customProfileId = 'comp-verify-maharashtra';
  const customBillId = 'bill-verify-no-acct';

  const profile = db.getDefaultProfile() || db.getCompanyProfiles()[0];

  // 1. Seed customers with filled, blank, and whitespace Account No.
  db.saveCustomer({
    id: custWithAcctId,
    name: 'Verify Acct Trader With',
    mobile: '9876543210',
    city: 'Bhilai',
    customerTypes: ['credit_sale', 'cash_sale', 'sale_proceeds'],
    openingBalance: 1200,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    accountNo1: '  AC-1009-XYZ  ',
    active: true,
    createdAt: `${todayIso}T05:00:00.000Z`,
  });

  db.saveCustomer({
    id: custWithoutAcctId,
    name: 'Verify Acct Trader Without',
    mobile: '9876543211',
    city: 'Durg',
    customerTypes: ['credit_sale', 'cash_sale', 'sale_proceeds'],
    openingBalance: 500,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    active: true,
    createdAt: `${todayIso}T05:10:00.000Z`,
  });

  db.saveCustomer({
    id: custBlankSpaceAcctId,
    name: 'Verify Acct Trader Whitespace',
    mobile: '9876543212',
    customerTypes: ['credit_sale'],
    openingBalance: 0,
    openingBalanceType: 'debit',
    openingCrateBalance: 0,
    accountNo1: '   ',
    active: true,
    createdAt: `${todayIso}T05:20:00.000Z`,
  });

  try {
    // =========================================================================
    // PART 0: Billing Profile – Default State = Blank (No Auto-Selection)
    // =========================================================================
    console.log('0. Add New Billing Profile – Blank Default State');
    const profileViewSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/billing/CompanyBillProfilesView.tsx'),
      'utf-8'
    );
    check(
      !profileViewSrc.includes("useState('Maharashtra')") &&
        !profileViewSrc.includes("setState('Maharashtra')") &&
        profileViewSrc.includes("const [state, setState] = useState('')") &&
        profileViewSrc.includes("setState('')"),
      'CompanyBillProfilesView keeps State completely blank by default and in openAdd()'
    );

    db.saveCompanyProfile({
      id: customProfileId,
      name: 'Verify Blank State Traders',
      address: 'Market Yard Plot 12',
      city: 'Nagpur',
      state: '',
      pincode: '440001',
      mobile: '9988776655',
      isDefault: false,
      createdAt: `${todayIso}T05:30:00.000Z`,
    });
    const savedBlankProfile = db.getCompanyProfiles().find((p) => p.id === customProfileId)!;
    const profilesListBlankHtml = renderToStaticMarkup(React.createElement(CompanyBillProfilesView));
    const headerBlankState = renderToStaticMarkup(
      React.createElement(PrintBusinessHeader, { profile: savedBlankProfile })
    );
    check(
      Boolean(savedBlankProfile) &&
        savedBlankProfile.state === '' &&
        !profilesListBlankHtml.includes('Nagpur, ,') &&
        !headerBlankState.includes('Maharashtra'),
      'Billing profile saved with blank State does not auto-fill any state on profile card or bills'
    );

    db.saveCompanyProfile({
      ...savedBlankProfile,
      state: 'Chhattisgarh',
    });
    const editedProfile = db.getCompanyProfiles().find((p) => p.id === customProfileId)!;
    const headerWithCg = renderToStaticMarkup(
      React.createElement(PrintBusinessHeader, { profile: editedProfile })
    );
    check(
      Boolean(editedProfile) && editedProfile.state === 'Chhattisgarh' && headerWithCg.includes('Chhattisgarh'),
      'Billing profile State can be manually entered/changed and reflects in saved record and bills'
    );

    // =========================================================================
    // PART 1: Account No. – Customer Ledger Display & Bill Print Exclusion
    // =========================================================================
    console.log('\n1. Account No. – Customer Ledger Display & Complete Exclusion from Bills');

    const storedWithAcct = db.getCustomerById(custWithAcctId);
    const storedWithoutAcct = db.getCustomerById(custWithoutAcctId);
    const storedWhitespaceAcct = db.getCustomerById(custBlankSpaceAcctId);
    check(
      storedWithAcct?.accountNo1 === 'AC-1009-XYZ',
      'Filled Account No. is trimmed and saved on customer record'
    );
    check(
      storedWithoutAcct !== undefined &&
        storedWithoutAcct.accountNo1 === undefined &&
        storedWhitespaceAcct !== undefined &&
        storedWhitespaceAcct.accountNo1 === undefined,
      'Multiple customers with blank / whitespace Account No. save cleanly as undefined'
    );

    const addModalHtml = renderToStaticMarkup(
      React.createElement(AddCustomerModal, {
        isOpen: true,
        onClose: () => {},
        onCustomerCreated: () => {},
      })
    );
    check(
      addModalHtml.includes('Account No.') && !addModalHtml.includes('Account No. 1'),
      'Create New Customer modal includes optional Account No. field (not auto-generated)'
    );

    const dirHtml = renderToStaticMarkup(React.createElement(CustomerDirectoryView));
    check(
      dirHtml.includes('Account No.: AC-1009-XYZ') &&
        !dirHtml.includes('Account No. 1') &&
        !dirHtml.includes('Account No.:    '),
      'Customer Directory displays Account No. badge only when non-empty'
    );

    // Customer Ledger screen: Account No. shown beside/below Phone / Mobile when set; omitted when blank
    const clWithAcctHtml = renderToStaticMarkup(
      React.createElement(CustomerLedgerView, { initialCustomerId: custWithAcctId })
    );
    const clPhoneIdx = clWithAcctHtml.indexOf('Phone / Mobile');
    const clAcctIdx = clWithAcctHtml.indexOf('Account No.');
    const clAddrIdx = clWithAcctHtml.indexOf('Address &amp; City');
    check(
      clPhoneIdx !== -1 &&
        clAcctIdx !== -1 &&
        clAcctIdx > clPhoneIdx &&
        (clAddrIdx === -1 || clAcctIdx < clAddrIdx) &&
        clWithAcctHtml.includes('AC-1009-XYZ'),
      'Customer Ledger displays Account No. directly beside/below Phone / Mobile when present'
    );

    const clWithoutAcctHtml = renderToStaticMarkup(
      React.createElement(CustomerLedgerView, { initialCustomerId: custWithoutAcctId })
    );
    const clBlankSpaceAcctHtml = renderToStaticMarkup(
      React.createElement(CustomerLedgerView, { initialCustomerId: custBlankSpaceAcctId })
    );
    check(
      !clWithoutAcctHtml.includes('Account No.') && !clBlankSpaceAcctHtml.includes('Account No.'),
      'Customer Ledger displays NO Account No. label or placeholder when blank or whitespace'
    );

    // BillTableCanvas must NEVER display Account No. even when customerAccountNo1 is provided
    const billCanvasWith = renderToStaticMarkup(
      React.createElement(BillTableCanvas, {
        profile,
        saleType: 'CREDIT SALE',
        billNumber: 'Credit Sale No. 901',
        date: todayIso,
        customerName: 'Verify Acct Trader With',
        customerAccountNo1: storedWithAcct?.accountNo1,
        items: [{ id: 'i1', fruitId: 'f1', fruitName: 'Apple', quantity: 2, unit: 'Box', rate: 500, amount: 1000 }],
        productTotal: 1000,
        finalAmount: 1000,
      })
    );
    check(
      !billCanvasWith.includes('Account No.') && !billCanvasWith.includes('AC-1009-XYZ'),
      'BillTableCanvas omits Account No. label and value even when customer has Account No.'
    );

    const billCanvasBlank = renderToStaticMarkup(
      React.createElement(BillTableCanvas, {
        profile,
        saleType: 'CREDIT SALE',
        billNumber: 'Credit Sale No. 902',
        date: todayIso,
        customerName: 'Verify Acct Trader Without',
        customerAccountNo1: storedWithoutAcct?.accountNo1,
        items: [{ id: 'i2', fruitId: 'f1', fruitName: 'Apple', quantity: 2, unit: 'Box', rate: 500, amount: 1000 }],
        productTotal: 1000,
        finalAmount: 1000,
      })
    );
    check(
      !billCanvasBlank.includes('Account No.'),
      'BillTableCanvas omits Account No. label and placeholder when blank'
    );

    // Print modals: CreditSalePrintModal, CashSalePrintModal, ReceiptPrintModal, SaleProceedPrintModal
    const saleWithAcct = {
      id: csId1,
      creditSaleNo: 'Group Sale No. 901',
      sequenceNumber: 901,
      saleType: 'group' as const,
      isGroupSale: true,
      date: todayIso,
      customerId: custWithAcctId,
      customerName: 'Verify Acct Trader With',
      items: [{ id: 'it-1', fruitId: 'f1', fruitName: 'Papaya', quantity: 5, unit: 'Crate', rate: 200, amount: 1000 }],
      productTotal: 1000,
      expenses: [],
      expenseTotal: 0,
      totalDebit: 1000,
      finalAmount: 1000,
      crateOut: 5,
      crateIn: 0,
      crateTypeId: 'ct_20',
      crateName: '20kg Crate',
      crateWeightKg: 20,
      createdAt: `${todayIso}T09:00:00.000Z`,
    };
    const csModalWith = renderToStaticMarkup(
      React.createElement(CreditSalePrintModal, { isOpen: true, creditSale: saleWithAcct, onClose: () => {} })
    );
    check(
      !csModalWith.includes('Account No.') && !csModalWith.includes('AC-1009-XYZ'),
      'CreditSalePrintModal does NOT print customer Account No. even when set'
    );

    const cashSaleWith = {
      id: cashId,
      cashSaleNo: 'Cash Sale No. 901',
      sequenceNumber: 901,
      date: todayIso,
      customerId: custWithAcctId,
      customerName: 'Verify Acct Trader With',
      items: [{ id: 'ci-1', fruitId: 'f1', fruitName: 'Banana', quantity: 2, unit: 'Crate', rate: 300, amount: 600 }],
      productTotal: 600,
      expenses: [],
      expenseTotal: 0,
      totalAmount: 600,
      finalAmount: 600,
      paymentMode: 'Cash' as const,
      paymentStatus: 'Paid' as const,
      receivedAmount: 600,
      crateOut: 0,
      crateIn: 0,
      crateWeightKg: 20,
      createdAt: `${todayIso}T09:15:00.000Z`,
    };
    const cashModalWith = renderToStaticMarkup(
      React.createElement(CashSalePrintModal, { isOpen: true, cashSale: cashSaleWith, onClose: () => {} })
    );
    check(
      !cashModalWith.includes('Account No.') && !cashModalWith.includes('AC-1009-XYZ'),
      'CashSalePrintModal does NOT print customer Account No. even when set'
    );

    const recModalWith = renderToStaticMarkup(
      React.createElement(ReceiptPrintModal, {
        isOpen: true,
        receipt: {
          id: recId,
          receiptNo: 'Receipt No. 901',
          sequenceNumber: 901,
          date: todayIso,
          customerId: custWithAcctId,
          customerName: 'Verify Acct Trader With',
          amount: 500,
          paymentMode: 'Cash',
          createdAt: `${todayIso}T09:30:00.000Z`,
        },
        onClose: () => {},
      })
    );
    check(
      !recModalWith.includes('Account No.') && !recModalWith.includes('AC-1009-XYZ'),
      'ReceiptPrintModal does NOT print customer Account No. even when set'
    );

    const spModalWith = renderToStaticMarkup(
      React.createElement(SaleProceedPrintModal, {
        isOpen: true,
        proceeds: {
          id: spId,
          proceedsNo: 'Sale Proceed No. 901',
          sequenceNumber: 901,
          date: todayIso,
          challanDate: todayIso,
          customerId: custWithAcctId,
          customerName: 'Verify Acct Trader With',
          items: [{ id: 'spi-1', fruitId: 'f1', fruitName: 'Apple', quantity: 10, unit: 'Box', rate: 500, amount: 5000 }],
          quantity: 10,
          unit: 'Box',
          rate: 500,
          amount: 5000,
          expenses: [],
          totalExpense: 0,
          netAmount: 5000,
          difference: 0,
          createdAt: `${todayIso}T09:40:00.000Z`,
        },
        onClose: () => {},
      })
    );
    check(
      !spModalWith.includes('Account No.') && !spModalWith.includes('AC-1009-XYZ'),
      'SaleProceedPrintModal does NOT print customer Account No. even when set'
    );

    // Saved Tax Bill / BillHistoryView must also omit Account No.
    db.saveBill({
      id: customBillId,
      billNo: 'BILL-999',
      sequenceNumber: 999,
      companyProfileId: profile.id,
      companyProfileSnapshot: profile,
      customerId: custWithAcctId,
      customerName: 'Verify Acct Trader With',
      customerAccountNo1: 'AC-1009-XYZ',
      date: todayIso,
      items: [{ id: 'bi-1', fruitId: 'f1', fruitName: 'Apple', quantity: 1, unit: 'Box', rate: 500, amount: 500 }],
      expenses: [],
      subtotal: 500,
      expenseTotal: 0,
      totalAmount: 500,
      status: 'Unpaid',
      createdAt: `${todayIso}T09:45:00.000Z`,
    });
    const billHistoryHtml = renderToStaticMarkup(React.createElement(BillHistoryView));
    const createBillSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/billing/CreateBillView.tsx'),
      'utf-8'
    );
    check(
      !billHistoryHtml.includes('Account No.') &&
        !billHistoryHtml.includes('AC-1009-XYZ') &&
        !createBillSrc.includes('Account No.'),
      'BillHistoryView and CreateBillView do NOT render Account No. on bills or printouts'
    );

    // =========================================================================
    // PART 2: Account No. 1 – Database & Application Uniqueness Enforcement
    // =========================================================================
    console.log('\n2. Account No. 1 – Uniqueness Validation (Duplicate, Case, Trim, Edit Own)');

    check(
      db.isAccountNo1Unique('ac-1009-xyz') === false &&
        db.isAccountNo1Unique('  AC-1009-xyz  ') === false &&
        db.isAccountNo1Unique('AC-1009-XYZ', custWithAcctId) === true &&
        db.isAccountNo1Unique('') === true &&
        db.isAccountNo1Unique('   ') === true,
      'db.isAccountNo1Unique checks case-insensitively with space trimming, excludes own customer ID, and allows blanks'
    );

    let dupExactError = '';
    try {
      db.saveCustomer({
        id: custDupAttemptId,
        name: 'Duplicate Exact Test',
        mobile: '9000000001',
        customerTypes: ['credit_sale'],
        openingBalance: 0,
        openingBalanceType: 'debit',
        openingCrateBalance: 0,
        accountNo1: 'AC-1009-XYZ',
        active: true,
        createdAt: `${todayIso}T09:50:00.000Z`,
      });
    } catch (err: any) {
      dupExactError = err?.message || '';
    }
    check(
      dupExactError === DUPLICATE_ACCOUNT_NO_1_ERROR && db.getCustomerById(custDupAttemptId) === undefined,
      'Duplicate exact Account No. 1 is blocked at DB level with required error message'
    );

    let dupCaseSpaceError = '';
    try {
      db.saveCustomer({
        id: custConcurrentId,
        name: 'Duplicate Case Space Test',
        mobile: '9000000002',
        customerTypes: ['credit_sale'],
        openingBalance: 0,
        openingBalanceType: 'debit',
        openingCrateBalance: 0,
        accountNo1: '  ac-1009-xyz  ',
        active: true,
        createdAt: `${todayIso}T09:51:00.000Z`,
      });
    } catch (err: any) {
      dupCaseSpaceError = err?.message || '';
    }
    check(
      dupCaseSpaceError === DUPLICATE_ACCOUNT_NO_1_ERROR && db.getCustomerById(custConcurrentId) === undefined,
      'Duplicate case-insensitive / whitespace-padded Account No. 1 is blocked at DB level'
    );

    // Editing customer's own Account No. 1 (retaining same or changing case/spaces) MUST succeed
    let editOwnFailed = false;
    try {
      db.saveCustomer({
        ...storedWithAcct!,
        accountNo1: '  ac-1009-xyz  ',
      });
    } catch {
      editOwnFailed = true;
    }
    check(
      !editOwnFailed && db.getCustomerById(custWithAcctId)?.accountNo1 === 'ac-1009-xyz',
      'Editing an existing customer allows retaining their own Account No. 1'
    );

    // Editing another customer to steal an existing Account No. 1 MUST fail
    let editStealError = '';
    try {
      db.saveCustomer({
        ...storedWithoutAcct!,
        accountNo1: 'AC-1009-XYZ',
      });
    } catch (err: any) {
      editStealError = err?.message || '';
    }
    check(
      editStealError === DUPLICATE_ACCOUNT_NO_1_ERROR &&
        db.getCustomerById(custWithoutAcctId)?.accountNo1 === undefined,
      'Editing another customer to an already-assigned Account No. 1 is blocked'
    );

    const addSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/modals/AddCustomerModal.tsx'),
      'utf-8'
    );
    const dirSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/master/CustomerDirectoryView.tsx'),
      'utf-8'
    );
    check(
      addSrc.includes('DUPLICATE_ACCOUNT_NO_1_ERROR') &&
        addSrc.includes('isAccountNo1Unique') &&
        dirSrc.includes('DUPLICATE_ACCOUNT_NO_1_ERROR') &&
        dirSrc.includes('isAccountNo1Unique(normalizedAccountNo1, editingCustomer.id)'),
      'Create and Edit Customer UI components validate Account No. 1 uniqueness and display exact duplicate error'
    );

    // =========================================================================
    // PART 3: Customer Ledger – Simplified Single Heading 'Credit Sale No. 008'
    // =========================================================================
    console.log('\n3. Customer Ledger – Simplified Single Heading (Credit Sale No. 008)');

    check(
      normalizeCustomerLedgerSaleHeading('Group Sale No. 008') === 'Credit Sale No. 008' &&
        normalizeCustomerLedgerSaleHeading('Credit Sale No. 008') === 'Credit Sale No. 008' &&
        normalizeCustomerLedgerSaleHeading('Group Sale 008') === 'Credit Sale No. 008' &&
        normalizeCustomerLedgerSaleHeading('', 'Group Sale on 12-12-2026') === 'Credit Sale',
      'normalizeCustomerLedgerSaleHeading maps Group Sale / Credit Sale numbers cleanly to "Credit Sale No. XXX"'
    );

    db.saveFruit({
      id: newFruitId,
      name: 'Dragon Fruit Red Special',
      category: 'Exotic',
      defaultUnit: 'Box',
      unit: 'Box',
      crateType: '10kg',
      crateTypeId: 'ct_10',
      crateWeightKg: 10,
      defaultRate: 850,
      active: true,
      createdAt: `${todayIso}T10:00:00.000Z`,
    });

    const seq1 = db.getNextCreditSaleNumber();
    const billNo1 = `Group Sale No. ${formatSequence(seq1, 3)}`;
    const billNo2 = `Group Sale No. ${formatSequence(seq1 + 1, 3)}`;
    const expectedHeading1 = `Credit Sale No. ${formatSequence(seq1, 3)}`;
    const expectedHeading2 = `Credit Sale No. ${formatSequence(seq1 + 1, 3)}`;

    db.saveCreditSalesBatch([
      {
        id: csId008,
        creditSaleNo: 'Group Sale No. 008',
        sequenceNumber: 8,
        saleType: 'group',
        isGroupSale: true,
        date: todayIso,
        customerId: custWithAcctId,
        customerName: 'Verify Acct Trader With',
        items: [{ id: 'gsi-008', fruitId: 'f1', fruitName: 'Papaya', quantity: 5, unit: 'Crate', rate: 200, amount: 1000 }],
        productTotal: 1000,
        expenses: [],
        expenseTotal: 0,
        totalDebit: 1000,
        finalAmount: 1000,
        crateOut: 5,
        crateIn: 0,
        crateTypeId: 'ct_20',
        crateName: '20kg Crate',
        crateWeightKg: 20,
        notes: `Group Sale on ${todayIso}`,
        createdAt: `${todayIso}T10:04:00.000Z`,
      },
      {
        id: csId1,
        creditSaleNo: billNo1,
        sequenceNumber: seq1,
        saleType: 'group',
        isGroupSale: true,
        date: todayIso,
        customerId: custWithAcctId,
        customerName: 'Verify Acct Trader With',
        items: [{ id: 'gsi-1', fruitId: 'f1', fruitName: 'Papaya', quantity: 5, unit: 'Crate', rate: 200, amount: 1000 }],
        productTotal: 1000,
        expenses: [],
        expenseTotal: 0,
        totalDebit: 1000,
        finalAmount: 1000,
        crateOut: 5,
        crateIn: 0,
        crateTypeId: 'ct_20',
        crateName: '20kg Crate',
        crateWeightKg: 20,
        notes: `Group Sale on ${todayIso}`,
        createdAt: `${todayIso}T10:05:00.000Z`,
      },
      {
        id: csId2,
        creditSaleNo: billNo2,
        sequenceNumber: seq1 + 1,
        saleType: 'group',
        isGroupSale: true,
        date: todayIso,
        customerId: custWithAcctId,
        customerName: 'Verify Acct Trader With',
        items: [{ id: 'gsi-2', fruitId: newFruitId, fruitName: 'Dragon Fruit Red Special', quantity: 3, unit: 'Box', rate: 850, amount: 2550 }],
        productTotal: 2550,
        expenses: [],
        expenseTotal: 0,
        totalDebit: 2550,
        finalAmount: 2550,
        crateOut: 0,
        crateIn: 0,
        crateWeightKg: 10,
        notes: `Group Sale on ${todayIso}`,
        createdAt: `${todayIso}T10:06:00.000Z`,
      },
    ]);

    const stored008 = db.getCreditSales().find((c) => c.id === csId008);
    check(
      stored008?.creditSaleNo === 'Group Sale No. 008',
      'Original Group Sale bill number ("Group Sale No. 008") stays untouched in database'
    );

    const ledger = getCustomerLedger(custWithAcctId, { startDate: todayIso, endDate: todayIso });
    const entry1 = ledger.entries.find((e) => e.id === csId1);
    const entry2 = ledger.entries.find((e) => e.id === csId2);
    check(
      entry1?.referenceNo === billNo1 && entry2?.referenceNo === billNo2 && billNo1 !== billNo2,
      'Group Sale transactions carry distinct original bill numbers in Customer Ledger entries'
    );

    const clHtml = renderToStaticMarkup(
      React.createElement(CustomerLedgerView, { initialCustomerId: custWithAcctId })
    );
    const screenSection = clHtml.slice(
      clHtml.indexOf('id="ledger-print-area"'),
      clHtml.indexOf('id="customer-ledger-detailed-print-area"')
    );
    const screenTbody = screenSection.slice(
      screenSection.indexOf('<tbody'),
      screenSection.indexOf('</tbody>')
    );
    const detSection = clHtml.slice(
      clHtml.indexOf('id="customer-ledger-detailed-print-area"'),
      clHtml.indexOf('id="customer-ledger-short-print-area"')
    );
    const shortSection = clHtml.slice(clHtml.indexOf('id="customer-ledger-short-print-area"'));

    check(
      screenTbody.includes('>Credit Sale No. 008<') &&
        screenTbody.includes(`>${expectedHeading1}<`) &&
        screenTbody.includes(`>${expectedHeading2}<`) &&
        !screenTbody.includes('Bill No:') &&
        !screenTbody.includes('Group Sale') &&
        screenTbody.includes('Dragon Fruit Red Special'),
      'Customer Ledger screen renders single "Credit Sale No. 008" heading with no "Bill No:" or "Group Sale" wording'
    );
    check(
      detSection.includes('>Credit Sale No. 008<') &&
        detSection.includes(`>${expectedHeading1}<`) &&
        detSection.includes(`>${expectedHeading2}<`) &&
        !detSection.includes('Bill No:') &&
        !detSection.includes('Group Sale') &&
        detSection.includes('Dragon Fruit Red Special'),
      'Customer Ledger Detailed/A4 Print renders single "Credit Sale No. 008" heading with no "Bill No:" or "Group Sale"'
    );
    check(
      shortSection.includes('>Credit Sale No. 008<') &&
        shortSection.includes(`>${expectedHeading1}<`) &&
        shortSection.includes(`>${expectedHeading2}<`) &&
        !shortSection.includes('Bill No:') &&
        !shortSection.includes('Group Sale'),
      'Customer Ledger Short Print renders single "Credit Sale No. 008" heading with no "Bill No:" or "Group Sale"'
    );

    // =========================================================================
    // PART 4: Account Reports – ON/OFF Switch Regression Check
    // =========================================================================
    console.log('\n4. Account Reports – ON/OFF Information Switch Regression Check');

    const reportsOnHtml = renderToStaticMarkup(
      React.createElement(ReportsView, {
        initialTab: 'customerOutstanding',
        initialShowCustomerSummary: true,
      })
    );
    check(
      reportsOnHtml.includes('>ON<') &&
        reportsOnHtml.includes('Opening (₹)') &&
        reportsOnHtml.includes('Closing Outstanding (₹)'),
      'Account Reports ON state displays summary columns'
    );

    const reportsOffHtml = renderToStaticMarkup(
      React.createElement(ReportsView, {
        initialTab: 'customerOutstanding',
        initialShowCustomerSummary: false,
      })
    );
    const reportTableStart = reportsOffHtml.indexOf('<table');
    const reportTableEnd = reportsOffHtml.indexOf('</table>', reportTableStart);
    const reportTableHtml = reportsOffHtml.slice(reportTableStart, reportTableEnd);
    check(
      reportsOffHtml.includes('>OFF<') &&
        reportTableHtml.includes('Customer Name') &&
        !reportTableHtml.includes('Opening (₹)') &&
        !reportTableHtml.includes('Closing Outstanding (₹)'),
      'Account Reports OFF state displays only Customer Name'
    );

    const outstandings = getAllCustomerOutstandings();
    const withAcctBal = outstandings.find((o) => o.customer.id === custWithAcctId);
    check(
      withAcctBal?.openingBalance === 1200 &&
        withAcctBal?.totalDebit === 4550 &&
        withAcctBal?.closingBalance === 5750,
      'Accounting balances remain completely unchanged'
    );
  } finally {
    db.deleteBill(customBillId);
    db.deleteCompanyProfile(customProfileId);
    db.deleteCreditSale(csId008);
    db.deleteCreditSale(csId1);
    db.deleteCreditSale(csId2);
    db.deleteFruit(newFruitId);
    db.deleteCustomer(custDupAttemptId);
    db.deleteCustomer(custConcurrentId);
    db.deleteCustomer(custWithAcctId);
    db.deleteCustomer(custWithoutAcctId);
    db.deleteCustomer(custBlankSpaceAcctId);
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
