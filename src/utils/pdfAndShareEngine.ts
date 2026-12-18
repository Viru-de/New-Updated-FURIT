import jsPDF from 'jspdf';
import html2canvas from 'html2canvas-pro';

export type BillPaperSize = 'compact' | 'a4' | 'a5' | 'b6' | 'b7';

export interface PaperSizeSpec {
  id: BillPaperSize;
  name: string;
  dimensionsMm: string;
  widthMm: number;
  heightMm: number;
  description: string;
  warning?: string;
  defaultFor: 'bill' | 'statement';
}

export const PAPER_SIZE_SPECS: Record<BillPaperSize, PaperSizeSpec> = {
  compact: {
    id: 'compact',
    name: 'Compact (Mandi)',
    dimensionsMm: '140 × 210 mm',
    widthMm: 140,
    heightMm: 210,
    description: '',
    defaultFor: 'bill',
  },
  a4: {
    id: 'a4',
    name: 'A4 Standard',
    dimensionsMm: '210 × 297 mm',
    widthMm: 210,
    heightMm: 297,
    description: '',
    defaultFor: 'statement',
  },
  a5: {
    id: 'a5',
    name: 'A5 Medium Bill',
    dimensionsMm: '148 × 210 mm',
    widthMm: 148,
    heightMm: 210,
    description: '',
    defaultFor: 'bill',
  },
  b6: {
    id: 'b6',
    name: 'B6',
    dimensionsMm: '125 × 176 mm',
    widthMm: 125,
    heightMm: 176,
    description: '',
    defaultFor: 'bill',
  },
  b7: {
    id: 'b7',
    name: 'Small Bill',
    dimensionsMm: '88 × 125 mm',
    widthMm: 88,
    heightMm: 125,
    description: 'ISO B7 standard pocket format. Suitable only for very small receipts or compact records.',
    warning: 'Small Bill (88 × 125 mm) has very limited space. Longer bills may require multiple pages or a larger paper size.',
    defaultFor: 'bill',
  },
};

const SESSION_STORAGE_KEY = 'hari_kripa_last_paper_size';

export function getLastSelectedPaperSize(defaultSize: BillPaperSize = 'a5'): BillPaperSize {
  const safeDefault: BillPaperSize = defaultSize === 'compact' ? 'a5' : defaultSize;
  if (typeof window === 'undefined') return safeDefault;
  try {
    const saved = sessionStorage.getItem(SESSION_STORAGE_KEY) as BillPaperSize | null;
    if (saved && saved !== 'compact' && PAPER_SIZE_SPECS[saved]) {
      return saved;
    }
  } catch {
    // sessionStorage unavailable
  }
  return safeDefault;
}

export function saveLastSelectedPaperSize(size: BillPaperSize): void {
  if (typeof window === 'undefined') return;
  try {
    const safeSize: BillPaperSize = size === 'compact' ? 'a5' : size;
    sessionStorage.setItem(SESSION_STORAGE_KEY, safeSize);
  } catch {
    // sessionStorage unavailable
  }
}

/**
 * Resolves effective paper dimensions.
 * Credit Sale and Cash Sale B7 ("Compat") prints carry `data-compat-105="true"` and use 105 × 148.5 mm Portrait,
 * while Sale Proceeds and other sections preserve standard PAPER_SIZE_SPECS.b7 (88 × 125 mm).
 */
export function resolvePaperSizeSpec(
  size: BillPaperSize = 'a5',
  targetElementOrId?: HTMLElement | string | null
): PaperSizeSpec {
  const base = PAPER_SIZE_SPECS[size] || PAPER_SIZE_SPECS.a5;
  if (size !== 'b7') return base;

  let el: HTMLElement | null = null;
  if (typeof targetElementOrId === 'string') {
    el = typeof document !== 'undefined' ? document.getElementById(targetElementOrId) : null;
  } else if (targetElementOrId) {
    el = targetElementOrId;
  } else if (typeof document !== 'undefined') {
    el = document.getElementById('mandi-print-area');
  }

  const isCrateAdjTarget =
    targetElementOrId === 'crate-adjustment-print-area' ||
    (el !== null && el.id === 'crate-adjustment-print-area');

  if (isCrateAdjTarget || (el && el.getAttribute('data-compat-105') === 'true')) {
    return {
      ...base,
      name: 'Small Bill',
      dimensionsMm: '105 × 148.5 mm',
      widthMm: 105,
      heightMm: 148.5,
      description: '',
      warning:
        'Small Bill (105 × 148.5 mm) has compact space. Longer bills may require multiple pages or a larger paper size.',
    };
  }
  return base;
}

let lastAppliedPageTargetId: string | undefined;

/**
 * Dynamically injects an @page stylesheet rule before browser printing so that
 * the printer dialogue respects the selected paper dimensions and margins.
 */
export function applyPrintPageSize(
  size: BillPaperSize = 'a5',
  targetElementId?: string,
  ledgerFormatOverride?: 'a5' | 'a5-short' | 'a4' | 'a4-short'
): void {
  if (typeof document === 'undefined') return;

  const isLedgerPreview =
    targetElementId === 'customer-ledger-preview-print-area' ||
    targetElementId === 'sale-proceeds-preview-print-area';
  const previewLedgerFormat = isLedgerPreview
    ? ledgerFormatOverride ||
      document
        .getElementById(targetElementId!)
        ?.getAttribute('data-ledger-format') ||
      null
    : null;

  const effectiveSize: BillPaperSize =
    isLedgerPreview && previewLedgerFormat
      ? previewLedgerFormat === 'a5' || previewLedgerFormat === 'a5-short'
        ? 'a5'
        : 'a4'
      : size;

  const spec = resolvePaperSizeSpec(effectiveSize, targetElementId);
  let styleEl = document.getElementById('dynamic-print-page-style') as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'dynamic-print-page-style';
  }
  lastAppliedPageTargetId = targetElementId;
  document.head.appendChild(styleEl);

  const isMultiPageLedgerOrReport = Boolean(
    targetElementId &&
      [
        'customer-ledger-detailed-print-area',
        'customer-ledger-preview-print-area',
        'customer-ledger-a5-print-area',
        'customer-ledger-short-print-area',
        'ledger-print-area',
        'sale-proceeds-preview-print-area',
        'sale-proceeds-print-area',
        'sale-proceeds-short-print-area',
        'group-sale-print-summary',
        'crate-statement-print-area',
        'report-print-area',
      ].includes(targetElementId)
  );

  const isReceiptPrint = targetElementId === 'receipt-print-area';
  const isCrateAdjPrint = targetElementId === 'crate-adjustment-print-area';
  const isCustomerLedgerA5 = targetElementId === 'customer-ledger-a5-print-area';
  const isCustomerLedgerShort = targetElementId === 'customer-ledger-short-print-area';
  const saleBillEl =
    targetElementId === 'mandi-print-area' || !targetElementId
      ? document.getElementById(targetElementId || 'mandi-print-area')
      : null;
  const isA5SaleBill =
    effectiveSize === 'a5' &&
    saleBillEl?.getAttribute('data-bill-kind') === 'sale-bill';

  const margins: Record<BillPaperSize, string> = isLedgerPreview
    ? previewLedgerFormat === 'a5'
      ? {
          b7: '4mm 4.5mm 4mm 4.5mm',
          b6: '4mm 4.5mm 4mm 4.5mm',
          a5: '4mm 4.5mm 4mm 4.5mm',
          compact: '4mm 4.5mm 4mm 4.5mm',
          a4: '4mm 4.5mm 4mm 4.5mm',
        }
      : previewLedgerFormat === 'a5-short'
      ? {
          b7: '3.5mm 4mm 4mm 4mm',
          b6: '3.5mm 4mm 4mm 4mm',
          a5: '3.5mm 4mm 4mm 4mm',
          compact: '3.5mm 4mm 4mm 4mm',
          a4: '3.5mm 4mm 4mm 4mm',
        }
      : previewLedgerFormat === 'a4-short'
      ? {
          b7: '7mm 6mm 7mm 6mm',
          b6: '7mm 6mm 7mm 6mm',
          a5: '7mm 6mm 7mm 6mm',
          compact: '7mm 6mm 7mm 6mm',
          a4: '7mm 6mm 7mm 6mm',
        }
      : {
          b7: '3.5mm 4mm 4mm 4mm',
          b6: '3.5mm 4mm 4mm 4mm',
          a5: '3.5mm 4mm 4mm 4mm',
          compact: '3.5mm 4mm 4mm 4mm',
          a4: '7mm 6mm 9mm 6mm',
        }
    : isCustomerLedgerA5
    ? {
        b7: '3mm 3mm 3mm 3mm',
        b6: '4mm 4mm 4mm 4mm',
        a5: '4mm 4.5mm 4mm 4.5mm',
        compact: '4mm 4.5mm 4mm 4.5mm',
        a4: '7mm 6mm 9mm 6mm',
      }
    : isCrateAdjPrint
    ? {
        b7: '3.5mm 3mm 3.5mm 3mm',
        b6: '3mm 3mm 3mm 3mm',
        a5: '2.5mm 3.5mm 3mm 3.5mm',
        compact: '3mm 4mm 3mm 4mm',
        a4: '3mm 5mm 3.5mm 5mm',
      }
    : isReceiptPrint
    ? {
        b7: spec.widthMm === 105 ? '1.5mm 2.5mm 1.5mm 2.5mm' : '1.5mm 2.5mm 1.5mm 2.5mm',
        b6: '1.5mm 3mm 2mm 3mm',
        a5: '2mm 3mm 2.5mm 3mm',
        compact: '1.5mm 4mm 2.5mm 4mm',
        a4: '2mm 5mm 3.5mm 5mm',
      }
    : {
        b7: spec.widthMm === 105 ? '2mm 2.5mm 2mm 2.5mm' : '1.5mm 2.5mm 1.5mm 2.5mm',
        b6: '2mm 3mm 2mm 3mm',
        a5: isA5SaleBill ? '4mm 4mm 3mm 4mm' : '1mm 4mm 2mm 4mm',
        compact: '2mm 4mm 2.5mm 4mm',
        a4: isCustomerLedgerShort
          ? '7mm 6mm 7mm 6mm'
          : isMultiPageLedgerOrReport
          ? '7mm 6mm 9mm 6mm'
          : '1.5mm 5mm 3.5mm 5mm',
      };
  const margin = margins[effectiveSize] || margins.a5;

  if (isLedgerPreview) {
    // Use standard CSS Paged Media keywords (A5 portrait / A4 portrait) because combining
    // explicit mm lengths with `portrait` (e.g. "148mm 210mm portrait") is invalid CSS
    // and causes browser print preview to reject the size and stay on the default paper.
    const namedPageSize = effectiveSize === 'a5' ? 'A5 portrait' : 'A4 portrait';
    styleEl.textContent = `
      @page {
        size: ${namedPageSize};
        margin: ${margin};
      }
      @media print {
        @page {
          size: ${namedPageSize};
          margin: ${margin};
        }
      }
    `;
    return;
  }

  const pageSizeRule =
    effectiveSize === 'a4' || isCrateAdjPrint || isCustomerLedgerA5
      ? `${spec.widthMm}mm ${spec.heightMm}mm portrait`
      : `${spec.widthMm}mm ${spec.heightMm}mm`;

  styleEl.textContent = `
    @media print {
      @page {
        size: ${pageSizeRule} !important;
        margin: ${margin} !important;
      }
    }
  `;
}

export function clearPrintPageSize(targetElementId?: string): void {
  if (typeof document === 'undefined') return;
  const styleEl = document.getElementById('dynamic-print-page-style');
  if (!styleEl) return;
  if (!targetElementId || lastAppliedPageTargetId === targetElementId) {
    lastAppliedPageTargetId = undefined;
    if (typeof styleEl.remove === 'function') {
      styleEl.remove();
    } else if (styleEl.parentNode) {
      styleEl.parentNode.removeChild(styleEl);
    }
  }
}

// Track active print session cleanup so repeat print clicks are never deadlocked if afterprint fails to fire
let isPreparingPrint = false;
let activePrintCleanup: (() => void) | null = null;

/**
 * Stamps dynamic "Page X of Y" footer on every page of a jsPDF document.
 */
export function stampPdfDynamicPageNumbers(
  doc: jsPDF,
  pageCount: number,
  pageWidthMm: number,
  pageHeightMm: number,
  footerLeftText = ''
): void {
  const total = Math.max(1, pageCount);
  const isNarrow = pageWidthMm <= 105;
  const sideMargin = isNarrow ? 4 : 6;
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    const footerLineY = pageHeightMm - (isNarrow ? 6.5 : 8.5);
    const footerTextY = pageHeightMm - (isNarrow ? 3.2 : 4.2);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.2);
    doc.line(sideMargin, footerLineY, pageWidthMm - sideMargin, footerLineY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isNarrow ? 7 : 8.5);
    doc.setTextColor(30, 41, 59);
    if (footerLeftText) {
      doc.text(footerLeftText, sideMargin, footerTextY);
    }
    doc.setFont('helvetica', 'bold');
    doc.text(`Page ${p} of ${total}`, pageWidthMm - sideMargin, footerTextY, { align: 'right' });
  }
}

/**
 * Splits a dynamic-page-numbered ledger clone into printable A4 pages before window.print()
 * so each printed page receives a bottom footer with exact "Page X of Y".
 */
function paginateDynamicLedgerCloneForPrint(
  clone: HTMLElement,
  mountEl: HTMLElement,
  spec: PaperSizeSpec
): void {
  const footerTemplate = clone.querySelector('[data-sp-page-footer="true"]') as HTMLElement | null;
  const table = clone.querySelector('table') as HTMLTableElement | null;
  const tbody = table?.querySelector('tbody') as HTMLTableSectionElement | null;
  if (!footerTemplate || !table || !tbody) return;

  const thead = table.querySelector('thead') as HTMLTableSectionElement | null;
  const tfoot = table.querySelector('tfoot') as HTMLTableSectionElement | null;
  const colgroup = table.querySelector('colgroup') as HTMLTableColElement | null;
  const tbodyRows = (Array.from(tbody.querySelectorAll(':scope > tr')) as HTMLTableRowElement[]).filter(
    (tr) => !tr.classList.contains('print:hidden') && tr.style.display !== 'none'
  );

  // Identify document header elements appearing before the table container
  const cloneChildren = Array.from(clone.children) as HTMLElement[];
  const tableContainerIndex = cloneChildren.findIndex(
    (child) => child === table || child.contains(table)
  );
  const docHeaderNodes =
    tableContainerIndex > 0 ? cloneChildren.slice(0, tableContainerIndex) : [];

  const prevMountCssText = mountEl.style.cssText;
  const isCustomerLedgerA5 = clone.id === 'customer-ledger-a5-print-area';
  const isLedgerPreview =
    clone.id === 'customer-ledger-preview-print-area' ||
    clone.id === 'sale-proceeds-preview-print-area';
  const isCustomerLedgerShort = clone.id === 'customer-ledger-short-print-area';
  const isCrateStatement = clone.id === 'crate-statement-print-area';
  const previewLedgerFormat = isLedgerPreview
    ? clone.getAttribute('data-ledger-format')
    : null;
  const measureWidthMm = spec.widthMm >= 200 ? 198 : Math.max(76, spec.widthMm - 6);
  const effectiveMeasureWidthMm =
    isCustomerLedgerA5 || previewLedgerFormat === 'a5'
      ? 139
      : previewLedgerFormat === 'a5-short'
      ? 140
      : isCrateStatement && spec.widthMm >= 200
      ? 193
      : measureWidthMm;
  try {
    // Temporarily render offscreen at printable width to measure exact row heights
    mountEl.style.cssText =
      `display: block !important; position: fixed !important; left: -99999px !important; top: 0 !important; width: ${effectiveMeasureWidthMm}mm !important; visibility: hidden !important; background-color: #ffffff !important; color: #000000 !important; color-scheme: light !important;`;

    const docHeaderH = docHeaderNodes.reduce(
      (sum, el) => sum + (el.getBoundingClientRect?.().height || 0),
      0
    );
    const theadH = thead?.getBoundingClientRect?.().height || 0;
    const tfootH = tfoot?.getBoundingClientRect?.().height || 0;
    const footerH = footerTemplate.getBoundingClientRect?.().height || 24;
    const rowHeights = tbodyRows.map((tr) => tr.getBoundingClientRect?.().height || 0);

    const canMeasure =
      spec.heightMm > 0 && tbodyRows.length > 0 && rowHeights.some((h) => h > 0);
    if (!canMeasure) {
      const numEl = footerTemplate.querySelector('[data-sp-page-number="true"]');
      if (numEl) numEl.textContent = 'Page 1 of 1';
      return;
    }

    const safetyMarginMm =
      isCustomerLedgerA5 || previewLedgerFormat === 'a5'
        ? 10
        : previewLedgerFormat === 'a5-short'
        ? 11
        : previewLedgerFormat === 'a4-short'
        ? 16
        : isLedgerPreview
        ? 20
        : isCustomerLedgerShort && spec.heightMm >= 250
        ? 16
        : isCrateStatement && spec.heightMm >= 250
        ? 18
        : spec.heightMm >= 250
        ? 20
        : 18;
    const pageUsableHeightPx = Math.floor((spec.heightMm - safetyMarginMm) * 3.7795);
    const footerReservePx =
      isCustomerLedgerA5 || previewLedgerFormat === 'a5' || previewLedgerFormat === 'a5-short'
        ? Math.max(24, footerH + 6)
        : isCrateStatement
        ? Math.max(22, footerH + 2)
        : Math.max(24, footerH + 8);

    interface PrintPageSlice {
      includeDocHeader: boolean;
      rows: HTMLTableRowElement[];
      includeTfoot: boolean;
    }

    const pages: PrintPageSlice[] = [];
    let currentRows: HTMLTableRowElement[] = [];
    let isFirstPage = true;
    let usedPx = docHeaderH + theadH + footerReservePx;

    for (let i = 0; i < tbodyRows.length; i++) {
      const rH = rowHeights[i] || 0;
      if (currentRows.length > 0 && usedPx + rH > pageUsableHeightPx) {
        pages.push({ includeDocHeader: isFirstPage, rows: currentRows, includeTfoot: false });
        isFirstPage = false;
        currentRows = [];
        usedPx = theadH + footerReservePx;
      }
      currentRows.push(tbodyRows[i]);
      usedPx += rH;
    }

    if (currentRows.length > 0 || pages.length === 0) {
      if (tfoot && tfootH > 0 && usedPx + tfootH > pageUsableHeightPx && currentRows.length > 1) {
        const lastRow = currentRows.pop()!;
        pages.push({ includeDocHeader: isFirstPage, rows: currentRows, includeTfoot: false });
        pages.push({ includeDocHeader: false, rows: [lastRow], includeTfoot: true });
      } else if (tfoot && tfootH > 0 && usedPx + tfootH > pageUsableHeightPx && currentRows.length > 0) {
        pages.push({ includeDocHeader: isFirstPage, rows: currentRows, includeTfoot: false });
        pages.push({ includeDocHeader: false, rows: [], includeTfoot: true });
      } else {
        pages.push({ includeDocHeader: isFirstPage, rows: currentRows, includeTfoot: Boolean(tfoot) });
      }
    }

    const totalPages = Math.max(1, pages.length);
    const tableClass = table.className;
    const tableStyle = table.getAttribute('style') || '';
    const tbodyClass = tbody.className;

    clone.innerHTML = '';

    pages.forEach((page, pIdx) => {
      const isLastPage = pIdx === totalPages - 1;
      const pageDiv = document.createElement('div');
      pageDiv.className = 'sp-print-page';
      if ((isCustomerLedgerA5 || isLedgerPreview) && isLastPage) {
        pageDiv.style.display = 'block';
      } else {
        pageDiv.style.display = 'flex';
        pageDiv.style.flexDirection = 'column';
        pageDiv.style.justifyContent = 'space-between';
      }
      const minPageHeightMm =
        isCustomerLedgerA5 || previewLedgerFormat === 'a5' || previewLedgerFormat === 'a5-short'
          ? isLastPage
            ? 0
            : 180
          : previewLedgerFormat === 'a4-short'
          ? isLastPage
            ? 0
            : 262
          : isLedgerPreview
          ? isLastPage
            ? 0
            : spec.heightMm - 24
          : isCustomerLedgerShort && spec.heightMm >= 250
          ? isLastPage
            ? 256
            : 262
          : isCrateStatement && spec.heightMm >= 250
          ? 274
          : spec.heightMm >= 250
          ? spec.heightMm - 22
          : Math.max(90, spec.heightMm - 14);
      pageDiv.style.minHeight = minPageHeightMm > 0 ? `${minPageHeightMm}mm` : '0';
      pageDiv.style.height = 'auto';
      pageDiv.style.maxHeight = 'none';
      pageDiv.style.margin = '0';
      pageDiv.style.padding = '0';
      pageDiv.style.overflow = 'visible';
      pageDiv.style.boxSizing = 'border-box';
      if (!isLastPage) {
        pageDiv.style.pageBreakAfter = 'always';
        (pageDiv.style as any).breakAfter = 'page';
      } else {
        pageDiv.style.pageBreakAfter = 'auto';
        (pageDiv.style as any).breakAfter = 'auto';
      }

      const topBlock = document.createElement('div');
      if (page.includeDocHeader) {
        docHeaderNodes.forEach((node) => {
          topBlock.appendChild(node.cloneNode(true));
        });
      }

      const pageTable = document.createElement('table');
      pageTable.className = tableClass;
      if (tableStyle) pageTable.setAttribute('style', tableStyle);
      if (colgroup) pageTable.appendChild(colgroup.cloneNode(true));
      if (thead) pageTable.appendChild(thead.cloneNode(true));

      const pageTbody = document.createElement('tbody');
      pageTbody.className = tbodyClass;
      page.rows.forEach((tr) => {
        pageTbody.appendChild(tr.cloneNode(true));
      });
      pageTable.appendChild(pageTbody);

      if (page.includeTfoot && tfoot) {
        pageTable.appendChild(tfoot.cloneNode(true));
      }

      topBlock.appendChild(pageTable);
      pageDiv.appendChild(topBlock);

      const pageFooter = footerTemplate.cloneNode(true) as HTMLElement;
      pageFooter.style.display = 'flex';
      const numEl = pageFooter.querySelector('[data-sp-page-number="true"]');
      if (numEl) {
        numEl.textContent = `Page ${pIdx + 1} of ${totalPages}`;
      }
      pageDiv.appendChild(pageFooter);
      clone.appendChild(pageDiv);
    });
  } finally {
    mountEl.style.cssText = prevMountCssText;
    mountEl.style.colorScheme = 'light';
  }
}

/**
 * Safely trigger browser print using an isolated print mount outside #root.
 * This completely avoids blank screen issues caused by modal backdrops,
 * overflow clipping, parent scroll containers, and dark theme bleed-through.
 */
export async function triggerPrint(
  paperSize: BillPaperSize = 'a5',
  targetElementId?: string
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (isPreparingPrint) return; // Ignore rapid double-clicks during preparation

  // If a prior print session never fired afterprint (e.g. embedded iframe or browser quirk),
  // clean it up first instead of blocking subsequent Print clicks for 45 seconds.
  if (activePrintCleanup) {
    activePrintCleanup();
  }

  const isPreviewPrintTarget =
    targetElementId === 'customer-ledger-preview-print-area' ||
    targetElementId === 'sale-proceeds-preview-print-area';
  const previewEl = isPreviewPrintTarget && targetElementId ? document.getElementById(targetElementId) : null;
  const previewFormat = previewEl?.getAttribute('data-ledger-format') as
    | 'a5'
    | 'a5-short'
    | 'a4'
    | 'a4-short'
    | null;
  const chosenSize: BillPaperSize =
    previewFormat === 'a5' || previewFormat === 'a5-short'
      ? 'a5'
      : previewFormat === 'a4' || previewFormat === 'a4-short'
      ? 'a4'
      : paperSize || getLastSelectedPaperSize('a5');

  applyPrintPageSize(chosenSize, targetElementId, previewFormat || undefined);
  if (!isPreviewPrintTarget) {
    saveLastSelectedPaperSize(chosenSize);
  }

  // 1. Locate the printable element
  let targetEl: HTMLElement | null = null;
  if (targetElementId) {
    targetEl = document.getElementById(targetElementId);
  }

  // Fallback search through standard ERP print IDs
  if (!targetEl) {
    const candidateIds = [
      'mandi-print-area',
      'receipt-print-area',
      'customer-ledger-preview-print-area',
      'sale-proceeds-preview-print-area',
      'customer-ledger-detailed-print-area',
      'customer-ledger-a5-print-area',
      'ledger-print-area',
      'customer-ledger-short-print-area',
      'crate-statement-print-area',
      'sale-proceeds-print-area',
      'sale-proceeds-short-print-area',
      'group-sale-print-summary',
      'report-print-area',
    ];
    for (const cid of candidateIds) {
      const candidate = document.getElementById(cid);
      if (candidate) {
        targetEl = candidate;
        break;
      }
    }
  }

  // If still not found, search by recognizable printable class
  if (!targetEl) {
    targetEl =
      (document.querySelector('.print-bill-canvas') as HTMLElement) ||
      (document.querySelector('.erp-print-area') as HTMLElement) ||
      (document.querySelector('[data-theme-isolated="true"]') as HTMLElement);
  }

  // If no specific container is found, fall back to standard window.print()
  if (!targetEl) {
    window.print();
    return;
  }

  isPreparingPrint = true;

  // 2. Track existing dark mode state to ensure clean restoration after print dialog dismisses
  const wasDark =
    document.documentElement.classList.contains('dark') ||
    document.body.classList.contains('dark') ||
    document.documentElement.getAttribute('data-theme') === 'dark';
  const prevHtmlClass = document.documentElement.className;
  const prevBodyClass = document.body.className;
  const prevDataTheme = document.documentElement.getAttribute('data-theme');
  const prevHtmlColorScheme = document.documentElement.style.colorScheme;
  const prevBodyColorScheme = document.body.style.colorScheme;

  // Switch DOM temporarily to light mode so browser print engine renders 100% white theme
  if (wasDark) {
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.style.colorScheme = 'light';
    document.body.style.colorScheme = 'light';
  }

  // 3. Setup isolated print container attached directly to document.body (outside #root)
  const MOUNT_ID = 'erp-isolated-print-mount';
  let mountEl = document.getElementById(MOUNT_ID) as HTMLElement | null;
  if (!mountEl) {
    mountEl = document.createElement('div');
    mountEl.id = MOUNT_ID;
    document.body.appendChild(mountEl);
  }
  mountEl.innerHTML = '';
  mountEl.className = 'light bg-white text-black';
  mountEl.setAttribute('data-theme', 'light');
  mountEl.style.colorScheme = 'light';

  // 4. Deep-clone the target printable node and enforce active paper size
  const clone = targetEl.cloneNode(true) as HTMLElement;
  clone.setAttribute('data-paper-size', chosenSize);

  const isCompat105 = clone.getAttribute('data-compat-105') === 'true';
  const compatB7Pages = isCompat105
    ? (Array.from(clone.querySelectorAll('.b7-bill-page')) as HTMLElement[])
    : [];
  const hasPrepaginatedB7Pages = compatB7Pages.length > 0;

  // 5. Sanitize and prepare clone for pristine white-background print
  clone.classList.remove('hidden');
  clone.style.display = 'block';
  clone.style.visibility = 'visible';
  clone.style.position = 'static';
  clone.style.boxSizing = 'border-box';
  clone.style.width = '100%';
  clone.style.maxWidth = '100%';
  clone.style.height = 'auto';
  clone.style.minHeight = '0';
  clone.style.maxHeight = 'none';
  clone.style.margin = '0 auto';
  const isReceiptClone = clone.id === 'receipt-print-area';
  const isCrateAdjClone = clone.id === 'crate-adjustment-print-area';
  const isCustomerLedgerA5Clone = clone.id === 'customer-ledger-a5-print-area';
  const isLedgerPreviewClone =
    clone.id === 'customer-ledger-preview-print-area' ||
    clone.id === 'sale-proceeds-preview-print-area';
  const isA5SaleBillClone =
    clone.getAttribute('data-bill-kind') === 'sale-bill' && chosenSize === 'a5';
  // Provide print-safe internal padding so content never cuts at physical sheet boundaries
  const safePad =
    hasPrepaginatedB7Pages || isCustomerLedgerA5Clone || isLedgerPreviewClone
      ? '0'
      : isCrateAdjClone
    ? chosenSize === 'b7'
      ? '2.5mm 2.5mm 2mm 2.5mm'
      : chosenSize === 'b6'
      ? '2.5mm 3mm 2.5mm 3mm'
      : chosenSize === 'a5'
      ? '1mm 3mm 2.5mm 3mm'
      : chosenSize === 'compact'
      ? '3mm 3.5mm 2.5mm 3.5mm'
      : '1mm 4mm 3mm 4mm'
    : isReceiptClone
    ? chosenSize === 'b7'
      ? '1.5mm 2mm 1.5mm 2mm'
      : chosenSize === 'b6'
      ? '2mm 2.5mm 2mm 2.5mm'
      : chosenSize === 'a5'
      ? '2.5mm 3.5mm 3mm 3.5mm'
      : chosenSize === 'compact'
      ? '2.5mm 3.5mm 3mm 3.5mm'
      : '3mm 4.5mm 3.5mm 4.5mm'
    : isA5SaleBillClone
    ? '2.5mm 3mm 2mm 3mm'
    : chosenSize === 'b7'
    ? '0.5mm 1mm 0.5mm 1mm'
    : chosenSize === 'b6'
    ? '0.5mm 1.5mm 1mm 1.5mm'
    : chosenSize === 'compact'
    ? '1mm 2.5mm 1.5mm 2.5mm'
    : '1mm 2.5mm 2mm 2.5mm';
  clone.style.padding = safePad;
  clone.style.paddingTop = isA5SaleBillClone
    ? '2.5mm'
    : isCrateAdjClone && (chosenSize === 'a5' || chosenSize === 'a4')
    ? '1mm'
    : clone.id === 'report-print-area'
    ? '1.5mm'
    : '0mm';
  clone.style.marginTop = '0';

  if (hasPrepaginatedB7Pages) {
    compatB7Pages.forEach((pageEl, idx) => {
      pageEl.style.display = 'flex';
      pageEl.style.flexDirection = 'column';
      pageEl.style.justifyContent = 'space-between';
      pageEl.style.alignItems = 'stretch';
      pageEl.style.minHeight = '139mm';
      pageEl.style.padding = '1.5mm 2.5mm 1.5mm 2.5mm';
      pageEl.style.boxSizing = 'border-box';
      pageEl.style.borderBottom = 'none';
      pageEl.style.marginBottom = '0';
      const isLast = idx === compatB7Pages.length - 1;
      pageEl.style.pageBreakAfter = isLast ? 'auto' : 'always';
      (pageEl.style as any).breakAfter = isLast ? 'auto' : 'page';
    });
  }
  clone.style.overflow = 'visible';
  clone.style.backgroundColor = '#ffffff';
  clone.style.color = '#000000';
  clone.style.boxShadow = 'none';
  clone.style.border = 'none';
  clone.style.pageBreakAfter = 'auto';
  (clone.style as any).breakAfter = 'auto';

  // Strip non-printable UI elements (action buttons, tabs, pagination bars)
  const noPrints = clone.querySelectorAll('.no-print, [class*="no-print"], button:not(.keep-in-print)');
  noPrints.forEach((el) => el.remove());

  // Hide screen-only elements marked print:hidden before pagination height calculation
  const printHiddenEls = clone.querySelectorAll('.print\\:hidden, [class*="print:hidden"]');
  printHiddenEls.forEach((el) => {
    (el as HTMLElement).style.display = 'none';
  });

  // Unhide print headers, table rows, inline spans, and summary sections
  const printBlocks = clone.querySelectorAll(
    '.print\\:block, [class*="print:block"], [class*="print:flex"], [class*="print:inline"], [class*="print:inline-block"], [class*="print:table-row"]'
  );
  printBlocks.forEach((el) => {
    const htmlEl = el as HTMLElement;
    if (htmlEl.classList.contains('print:hidden') || htmlEl.className.includes('print:hidden')) {
      return;
    }
    htmlEl.classList.remove('hidden');
    if (htmlEl.classList.contains('print:flex') || htmlEl.className.includes('print:flex')) {
      htmlEl.style.display = 'flex';
    } else if (htmlEl.classList.contains('print:inline-block') || htmlEl.className.includes('print:inline-block')) {
      htmlEl.style.display = 'inline-block';
    } else if (htmlEl.classList.contains('print:inline') || htmlEl.className.includes('print:inline')) {
      htmlEl.style.display = 'inline';
    } else if (htmlEl.classList.contains('print:table-row') || htmlEl.className.includes('print:table-row')) {
      htmlEl.style.display = 'table-row';
    } else {
      htmlEl.style.display = 'block';
    }
    htmlEl.style.visibility = 'visible';
  });

  // Strip all dark mode and dark: utility classes from clone & all descendants
  const allCloneNodes = [clone, ...Array.from(clone.querySelectorAll('*'))];
  allCloneNodes.forEach((node) => {
    if (node instanceof HTMLElement) {
      const classesToRemove: string[] = [];
      for (let i = 0; i < node.classList.length; i++) {
        const cls = node.classList.item(i);
        if (cls && (cls === 'dark' || cls.startsWith('dark:'))) {
          classesToRemove.push(cls);
        }
      }
      classesToRemove.forEach((cls) => node.classList.remove(cls));
    }
  });

  // Ensure normal unslashed zero and tabular numerals throughout the cloned element
  const allSubEls = clone.querySelectorAll('*');
  allSubEls.forEach((node) => {
    const el = node as HTMLElement;
    el.style.fontFeatureSettings = '"tnum" 1, "zero" 0';
    if (el.classList.contains('font-devanagari')) {
      el.style.fontFamily = "'Noto Sans Devanagari', 'Plus Jakarta Sans', Arial, sans-serif";
    }
    if (
      el.classList.contains('font-mono') ||
      el.classList.contains('font-mono-numbers') ||
      el.tagName === 'TD' ||
      el.tagName === 'TH'
    ) {
      el.style.fontFamily = "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif";
      el.style.fontVariantNumeric = 'tabular-nums';
    }
  });

  mountEl.appendChild(clone);

  if (clone.getAttribute('data-dynamic-page-numbers') === 'true') {
    const spec = resolvePaperSizeSpec(chosenSize, targetEl);
    paginateDynamicLedgerCloneForPrint(clone, mountEl, spec);
  }

  // Set print state on body
  document.body.classList.add('has-print-mount');
  if (targetElementId || targetEl.id) {
    document.body.setAttribute('data-print-target', targetElementId || targetEl.id);
  }

  let cleanedUp = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const mql = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('print') : null;
  const mqlListener = (e: MediaQueryListEvent) => {
    if (!e.matches) cleanup();
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    isPreparingPrint = false;
    if (activePrintCleanup === cleanup) {
      activePrintCleanup = null;
    }
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    document.body.classList.remove('has-print-mount');
    document.body.removeAttribute('data-print-target');
    if (mountEl) {
      mountEl.innerHTML = '';
    }

    // Seamlessly restore dark mode state if it was active
    if (wasDark) {
      document.documentElement.className = prevHtmlClass;
      document.body.className = prevBodyClass;
      if (prevDataTheme) {
        document.documentElement.setAttribute('data-theme', prevDataTheme);
      } else {
        document.documentElement.removeAttribute('data-theme');
      }
      document.documentElement.style.colorScheme = prevHtmlColorScheme || 'dark';
      document.body.style.colorScheme = prevBodyColorScheme || 'dark';
    }

    window.removeEventListener('afterprint', cleanup);
    if (mql && mql.removeEventListener) {
      mql.removeEventListener('change', mqlListener);
    }
  };

  activePrintCleanup = cleanup;

  try {
    // 6. Ensure web fonts loaded without blocking if already ready (preserves Safari/Firefox user gesture)
    if (document.fonts && document.fonts.status !== 'loaded') {
      try {
        await Promise.race([
          document.fonts.ready,
          new Promise((resolve) => setTimeout(resolve, 40)),
        ]);
      } catch {
        // Proceed even if fonts.ready fails
      }
    }

    // Allow browser layout engine one animation frame to paint DOM changes before opening print dialog
    await new Promise<void>((resolve) => {
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => resolve());
      } else {
        setTimeout(resolve, 16);
      }
    });

    isPreparingPrint = false;

    // Only run cleanup after the browser print dialog has actually finished / dismissed
    window.addEventListener('afterprint', cleanup, { once: true });
    if (mql && mql.addEventListener) {
      mql.addEventListener('change', mqlListener);
    }

    window.print();

    // Safety fallback in case afterprint does not fire in an embedded iframe
    fallbackTimer = setTimeout(cleanup, 15000);
  } catch (err) {
    cleanup();
    throw err;
  }
}

export interface ShareOptions {
  elementId: string;
  filename: string;
  customerMobile?: string;
  title: string;
  summaryText: string;
  paperSize?: BillPaperSize;
}

/**
 * Capture an element using html2canvas-pro and convert it to a crisp, high-resolution jsPDF instance
 * matching the selected paper dimensions, splitting across multiple pages cleanly when needed.
 */
export async function generatePdfDoc(
  elementId: string,
  paperSize: BillPaperSize = 'a5'
): Promise<{ doc: jsPDF; canvas: HTMLCanvasElement; pageCount: number }> {
  const element = document.getElementById(elementId);
  if (!element) {
    throw new Error(`Printable element #${elementId} not found in the DOM`);
  }

  const spec = resolvePaperSizeSpec(paperSize, element);
  const targetPxWidth = Math.round(spec.widthMm * 3.7795);

  // CRITICAL: Ensure all web fonts (especially Noto Sans Devanagari & Plus Jakarta Sans) are fully loaded
  if (typeof document !== 'undefined' && document.fonts) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed even if fonts.ready fails
    }
  }

  // If the target element is hidden in on-screen DOM (e.g. print-only summaries like #group-sale-print-summary),
  // temporarily position it offscreen with display block so html2canvas can measure and capture its layout.
  const computedStyle = window.getComputedStyle ? window.getComputedStyle(element) : null;
  const isCurrentlyHidden = computedStyle?.display === 'none' || element.classList.contains('hidden');
  const prevStyleAttr = element.getAttribute('style') || '';
  const prevClassAttr = element.getAttribute('class') || '';

  if (isCurrentlyHidden) {
    element.classList.remove('hidden');
    element.style.display = 'block';
    element.style.visibility = 'hidden';
    element.style.position = 'absolute';
    element.style.left = '-9999px';
    element.style.top = '0';
    element.style.width = `${targetPxWidth}px`;
  }

  // Track unbreakable DOM element bounds (rows, tfoot, bottom signature) & repeating table header bounds in CSS px relative to root
  let unbreakableCssBounds: Array<{ top: number; bottom: number }> = [];
  let b7PageCssBounds: Array<{ top: number; bottom: number }> = [];
  const tableMeasure: {
    theadCssBounds: { top: number; bottom: number } | null;
    tfootCssTop: number | null;
  } = {
    theadCssBounds: null,
    tfootCssTop: null,
  };
  let clonedScrollHeight = 0;

  const hasDynamicPageNumbers = element.getAttribute('data-dynamic-page-numbers') === 'true';

  try {
    // Generate canvas with 2x resolution for clean text rendering
    // Ensure dark mode NEVER affects PDF output by enforcing light mode on the cloned DOM
    const canvas = await html2canvas(element, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      windowWidth: targetPxWidth,
      onclone: (clonedDoc, clonedElement) => {
        const isCompat105Clone = clonedElement.getAttribute('data-compat-105') === 'true';
        const compatB7PageEls = isCompat105Clone
          ? (Array.from(clonedElement.querySelectorAll('.b7-bill-page')) as HTMLElement[])
          : [];
        const hasPrepaginatedB7Pages = compatB7PageEls.length > 0;
        // Ensure root element is visible in clone and matches selected paper size width
        clonedElement.setAttribute('data-pdf-export', 'true');
        clonedElement.setAttribute('data-paper-size', paperSize);
        clonedElement.style.display = 'block';
        clonedElement.style.minHeight = '0';
        clonedElement.style.visibility = 'visible';
        clonedElement.style.position = 'static';
        clonedElement.classList.remove('hidden');
        clonedElement.style.width = `${targetPxWidth}px`;
        clonedElement.style.maxWidth = `${targetPxWidth}px`;
        clonedElement.style.boxSizing = 'border-box';
        clonedElement.style.margin = '0 auto';

        clonedDoc.documentElement.classList.remove('dark');
        clonedDoc.body.classList.remove('dark');
        clonedElement.classList.remove('dark');
        clonedDoc.documentElement.setAttribute('data-theme', 'light');
        clonedDoc.documentElement.style.colorScheme = 'light';
        clonedDoc.body.style.colorScheme = 'light';
        clonedElement.style.colorScheme = 'light';
        const isReceiptPdfClone = clonedElement.id === 'receipt-print-area';
        const isCrateAdjPdfClone = clonedElement.id === 'crate-adjustment-print-area';
        clonedElement.style.backgroundColor = '#ffffff';
        clonedElement.style.color = '#000000';
        clonedElement.style.border = 'none';
        clonedElement.style.boxShadow = 'none';
        clonedElement.style.overflow = 'visible';
        // Keep safe compact PDF margins without clipping Company Short Name
        clonedElement.style.marginTop = '0';
        if (hasPrepaginatedB7Pages) {
          clonedElement.style.padding = '0';
          compatB7PageEls.forEach((pageEl) => {
            pageEl.style.display = 'flex';
            pageEl.style.flexDirection = 'column';
            pageEl.style.justifyContent = 'space-between';
            pageEl.style.alignItems = 'stretch';
            pageEl.style.minHeight = '542px';
            pageEl.style.padding = '6px 10px 6px 10px';
            pageEl.style.boxSizing = 'border-box';
            pageEl.style.borderBottom = 'none';
            pageEl.style.marginBottom = '0';
          });
        } else if (isCrateAdjPdfClone) {
          if (paperSize === 'b7') {
            clonedElement.style.padding = '14px 12px 10px 12px';
          } else if (paperSize === 'b6') {
            clonedElement.style.padding = '14px 14px 12px 14px';
          } else if (paperSize === 'a5') {
            clonedElement.style.padding = '8px 14px 12px 14px';
          } else if (paperSize === 'compact') {
            clonedElement.style.padding = '16px 16px 14px 16px';
          } else {
            clonedElement.style.padding = '10px 18px 14px 18px';
          }
        } else if (isReceiptPdfClone) {
          if (paperSize === 'b7') {
            clonedElement.style.padding = spec.widthMm === 105 ? '6px 8px 7px 8px' : '5px 7px 6px 7px';
          } else if (paperSize === 'b6') {
            clonedElement.style.padding = '7px 10px 8px 10px';
          } else if (paperSize === 'a5' || paperSize === 'compact') {
            clonedElement.style.padding = '8px 12px 11px 12px';
          } else {
            clonedElement.style.padding = '10px 15px 13px 15px';
          }
        } else if (
          clonedElement.id === 'customer-ledger-preview-print-area' ||
          clonedElement.id === 'sale-proceeds-preview-print-area'
        ) {
          const previewFmt = clonedElement.getAttribute('data-ledger-format');
          if (previewFmt === 'a5') {
            clonedElement.style.padding =
              clonedElement.id === 'sale-proceeds-preview-print-area'
                ? '4px 8px 6px 8px'
                : '3px 6px 5px 6px';
          } else if (previewFmt === 'a5-short') {
            clonedElement.style.padding = '4px 8px 6px 8px';
          } else {
            clonedElement.style.padding = '5px 12px 8px 12px';
          }
        } else if (
          clonedElement.getAttribute('data-bill-kind') === 'sale-bill' &&
          paperSize === 'a5'
        ) {
          clonedElement.style.padding = '12px 12px 8px 12px';
        } else {
          clonedElement.style.paddingTop =
            paperSize === 'b7'
              ? spec.widthMm === 105
                ? '6px'
                : '4px'
              : paperSize === 'b6'
              ? '5px'
              : paperSize === 'a4'
              ? clonedElement.id === 'report-print-area'
                ? '8px'
                : '4px'
              : clonedElement.id === 'report-print-area'
              ? '6px'
              : '3px';
          if (paperSize === 'b7') {
            clonedElement.style.paddingLeft = spec.widthMm === 105 ? '7px' : '5px';
            clonedElement.style.paddingRight = spec.widthMm === 105 ? '7px' : '5px';
            clonedElement.style.paddingBottom = spec.widthMm === 105 ? '5px' : '4px';
          } else if (paperSize === 'b6') {
            clonedElement.style.paddingLeft = '7px';
            clonedElement.style.paddingRight = '7px';
            clonedElement.style.paddingBottom = '6px';
          }
        }

        // Strip dark variant classes from all cloned elements
        const allClonedNodes = [clonedElement, ...Array.from(clonedElement.querySelectorAll('*'))];
        allClonedNodes.forEach((node) => {
          if (node instanceof HTMLElement) {
            const classesToRemove: string[] = [];
            for (let i = 0; i < node.classList.length; i++) {
              const cls = node.classList.item(i);
              if (cls && (cls === 'dark' || cls.startsWith('dark:'))) {
                classesToRemove.push(cls);
              }
            }
            classesToRemove.forEach((cls) => node.classList.remove(cls));
          }
        });

        // 1. Unhide any print-only headers and inline/table-row print replacements so they appear in PDFs
        const printBlocks = clonedElement.querySelectorAll('.print\\:block, [class*="print:block"], [class*="print:flex"], [class*="print:inline"], [class*="print:table-row"], .hidden');
        printBlocks.forEach((el) => {
          const htmlEl = el as HTMLElement;
          if (htmlEl.classList.contains('print:hidden') || htmlEl.className.includes('print:hidden')) {
            return;
          }
          htmlEl.classList.remove('hidden');
          if (htmlEl.classList.contains('print:flex') || htmlEl.className.includes('print:flex')) {
            htmlEl.style.display = 'flex';
          } else if (htmlEl.classList.contains('print:inline-block') || htmlEl.className.includes('print:inline-block')) {
            htmlEl.style.display = 'inline-block';
          } else if (htmlEl.classList.contains('print:inline') || htmlEl.className.includes('print:inline')) {
            htmlEl.style.display = 'inline';
          } else if (htmlEl.classList.contains('print:table-row') || htmlEl.className.includes('print:table-row')) {
            htmlEl.style.display = 'table-row';
          } else {
            htmlEl.style.display = 'block';
          }
          htmlEl.style.visibility = 'visible';
        });

        // 2. Hide any on-screen only elements (no-print and print:hidden) from the PDF
        const noPrints = clonedElement.querySelectorAll('.no-print, [class*="no-print"], .print\\:hidden, [class*="print:hidden"]');
        noPrints.forEach((el) => {
          (el as HTMLElement).style.display = 'none';
        });

        // Hide DOM page footer during canvas capture when dynamic PDF page numbers are stamped per page
        if (hasDynamicPageNumbers) {
          const domFooters = clonedElement.querySelectorAll('[data-sp-page-footer="true"]');
          domFooters.forEach((el) => {
            (el as HTMLElement).style.display = 'none';
          });
        }

        // 3. Guarantee crystal-clear normal unslashed zero and Hindi Devanagari typography in PDF output
        const allElements = clonedElement.querySelectorAll('*');
        allElements.forEach((node) => {
          const el = node as HTMLElement;
          el.style.fontFeatureSettings = '"tnum" 1, "zero" 0';
          if (el.classList.contains('font-devanagari')) {
            el.style.fontFamily = "'Noto Sans Devanagari', 'Plus Jakarta Sans', Arial, sans-serif";
          }
          if (
            el.classList.contains('font-mono') ||
            el.classList.contains('font-mono-numbers') ||
            el.tagName === 'TD' ||
            el.tagName === 'TH'
          ) {
            el.style.fontFamily = "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif";
            el.style.fontVariantNumeric = 'tabular-nums';
          }
        });

        // 4. Measure unbreakable row/block boundaries and primary table header bounds for clean multi-page splits
        const rootRect = clonedElement.getBoundingClientRect();
        clonedScrollHeight = clonedElement.scrollHeight || rootRect.height;

        const primaryThead = clonedElement.querySelector('table > thead') as HTMLElement | null;
        if (primaryThead) {
          const hr = primaryThead.getBoundingClientRect();
          if (hr.height > 0) {
            tableMeasure.theadCssBounds = {
              top: hr.top - rootRect.top,
              bottom: hr.bottom - rootRect.top,
            };
          }
        }

        const primaryTfoot = clonedElement.querySelector('table > tfoot') as HTMLElement | null;
        if (primaryTfoot) {
          const fr = primaryTfoot.getBoundingClientRect();
          if (fr.height > 0) {
            tableMeasure.tfootCssTop = fr.top - rootRect.top;
          }
        }

        if (isCompat105Clone) {
          const b7PageEls = Array.from(clonedElement.querySelectorAll('.b7-bill-page')) as HTMLElement[];
          b7PageCssBounds = b7PageEls
            .map((el) => {
              const r = el.getBoundingClientRect();
              return {
                top: r.top - rootRect.top,
                bottom: r.bottom - rootRect.top,
              };
            })
            .filter((b) => b.bottom > b.top);
        }

        const protectedEls = clonedElement.querySelectorAll(
          'tbody > tr, .ledger-tx-row, tfoot, .ledger-closing-meta-row, .bill-bottom-footer'
        );
        unbreakableCssBounds = Array.from(protectedEls)
          .map((el) => {
            const r = (el as HTMLElement).getBoundingClientRect();
            return {
              top: r.top - rootRect.top,
              bottom: r.bottom - rootRect.top,
            };
          })
          .filter((b) => b.bottom > b.top);
      },
    });

    // Determine target page dimensions
    const pageWidthMm = spec.widthMm;
    const pageHeightMm = spec.heightMm;

    // Total height in mm when fitted to pageWidthMm
    const totalContentHeightMm = (canvas.height * pageWidthMm) / canvas.width;

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [pageWidthMm, pageHeightMm],
    });

    let pageCount = 1;

    // Case 0: Pre-paginated B7 (105 × 148.5 mm) pages — render each .b7-bill-page cleanly onto its own PDF page
    if (b7PageCssBounds.length > 0) {
      const canvasScaleY = clonedScrollHeight > 0 ? canvas.height / clonedScrollHeight : 2;
      b7PageCssBounds.forEach((b, idx) => {
        if (idx > 0) {
          doc.addPage([pageWidthMm, pageHeightMm]);
        }
        const sy = Math.max(0, Math.floor(b.top * canvasScaleY));
        const ey = Math.min(canvas.height, Math.ceil(b.bottom * canvasScaleY));
        const slicePxHeight = Math.max(1, ey - sy);
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = slicePxHeight;
        const ctx = pageCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
          ctx.drawImage(canvas, 0, sy, canvas.width, slicePxHeight, 0, 0, canvas.width, slicePxHeight);
        }
        const sliceImgData = pageCanvas.toDataURL('image/jpeg', 0.95);
        const rawHeightMm = (slicePxHeight * pageWidthMm) / canvas.width;
        const fitHeightMm = Math.min(rawHeightMm, pageHeightMm);
        doc.addImage(sliceImgData, 'JPEG', 0, 0, pageWidthMm, fitHeightMm, undefined, 'FAST');
      });
      pageCount = b7PageCssBounds.length;
    } else {
      // Case 1: Fits cleanly on a single page (reserve bottom margin when dynamic footer is stamped)
      const isReceiptPdf = elementId === 'receipt-print-area';
      const singlePageTolerance = paperSize === 'b7' || paperSize === 'b6' ? 1.03 : 1.04;
      const effectiveSinglePageHeightMm = hasDynamicPageNumbers ? pageHeightMm - 10 : pageHeightMm;
      if (totalContentHeightMm <= effectiveSinglePageHeightMm * singlePageTolerance) {
        if (isReceiptPdf) {
          // Inset Receipt PDF slightly from page edges so all 4 sides of its thin outer border remain crisp and unclipped
          const sideMarginMm = paperSize === 'b7' ? 2 : paperSize === 'b6' ? 2.5 : paperSize === 'a5' || paperSize === 'compact' ? 3.5 : 4.5;
          const topMarginMm = paperSize === 'b7' || paperSize === 'b6' || paperSize === 'a5' || paperSize === 'compact' ? 1.5 : 2;
          const bottomMarginMm = paperSize === 'b7' ? 1.5 : 2.5;
          let renderWidthMm = pageWidthMm - sideMarginMm * 2;
          let renderHeightMm = (canvas.height * renderWidthMm) / canvas.width;
          const maxRenderHeightMm = effectiveSinglePageHeightMm - topMarginMm - bottomMarginMm;
          if (renderHeightMm > maxRenderHeightMm && renderHeightMm > 0) {
            const fitRatio = maxRenderHeightMm / renderHeightMm;
            renderHeightMm = maxRenderHeightMm;
            renderWidthMm = renderWidthMm * fitRatio;
          }
          const xOffsetMm = (pageWidthMm - renderWidthMm) / 2;
          const imgData = canvas.toDataURL('image/jpeg', 0.95);
          doc.addImage(imgData, 'JPEG', xOffsetMm, topMarginMm, renderWidthMm, renderHeightMm, undefined, 'FAST');
        } else {
          const fitHeightMm = Math.min(totalContentHeightMm, effectiveSinglePageHeightMm);
          const imgData = canvas.toDataURL('image/jpeg', 0.95);
          doc.addImage(imgData, 'JPEG', 0, 0, pageWidthMm, fitHeightMm, undefined, 'FAST');
        }
      } else {
      // Case 2: Multi-page document — slice canvas at clean row/footer boundaries, repeat table headers on continuation pages, and reserve safe top/bottom margins
      const canvasScaleY =
        clonedScrollHeight > 0 ? canvas.height / clonedScrollHeight : 2;
      const canvasBounds = unbreakableCssBounds.map((b) => ({
        top: b.top * canvasScaleY,
        bottom: b.bottom * canvasScaleY,
      }));
      const theadCanvasBounds = tableMeasure.theadCssBounds
        ? {
            top: Math.max(0, Math.floor(tableMeasure.theadCssBounds.top * canvasScaleY)),
            bottom: Math.min(canvas.height, Math.ceil(tableMeasure.theadCssBounds.bottom * canvasScaleY)),
          }
        : null;
      const tfootCanvasTop =
        tableMeasure.tfootCssTop !== null
          ? Math.floor(tableMeasure.tfootCssTop * canvasScaleY)
          : null;

      const page1BottomMarginMm = hasDynamicPageNumbers ? 11 : 6;
      const continuationTopMarginMm = 6;
      const continuationBottomMarginMm = hasDynamicPageNumbers ? 11 : 7;

      const pxPerPage1 = Math.floor(
        ((pageHeightMm - page1BottomMarginMm) / pageWidthMm) * canvas.width
      );

      let repeatedTheadImgData: string | null = null;
      let repeatedTheadHeightMm = 0;
      let repeatedTheadHeightPx = 0;

      if (theadCanvasBounds && theadCanvasBounds.bottom > theadCanvasBounds.top + 4) {
        repeatedTheadHeightPx = theadCanvasBounds.bottom - theadCanvasBounds.top;
        const theadCanvas = document.createElement('canvas');
        theadCanvas.width = canvas.width;
        theadCanvas.height = repeatedTheadHeightPx;
        const hCtx = theadCanvas.getContext('2d');
        if (hCtx) {
          hCtx.fillStyle = '#ffffff';
          hCtx.fillRect(0, 0, theadCanvas.width, theadCanvas.height);
          hCtx.drawImage(
            canvas,
            0,
            theadCanvasBounds.top,
            canvas.width,
            repeatedTheadHeightPx,
            0,
            0,
            canvas.width,
            repeatedTheadHeightPx
          );
          repeatedTheadImgData = theadCanvas.toDataURL('image/jpeg', 0.95);
          repeatedTheadHeightMm = (repeatedTheadHeightPx * pageWidthMm) / canvas.width;
        }
      }

      let startY = 0;
      let actualPages = 0;
      const maxProtectedBottom = canvasBounds.reduce((max, b) => Math.max(max, b.bottom), 0);

      while (startY < canvas.height) {
        const remaining = canvas.height - startY;
        if (
          actualPages > 0 &&
          (remaining < 24 ||
            (hasDynamicPageNumbers && maxProtectedBottom > 0 && startY >= maxProtectedBottom - 2))
        ) {
          break;
        }

        const shouldRepeatThead =
          actualPages > 0 &&
          Boolean(repeatedTheadImgData) &&
          theadCanvasBounds !== null &&
          startY >= theadCanvasBounds.bottom &&
          (tfootCanvasTop === null || startY < tfootCanvasTop);

        const headerReserveMm = shouldRepeatThead ? repeatedTheadHeightMm + 0.8 : 0;
        const maxUsableHeightMm =
          actualPages === 0
            ? pageHeightMm - page1BottomMarginMm
            : pageHeightMm - continuationTopMarginMm - continuationBottomMarginMm - headerReserveMm;

        const maxSlice = Math.max(
          80,
          actualPages === 0
            ? pxPerPage1
            : Math.floor((maxUsableHeightMm / pageWidthMm) * canvas.width)
        );
        let endY = Math.min(canvas.height, startY + maxSlice);

        if (endY < canvas.height) {
          // Snap upward before any unbreakable block (row, tfoot, footer) straddling endY
          for (const b of canvasBounds) {
            if (b.top < endY && b.bottom > endY && b.top > startY + 40) {
              endY = Math.min(endY, Math.floor(b.top) - 1);
            }
          }
          // Guarantee positive forward progress even if a single block exceeds one page
          if (endY <= startY + 40) {
            endY = Math.min(canvas.height, startY + maxSlice);
          }
        }

        const slicePxHeight = Math.max(1, endY - startY);
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = slicePxHeight;
        const ctx = pageCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
          ctx.drawImage(
            canvas,
            0,
            startY,
            canvas.width,
            slicePxHeight,
            0,
            0,
            canvas.width,
            slicePxHeight
          );
        }

        const sliceImgData = pageCanvas.toDataURL('image/jpeg', 0.95);
        const sliceHeightMm = (slicePxHeight * pageWidthMm) / canvas.width;

        if (actualPages > 0) {
          doc.addPage([pageWidthMm, pageHeightMm]);
        }

        let drawY = actualPages === 0 ? 0 : continuationTopMarginMm;
        if (shouldRepeatThead && repeatedTheadImgData) {
          doc.addImage(
            repeatedTheadImgData,
            'JPEG',
            0,
            drawY,
            pageWidthMm,
            repeatedTheadHeightMm,
            undefined,
            'FAST'
          );
          drawY += repeatedTheadHeightMm + 0.8;
        }

        doc.addImage(sliceImgData, 'JPEG', 0, drawY, pageWidthMm, sliceHeightMm, undefined, 'FAST');
        actualPages++;
        startY = endY;
      }
      pageCount = actualPages;
    }
    }

    if (hasDynamicPageNumbers) {
      const footerLeftText =
        element.querySelector('[data-sp-page-footer="true"]')?.firstElementChild?.textContent?.trim() || '';
      stampPdfDynamicPageNumbers(doc, pageCount, pageWidthMm, pageHeightMm, footerLeftText);
    }

    return { doc, canvas, pageCount };
  } finally {
    if (isCurrentlyHidden) {
      element.setAttribute('style', prevStyleAttr);
      element.setAttribute('class', prevClassAttr);
    }
  }
}

/**
 * Generate and download formatted PDF file using reliable Blob URL triggering.
 */
export async function downloadPdfFromElement(
  elementId: string,
  filename: string,
  paperSize: BillPaperSize = 'a5'
): Promise<{ success: boolean; pageCount: number }> {
  const cleanFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  const { doc, pageCount } = await generatePdfDoc(elementId, paperSize);

  // Directly construct Blob and download via anchor for reliable iframe/browser compatibility
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.style.display = 'none';
  link.href = url;
  link.download = cleanFilename;
  document.body.appendChild(link);
  link.click();

  setTimeout(() => {
    if (document.body.contains(link)) {
      document.body.removeChild(link);
    }
    URL.revokeObjectURL(url);
  }, 2500);

  return { success: true, pageCount };
}

/**
 * Generate PDF File object for Web Share API
 */
export async function generatePdfFile(
  elementId: string,
  filename: string,
  paperSize: BillPaperSize = 'a5'
): Promise<File> {
  const cleanFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  const { doc } = await generatePdfDoc(elementId, paperSize);
  const blob = doc.output('blob');
  return new File([blob], cleanFilename, { type: 'application/pdf' });
}

/**
 * Clean phone number for WhatsApp wa.me links
 */
export function formatWhatsAppPhone(mobile?: string): string {
  if (!mobile) return '';
  const digits = mobile.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return digits;
}

/**
 * Share via WhatsApp:
 * 1. Shares PDF attachment directly via Web Share API if supported.
 * 2. If direct attachment sharing is unsupported, downloads PDF and opens WhatsApp with formatted summary.
 */
export async function shareToWhatsApp(options: ShareOptions): Promise<void> {
  const { elementId, filename, customerMobile, title, summaryText, paperSize = 'a5' } = options;
  const cleanFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;

  let pdfFile: File | null = null;
  try {
    pdfFile = await generatePdfFile(elementId, cleanFilename, paperSize);
  } catch (err) {
    console.error('Error generating PDF for WhatsApp sharing:', err);
  }

  // Attempt Web Share API with File Attachment
  if (
    pdfFile &&
    typeof navigator !== 'undefined' &&
    navigator.canShare &&
    navigator.canShare({ files: [pdfFile] })
  ) {
    try {
      await navigator.share({
        title,
        text: `${title}\n\n${summaryText}`,
        files: [pdfFile],
      });
      return;
    } catch (err: any) {
      // If user cancelled sharing, just exit
      if (err.name === 'AbortError') return;
      console.warn('Native share failed, falling back to download & WhatsApp link:', err);
    }
  }

  // Fallback: Download formatted PDF and open WhatsApp with detailed summary
  if (pdfFile) {
    const url = URL.createObjectURL(pdfFile);
    const link = document.createElement('a');
    link.style.display = 'none';
    link.href = url;
    link.download = cleanFilename;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      if (document.body.contains(link)) {
        document.body.removeChild(link);
      }
      URL.revokeObjectURL(url);
    }, 2500);
  }

  // Format WhatsApp message
  const whatsappPhone = formatWhatsAppPhone(customerMobile);
  const formattedMsg = [
    `*HARI KRIPA FRUIT ERP*`,
    `----------------------------------------`,
    `📄 *${title.toUpperCase()}*`,
    summaryText.trim(),
    `----------------------------------------`,
    `_The detailed PDF invoice has been downloaded for your records._`,
  ].join('\n');

  const waUrl = whatsappPhone
    ? `https://api.whatsapp.com/send?phone=${whatsappPhone}&text=${encodeURIComponent(formattedMsg)}`
    : `https://api.whatsapp.com/send?text=${encodeURIComponent(formattedMsg)}`;

  // Use anchor to open WhatsApp without window.alert/window.open restrictions
  const waLink = document.createElement('a');
  waLink.href = waUrl;
  waLink.target = '_blank';
  waLink.rel = 'noopener noreferrer';
  document.body.appendChild(waLink);
  waLink.click();
  setTimeout(() => {
    if (document.body.contains(waLink)) {
      document.body.removeChild(waLink);
    }
  }, 1000);
}
