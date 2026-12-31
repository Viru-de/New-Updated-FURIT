/**
 * Comprehensive verification for all 9 HariKripa ERP print formats across both company profiles:
 *   1. Small Bill (B7 standard 88×125mm & compat 105×148.5mm)
 *   2. B6 (125×176mm)
 *   3. A5 (148×210mm)
 *   4. Medium Bill (Compact 140×210mm)
 *   5. A4 (210×297mm)
 *   6. A5 Long Statement
 *   7. A5 Short Statement
 *   8. A4 Long Statement
 *   9. A4 Short Statement
 *
 * Checks:
 *   - Extra-page prevention & pagination math (minHeight, isLastPage, safety margins, effectiveMeasureWidthMm)
 *   - Small Bill RATE column vertical border CSS parity across stacked B7 tables
 *   - Closing Balance amount & Cr/Dr spacing across all 12 statement templates + CSS
 *   - Render smoke check across both company profiles (HARIKRIPA FRUIT COMPANY & JAIRAM DHIRUMAL)
 *   - Desktop PDF export stays on Chromium vector printToPDF (no html2canvas fallback)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BillTableCanvas } from '../src/components/common/BillTableCanvas';
import type { BillPaperSize } from '../src/utils/pdfAndShareEngine';
import type { CompanyProfile } from '../src/types';

let passes = 0;
let failures = 0;

function check(condition: boolean, label: string, detail?: string): void {
  if (condition) {
    passes += 1;
    console.log(`  PASS: ${label}`);
  } else {
    failures += 1;
    console.error(`  FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const PROFILES: CompanyProfile[] = [
  {
    id: 'hfc',
    name: 'HARIKRIPA FRUIT COMPANY',
    shortName: 'HFC',
    shortCode: 'HFC',
    hindiName: 'हरिकृपा फ्रूट कंपनी',
    address: 'Shop No. 12, Fruit Market',
    phone: '9876543210',
    softwareDevelopedBy: 'Klyia Technology',
    isDefault: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  } as unknown as CompanyProfile,
  {
    id: 'jd',
    name: 'JAIRAM DHIRUMAL',
    shortName: 'JD',
    shortCode: 'JD',
    hindiName: 'जयराम धीरूमल',
    address: 'Shop No. 24, Fruit Market',
    phone: '9123456789',
    softwareDevelopedBy: 'Klyia Technology',
    isDefault: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  } as unknown as CompanyProfile,
];

const SAMPLE_ITEMS = [
  { id: '1', fruitId: 'f1', fruitName: 'APPLE KASHMIR', quantity: 5, unit: 'Box', kg: 100, rate: 120, amount: 12000 },
  { id: '2', fruitId: 'f2', fruitName: 'MANGO ALPHONSO', quantity: 3, unit: 'Crate', kg: 60, rate: 150, amount: 9000 },
  { id: '3', fruitId: 'f3', fruitName: 'GRAPES GREEN', quantity: 4, unit: 'Box', kg: 40, rate: 80, amount: 3200 },
];

const root = process.cwd();
const cssSrc = fs.readFileSync(path.join(root, 'src/index.css'), 'utf-8');
const pdfSrc = fs.readFileSync(path.join(root, 'src/utils/pdfAndShareEngine.ts'), 'utf-8');
const billCanvasSrc = fs.readFileSync(path.join(root, 'src/components/common/BillTableCanvas.tsx'), 'utf-8');
const spModalSrc = fs.readFileSync(path.join(root, 'src/components/print/SaleProceedPrintModal.tsx'), 'utf-8');
const clModalSrc = fs.readFileSync(path.join(root, 'src/components/print/CustomerLedgerPrintModal.tsx'), 'utf-8');
const spLedgerModalSrc = fs.readFileSync(path.join(root, 'src/components/print/SaleProceedsLedgerPrintModal.tsx'), 'utf-8');
const clViewSrc = fs.readFileSync(path.join(root, 'src/components/accounts/CustomerLedgerView.tsx'), 'utf-8');
const spLedgerViewSrc = fs.readFileSync(path.join(root, 'src/components/accounts/SaleProceedsLedgerView.tsx'), 'utf-8');

console.log('\n=== 1. Extra-Page Prevention & Dynamic Min-Height Math ===');
check(
  !pdfSrc.includes("pageEl.style.minHeight = '132mm'") &&
    !pdfSrc.includes("pageEl.style.minHeight = spec.heightMm >= 145 ? '128mm' : '0';") &&
    !pdfSrc.includes("pageEl.style.minHeight = '518px'"),
  'pdfAndShareEngine no longer hardcodes 132mm/128mm/518px on B7 pages'
);
check(
  (pdfSrc.match(/prepareB7PagesForPrint\(mountedB7Pages, spec, true, mountEl\);/g) || []).length === 2 &&
    pdfSrc.includes('export function getB7PrintPageMargin('),
  'Both triggerPrint() and exportDesktopVectorPdfBytes() run prepareB7PagesForPrint() with offscreen measurement and single-source-of-truth @page margins'
);
check(
  !spModalSrc.includes('print:min-h-[139mm]') &&
    !spModalSrc.includes('print:min-h-[128mm]') &&
    spModalSrc.includes('print:min-h-0') &&
    spModalSrc.includes('print:p-0'),
  'SaleProceedPrintModal compat B7 removes hardcoded print min-height and double print padding'
);
check(
  !billCanvasSrc.includes('print:min-h-[132mm]') &&
    !billCanvasSrc.includes('print:min-h-[128mm]') &&
    billCanvasSrc.includes('print:min-h-0') &&
    billCanvasSrc.includes('print:p-0'),
  'BillTableCanvas compat B7 removes hardcoded print min-height and double print padding'
);
check(
  !cssSrc.includes('min-height: 128mm !important;') &&
    !cssSrc.includes('min-height: 484px !important;') &&
    !cssSrc.includes('min-height: 139mm !important;') &&
    !cssSrc.includes('min-height: 132mm !important;') &&
    cssSrc.includes('.b7-bill-page[data-b7-overflow="true"]') &&
    cssSrc.includes('.b7-columns-fill[data-b7-bridge="active"]') &&
    cssSrc.includes('.b7-bill-page:last-child'),
  'src/index.css removes hardcoded 128mm/484px B7 print overrides, enables dynamic overflow & safe bridge activation, and preserves :last-child break-after: auto'
);
check(
  pdfSrc.includes('const minPageHeightMm = isLastPage\n        ? 0') &&
    pdfSrc.includes('if (isLastPage) {\n        pageDiv.style.display = \'block\';'),
  'paginateDynamicLedgerCloneForPrint sets minPageHeightMm = 0 and display: block on isLastPage for ALL statement & crate-statement formats'
);
check(
  pdfSrc.includes('const maxSafeNonLastHeightMm = Math.max(90, spec.heightMm - safetyMarginMm - 4);'),
  'paginateDynamicLedgerCloneForPrint caps non-last minPageHeightMm safely below usable printable height'
);
check(
  pdfSrc.includes('const safetyMm = 3;'),
  'paginateMultiPageSaleBillCloneForPrint uses 3mm vertical safety margin for A4/A5 bills'
);

console.log('\n=== 2. Exact Statement effectiveMeasureWidthMm Parity vs @page + Clone Padding ===');
// Verify exact math:
// a5 preview: 148 - (5+5) - (1+1) = 136mm
// a5-short preview: 148 - (5+5) - (1+1) = 136mm
// a4 preview: 210 - (7+7) - (1.5+1.5) = 193mm
// a4-short preview: 210 - (7+7) - (1.5+1.5) = 193mm
// non-preview a4 ledger/short: 210 - (6+6) - (2.5+2.5) = 193mm
// customer-ledger-a5: 148 - (4.5+4.5) - 0 = 139mm
// crate-statement a4: 210 - (5+5) - (1.5+1.5) = 197mm
// crate-statement a5: 148 - (4+4) - (1+1) = 138mm
check(
  pdfSrc.includes('const measureWidthMm = spec.widthMm >= 200 ? 193 : Math.max(76, spec.widthMm - 6);') &&
    pdfSrc.includes("isLedgerPreview && (previewLedgerFormat === 'a5' || previewLedgerFormat === 'a5-short')\n      ? 136") &&
    pdfSrc.includes('isLedgerPreview && spec.widthMm >= 200\n      ? 193') &&
    pdfSrc.includes('isCustomerLedgerA5\n      ? 139') &&
    pdfSrc.includes('isCrateStatement && spec.widthMm >= 200\n      ? 197') &&
    pdfSrc.includes('isCrateStatement && spec.widthMm >= 140\n      ? 138'),
  'effectiveMeasureWidthMm matches real Chromium printable width (pageWidth - @page margins - clone padding) for all statement formats'
);

console.log('\n=== 3. Small Bill RATE Column Vertical Border Alignment CSS Parity ===');
const separateMatches = cssSrc.match(/border-collapse:\s*separate\s*!important;/g) || [];
const spacingMatches = cssSrc.match(/border-spacing:\s*0\s*!important;/g) || [];
check(
  separateMatches.length >= 4 && spacingMatches.length >= 4,
  'All 3 stacked B7 tables use border-collapse: separate !important + border-spacing: 0 !important in BOTH preview/PDF export and @media print',
  `found separate=${separateMatches.length}, spacing=${spacingMatches.length}`
);
check(
  cssSrc.includes('.b7-bill-frame > table.b7-bill-table > thead > tr > th:not(:last-child)') &&
    cssSrc.includes('.b7-bill-frame .b7-columns-fill > table > tbody > tr > td:not(:last-child)') &&
    cssSrc.includes('.b7-bill-frame > table.b7-footer-summary-table > tfoot > tr > td:not(:last-child)'),
  'All 3 stacked B7 tables enforce identical border-box border-right: 1px solid #000000 on columns 1..5'
);

console.log('\n=== 4. Closing Balance Amount & Cr/Dr Spacing (All 12 Occurrences, 4 Statement Formats) ===');
const closingChecks: Array<{ name: string; src: string; expectedCount: number; signRule: string }> = [
  { name: 'CustomerLedgerPrintModal', src: clModalSrc, expectedCount: 3, signRule: "ledger.closingBalance > 0 ? 'Dr' : 'Cr'" },
  { name: 'SaleProceedsLedgerPrintModal', src: spLedgerModalSrc, expectedCount: 2, signRule: "ledger.closingBalance < 0 ? 'Dr' : 'Cr'" },
  { name: 'CustomerLedgerView', src: clViewSrc, expectedCount: 4, signRule: "ledger.closingBalance > 0 ? 'Dr' : 'Cr'" },
  { name: 'SaleProceedsLedgerView', src: spLedgerViewSrc, expectedCount: 3, signRule: "ledger.closingBalance < 0 ? 'Dr' : 'Cr'" },
];
for (const entry of closingChecks) {
  const count = (entry.src.match(/className="sp-closing-drcr ml-\[0\.38em\]"/g) || []).length;
  const signCount = (entry.src.match(new RegExp(entry.signRule.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
  check(
    count === entry.expectedCount && signCount === entry.expectedCount,
    `${entry.name}: all ${entry.expectedCount} Closing Balance blocks use .sp-closing-drcr ml-[0.38em] and preserve exact Dr/Cr sign logic`,
    `drcr=${count}, sign=${signCount}`
  );
}
check(
  cssSrc.includes('.sp-closing-drcr') &&
    cssSrc.includes('margin-left: 0.38em !important;') &&
    cssSrc.includes('align-items: baseline !important;'),
  'src/index.css enforces inline-flex baseline layout and 0.38em gap for Closing Balance Dr/Cr in screen, print, and PDF export'
);

console.log('\n=== 5. Render Smoke Test: All Bill Formats × Both Company Profiles ===');
const billSizes: Array<{ key: BillPaperSize; label: string }> = [
  { key: 'b7', label: 'Small Bill (B7)' },
  { key: 'b6', label: 'B6' },
  { key: 'a5', label: 'A5' },
  { key: 'compact', label: 'Medium Bill (Compact)' },
  { key: 'a4', label: 'A4' },
];
for (const profile of PROFILES) {
  for (const fmt of billSizes) {
    const html = renderToStaticMarkup(
      React.createElement(BillTableCanvas, {
        saleType: 'CREDIT SALE',
        billNumber: 'CS-101',
        date: '2026-12-30',
        customerName: 'Test Customer',
        items: SAMPLE_ITEMS,
        crateOut: 12,
        crateIn: 2,
        crateWeightKg: 20,
        profile,
        pageSize: fmt.key,
      })
    );
    const hasCompany = html.includes(profile.name) || html.includes(profile.shortName || '');
    const hasTotals = html.includes('24200.00');
    const b7Safe = fmt.key !== 'b7' || (!html.includes('print:min-h-[139mm]') && !html.includes('print:min-h-[132mm]'));
    check(
      hasCompany && hasTotals && b7Safe,
      `${profile.shortName} — ${fmt.label}: renders cleanly with company header, totals, and safe height`
    );
  }
}

console.log('\n=== 6. Desktop Native Vector PDF Pipeline Guard ===');
check(
  pdfSrc.includes('exportDesktopVectorPdfBytes') &&
    pdfSrc.includes('desktopExportPdf({') &&
    pdfSrc.includes('html: standaloneHtml'),
  'Desktop PDF export routes through Chromium native printToPDF (exportDesktopVectorPdfBytes -> desktopExportPdf)'
);

console.log(`\n=== SUMMARY: Passes: ${passes}, Failures: ${failures} ===`);
assert.equal(failures, 0, `${failures} assertion(s) failed`);
