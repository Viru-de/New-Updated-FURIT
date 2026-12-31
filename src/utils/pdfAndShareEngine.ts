import jsPDF from 'jspdf';
import html2canvas from 'html2canvas-pro';
import { getDesktopBridge } from '../platform/desktopBridge';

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
      warning: undefined,
    };
  }
  return base;
}

/**
 * Single source of truth for Small Bill (B7) @page margins across both
 * 105 × 148.5 mm (compat) and 88 × 125 mm (standard) paper sizes.
 * Keeping inner container padding at 0 prevents double-margin overflow.
 */
export function getB7PrintPageMargin(spec: { widthMm: number; heightMm: number }): {
  top: number;
  right: number;
  bottom: number;
  left: number;
  css: string;
} {
  if (spec.widthMm >= 100 && spec.heightMm >= 145) {
    return { top: 2, right: 2.5, bottom: 2, left: 2.5, css: '2mm 2.5mm 2mm 2.5mm' };
  }
  return { top: 1.5, right: 2, bottom: 1.5, left: 2, css: '1.5mm 2mm 1.5mm 2mm' };
}

function setImportantStyle(el: HTMLElement, prop: string, value: string): void {
  if (typeof el.style?.setProperty === 'function') {
    el.style.setProperty(prop, value, 'important');
  } else if (el.style) {
    const camel = prop.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    (el.style as unknown as Record<string, string>)[camel] = value;
  }
}

/**
 * Prepares pre-paginated Small Bill (.b7-bill-page) nodes for reliable Chromium printing
 * and PDF export on both 88 × 125 mm and 105 × 148.5 mm paper sizes.
 *
 * - Removes flex-column + table `height: 100%` fragmentation triggers.
 * - Eliminates double padding so @page margins remain the single source of truth.
 * - Measures real natural content height after fonts/images settle:
 *   - Fits on 1 page -> keeps `break-inside: avoid` and optionally sizes the vertical
 *     column-border bridge to an exact pixel height safely below the printable page box.
 *   - Exceeds 1 page -> sets `data-b7-overflow="true"`, `break-inside: auto`, hides the
 *     spacer bridge, and never clips content.
 */
function prepareB7PagesForPrint(
  compatB7Pages: HTMLElement[],
  spec: { widthMm: number; heightMm: number },
  measureAfterMount: boolean,
  mountEl?: HTMLElement | null
): void {
  const b7Margin = getB7PrintPageMargin(spec);
  const pxPerMm = 96 / 25.4;
  const printableWidthMm = Math.max(60, spec.widthMm - b7Margin.left - b7Margin.right);
  // Reserve 2mm rounding slack below physical @page printable height so Chromium never spills a 1-page bill.
  const printableHeightMm = Math.max(80, spec.heightMm - b7Margin.top - b7Margin.bottom - 2);
  const printableHeightPx = printableHeightMm * pxPerMm;
  const targetBridgeHeightMm = spec.heightMm >= 145 ? 126 : 112;
  const targetBridgeHeightPx = Math.min(
    Math.round(targetBridgeHeightMm * pxPerMm),
    Math.floor(printableHeightPx - 8)
  );

  const prevMountCssText = measureAfterMount && mountEl ? mountEl.style?.cssText ?? '' : '';
  if (measureAfterMount && mountEl && mountEl.style) {
    mountEl.style.cssText =
      `display: block !important; position: fixed !important; left: -99999px !important; top: 0 !important; width: ${printableWidthMm}mm !important; visibility: hidden !important; background-color: #ffffff !important; color: #000000 !important; color-scheme: light !important; margin: 0 !important; padding: 0 !important; box-sizing: border-box !important;`;
  }

  try {
    compatB7Pages.forEach((pageEl, idx) => {
      setImportantStyle(pageEl, 'display', 'block');
      setImportantStyle(pageEl, 'height', 'auto');
      setImportantStyle(pageEl, 'min-height', '0');
      setImportantStyle(pageEl, 'max-height', 'none');
      setImportantStyle(pageEl, 'padding', '0');
      setImportantStyle(pageEl, 'margin', '0 auto');
      setImportantStyle(pageEl, 'width', '100%');
      setImportantStyle(pageEl, 'max-width', '100%');
      setImportantStyle(pageEl, 'box-sizing', 'border-box');
      setImportantStyle(pageEl, 'border-bottom', 'none');
      setImportantStyle(pageEl, 'overflow', 'visible');

      const isLast = idx === compatB7Pages.length - 1;
      setImportantStyle(pageEl, 'page-break-after', isLast ? 'auto' : 'always');
      setImportantStyle(pageEl, 'break-after', isLast ? 'auto' : 'page');

      const frameEl = (typeof pageEl.querySelector === 'function'
        ? pageEl.querySelector('.b7-bill-frame')
        : null) as HTMLElement | null;
      const bridgeEl = (typeof pageEl.querySelector === 'function'
        ? pageEl.querySelector('.b7-columns-fill')
        : null) as HTMLElement | null;
      const bridgeTable = (bridgeEl && typeof bridgeEl.querySelector === 'function'
        ? bridgeEl.querySelector('table')
        : null) as HTMLElement | null;

      if (bridgeEl) {
        if (typeof bridgeEl.removeAttribute === 'function') {
          bridgeEl.removeAttribute('data-b7-bridge');
        }
        setImportantStyle(bridgeEl, 'display', 'none');
        setImportantStyle(bridgeEl, 'height', '0');
        setImportantStyle(bridgeEl, 'min-height', '0');
        setImportantStyle(bridgeEl, 'flex', 'none');
      }

      if (frameEl) {
        setImportantStyle(frameEl, 'display', 'block');
        setImportantStyle(frameEl, 'height', 'auto');
        setImportantStyle(frameEl, 'min-height', '0');
        setImportantStyle(frameEl, 'max-height', 'none');
        setImportantStyle(frameEl, 'overflow', 'visible');
      }

      let naturalHeightPx = 0;
      if (measureAfterMount) {
        const rectH =
          typeof pageEl.getBoundingClientRect === 'function'
            ? pageEl.getBoundingClientRect()?.height || 0
            : 0;
        const scrollH = pageEl.scrollHeight || 0;
        naturalHeightPx = Math.max(rectH, scrollH);
      }

      if (measureAfterMount && naturalHeightPx > printableHeightPx) {
        // Dynamic overflow: allow natural pagination without clipping a single line.
        pageEl.setAttribute('data-b7-overflow', 'true');
        setImportantStyle(pageEl, 'break-inside', 'auto');
        setImportantStyle(pageEl, 'page-break-inside', 'auto');
        if (frameEl) {
          setImportantStyle(frameEl, 'break-inside', 'auto');
          setImportantStyle(frameEl, 'page-break-inside', 'auto');
        }
      } else {
        if (typeof pageEl.removeAttribute === 'function') {
          pageEl.removeAttribute('data-b7-overflow');
        }
        setImportantStyle(pageEl, 'break-inside', 'avoid');
        setImportantStyle(pageEl, 'page-break-inside', 'avoid');
        if (frameEl) {
          setImportantStyle(frameEl, 'break-inside', 'avoid');
          setImportantStyle(frameEl, 'page-break-inside', 'avoid');
        }

        if (measureAfterMount && naturalHeightPx > 40 && bridgeEl) {
          const bridgePx = Math.floor(targetBridgeHeightPx - naturalHeightPx);
          if (bridgePx >= 6) {
            bridgeEl.setAttribute('data-b7-bridge', 'active');
            setImportantStyle(bridgeEl, 'display', 'block');
            setImportantStyle(bridgeEl, 'height', `${bridgePx}px`);
            setImportantStyle(bridgeEl, 'min-height', '0');
            setImportantStyle(bridgeEl, 'max-height', `${bridgePx}px`);
            setImportantStyle(bridgeEl, 'flex', 'none');
            setImportantStyle(bridgeEl, 'overflow', 'hidden');
            if (bridgeTable) {
              setImportantStyle(bridgeTable, 'height', `${bridgePx}px`);
              setImportantStyle(bridgeTable, 'max-height', `${bridgePx}px`);
              const bridgeRow = (typeof bridgeTable.querySelector === 'function'
                ? bridgeTable.querySelector('tr')
                : null) as HTMLElement | null;
              if (bridgeRow) {
                setImportantStyle(bridgeRow, 'height', `${bridgePx}px`);
              }
            }
          }
        }
      }
    });
  } finally {
    if (measureAfterMount && mountEl && mountEl.style) {
      mountEl.style.cssText = prevMountCssText;
      mountEl.style.colorScheme = 'light';
    }
  }
}

let lastAppliedPageTargetId: string | undefined;

export interface ResolvedPrintPageConfig {
  effectiveSize: BillPaperSize;
  spec: PaperSizeSpec;
  pageSizeRule: string;
  marginCss: string;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  printableWidthMm: number;
}

function parseMarginCssMm(marginCss: string): {
  top: number;
  right: number;
  bottom: number;
  left: number;
} {
  const parts = String(marginCss || '')
    .trim()
    .split(/\s+/)
    .map((token) => parseFloat(token.replace(/mm$/i, '')))
    .filter((n) => Number.isFinite(n));
  if (parts.length === 1) {
    return { top: parts[0], right: parts[0], bottom: parts[0], left: parts[0] };
  }
  if (parts.length === 2) {
    return { top: parts[0], right: parts[1], bottom: parts[0], left: parts[1] };
  }
  if (parts.length === 3) {
    return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[1] };
  }
  if (parts.length >= 4) {
    return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[3] };
  }
  return { top: 0, right: 0, bottom: 0, left: 0 };
}

/**
 * Single source of truth for `@page` size, margins, and printable width across
 * ALL 10 HariKripa ERP formats (Small Bill 88×125, Small Bill 105×148.5, B6, A5,
 * Medium Bill Compact, A4, A5 Long ST, A5 Short ST, A4 Long ST, A4 Short ST).
 * Shared identically by browser printing, Electron desktop printing, and vector PDF export.
 */
export function resolvePrintPageConfig(
  size: BillPaperSize = 'a5',
  targetElementId?: string,
  ledgerFormatOverride?: 'a5' | 'a5-short' | 'a4' | 'a4-short'
): ResolvedPrintPageConfig {
  const hasDoc = typeof document !== 'undefined';
  const isLedgerPreview =
    targetElementId === 'customer-ledger-preview-print-area' ||
    targetElementId === 'sale-proceeds-preview-print-area';
  const previewLedgerFormat = isLedgerPreview
    ? ledgerFormatOverride ||
      (hasDoc
        ? document
            .getElementById(targetElementId!)
            ?.getAttribute('data-ledger-format')
        : null) ||
      null
    : null;

  const effectiveSize: BillPaperSize =
    isLedgerPreview && previewLedgerFormat
      ? previewLedgerFormat === 'a5' || previewLedgerFormat === 'a5-short'
        ? 'a5'
        : 'a4'
      : size;

  const spec = resolvePaperSizeSpec(effectiveSize, targetElementId);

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
  const isCrateStatementPrint = targetElementId === 'crate-statement-print-area';
  const isCrateAdjPrint = targetElementId === 'crate-adjustment-print-area';
  const isCustomerLedgerA5 = targetElementId === 'customer-ledger-a5-print-area';
  const isCustomerLedgerShort = targetElementId === 'customer-ledger-short-print-area';
  const saleBillEl =
    hasDoc && (targetElementId === 'mandi-print-area' || !targetElementId)
      ? document.getElementById(targetElementId || 'mandi-print-area')
      : null;
  const isSaleBill =
    saleBillEl?.getAttribute('data-bill-kind') === 'sale-bill' ||
    Boolean(saleBillEl?.classList.contains('sale-proceed-print-canvas'));
  const isA5SaleBill = effectiveSize === 'a5' && isSaleBill;

  const LEDGER_PREVIEW_MARGINS: Record<
    'a5' | 'a5-short' | 'a4' | 'a4-short',
    { top: number; right: number; bottom: number; left: number }
  > = {
    a5: { top: 4, right: 5, bottom: 4, left: 5 },
    'a5-short': { top: 3.5, right: 5, bottom: 4, left: 5 },
    a4: { top: 7, right: 7, bottom: 9, left: 7 },
    'a4-short': { top: 7, right: 7, bottom: 7, left: 7 },
  };
  const resolvedPreviewMargins =
    isLedgerPreview &&
    previewLedgerFormat &&
    previewLedgerFormat in LEDGER_PREVIEW_MARGINS
      ? LEDGER_PREVIEW_MARGINS[previewLedgerFormat as keyof typeof LEDGER_PREVIEW_MARGINS]
      : null;
  const resolvedPreviewMarginCss = resolvedPreviewMargins
    ? `${resolvedPreviewMargins.top}mm ${resolvedPreviewMargins.right}mm ${resolvedPreviewMargins.bottom}mm ${resolvedPreviewMargins.left}mm`
    : null;

  const margins: Record<BillPaperSize, string> = isLedgerPreview
    ? resolvedPreviewMarginCss
      ? {
          b7: resolvedPreviewMarginCss,
          b6: resolvedPreviewMarginCss,
          a5: resolvedPreviewMarginCss,
          compact: resolvedPreviewMarginCss,
          a4: resolvedPreviewMarginCss,
        }
      : {
          b7: '3.5mm 5mm 4mm 5mm',
          b6: '3.5mm 5mm 4mm 5mm',
          a5: '3.5mm 5mm 4mm 5mm',
          compact: '3.5mm 5mm 4mm 5mm',
          a4: '7mm 7mm 9mm 7mm',
        }
    : isCustomerLedgerA5
    ? {
        b7: '3mm 3mm 3mm 3mm',
        b6: '4mm 4mm 4mm 4mm',
        a5: '4mm 4.5mm 4mm 4.5mm',
        compact: '4mm 4.5mm 4mm 4.5mm',
        a4: '7mm 6mm 9mm 6mm',
      }
    : isCrateStatementPrint
    ? {
        b7: '3mm 3mm 3mm 3mm',
        b6: '4mm 4mm 4mm 4mm',
        a5: '2mm 4mm 4mm 4mm',
        compact: '2mm 4mm 4mm 4mm',
        a4: '2.5mm 5mm 5mm 5mm',
      }
    : isCrateAdjPrint
    ? {
        b7: '2mm 2.5mm 2mm 2.5mm',
        b6: '3mm 3mm 3mm 3mm',
        a5: '2.5mm 3.5mm 3mm 3.5mm',
        compact: '3mm 4mm 3mm 4mm',
        a4: '3mm 5mm 3.5mm 5mm',
      }
    : isReceiptPrint
    ? {
        b7: '2mm 2.5mm 2mm 2.5mm',
        b6: '1.5mm 3mm 2mm 3mm',
        a5: '2mm 3mm 2.5mm 3mm',
        compact: '1.5mm 4mm 2.5mm 4mm',
        a4: '2mm 5mm 3.5mm 5mm',
      }
    : {
        b7: getB7PrintPageMargin(spec).css,
        b6: isSaleBill ? '2.5mm 3mm 2mm 3mm' : '2mm 3mm 2mm 3mm',
        a5: isA5SaleBill ? '2.5mm 3.5mm 2.5mm 3.5mm' : '1mm 4mm 2mm 4mm',
        compact: isSaleBill ? '2.5mm 3.5mm 2mm 3.5mm' : '2mm 4mm 2.5mm 4mm',
        a4: isCustomerLedgerShort
          ? '7mm 6mm 7mm 6mm'
          : isMultiPageLedgerOrReport
          ? '7mm 6mm 9mm 6mm'
          : isSaleBill
          ? '2.5mm 4mm 3mm 4mm'
          : '1.5mm 5mm 3.5mm 5mm',
      };
  const marginCss = margins[effectiveSize] || margins.a5;
  const parsed = parseMarginCssMm(marginCss);

  // Use standard CSS Paged Media without `!important` or `<length> portrait`
  // so Chromium/Electron accepts every rule natively.
  const pageSizeRule =
    effectiveSize === 'a4'
      ? 'A4 portrait'
      : effectiveSize === 'a5'
      ? 'A5 portrait'
      : `${spec.widthMm}mm ${spec.heightMm}mm`;

  const printableWidthMm = Math.max(40, spec.widthMm - parsed.left - parsed.right);

  return {
    effectiveSize,
    spec,
    pageSizeRule,
    marginCss,
    marginTopMm: parsed.top,
    marginRightMm: parsed.right,
    marginBottomMm: parsed.bottom,
    marginLeftMm: parsed.left,
    printableWidthMm,
  };
}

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

  const { pageSizeRule, marginCss } = resolvePrintPageConfig(
    size,
    targetElementId,
    ledgerFormatOverride
  );
  let styleEl = document.getElementById('dynamic-print-page-style') as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'dynamic-print-page-style';
  }
  lastAppliedPageTargetId = targetElementId;
  document.head.appendChild(styleEl);

  // Keep valid CSS Paged Media syntax without `!important` or `<length> portrait`,
  // which Chromium rejects (falling back to Letter defaults and causing clipping/blank pages).
  styleEl.textContent = `
    @page {
      size: ${pageSizeRule};
      margin: ${marginCss};
    }
    @media print {
      @page {
        size: ${pageSizeRule};
        margin: ${marginCss};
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
  footerLeftText: string | string[] = '',
  dottedFooterLine = false,
  footerRightTopText = ''
): void {
  const total = Math.max(1, pageCount);
  const isNarrow = pageWidthMm <= 105;
  const sideMargin = isNarrow ? 4 : 6;
  const lines = Array.isArray(footerLeftText)
    ? footerLeftText.map((l) => l.trim()).filter(Boolean)
    : footerLeftText.trim()
    ? [footerLeftText.trim()]
    : [];
  const hasThreeRowStack = Boolean(footerRightTopText.trim());
  const isTwoLine = !hasThreeRowStack && lines.length >= 2;
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    const lineStep = isNarrow ? 3.0 : 3.6;
    const footerTextY = hasThreeRowStack
      ? pageHeightMm - (isNarrow ? 2.5 : 3.2)
      : pageHeightMm - (isNarrow ? 3.4 : 4.4);
    const footerLineY = hasThreeRowStack
      ? footerTextY - (isNarrow ? 2.7 : 3.3)
      : pageHeightMm - (isNarrow ? (isTwoLine ? 9 : 6.5) : isTwoLine ? 11.5 : 8.5);
    if (dottedFooterLine) {
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.25);
      doc.setLineDashPattern([0.7, 0.9], 0);
      doc.line(sideMargin, footerLineY, pageWidthMm - sideMargin, footerLineY);
      doc.setLineDashPattern([], 0);
    } else {
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.2);
      doc.line(sideMargin, footerLineY, pageWidthMm - sideMargin, footerLineY);
    }
    doc.setFontSize(isNarrow ? 7 : 8.5);
    doc.setTextColor(30, 41, 59);
    if (hasThreeRowStack) {
      // Exact expected footer layout:
      // Upper line: HARIKRIPA FRUIT COMPANY (left)        Page X of Y (right)
      // Dotted separator line
      // Lower line: Software Developed By: Klyia Technology (left)
      const upperY = footerLineY - (isNarrow ? 1.1 : 1.3);
      doc.setFont('helvetica', 'bold');
      doc.text(footerRightTopText.trim(), sideMargin, upperY, { align: 'left' });
      doc.setFont('helvetica', 'bold');
      doc.text(`Page ${p} of ${total}`, pageWidthMm - sideMargin, upperY, { align: 'right' });
      if (lines.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.text(lines[0], sideMargin, footerTextY, { align: 'left' });
      }
    } else {
      if (lines.length === 1) {
        doc.setFont('helvetica', 'normal');
        doc.text(lines[0], sideMargin, footerTextY);
      } else if (lines.length >= 2) {
        lines.forEach((line, idx) => {
          const y = footerTextY - (lines.length - 1 - idx) * lineStep;
          doc.setFont('helvetica', idx === 0 ? 'bold' : 'normal');
          doc.text(line, sideMargin, y);
        });
      }
      doc.setFont('helvetica', 'bold');
      doc.text(`Page ${p} of ${total}`, pageWidthMm - sideMargin, footerTextY, { align: 'right' });
    }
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
  const measureWidthMm = spec.widthMm >= 200 ? 193 : Math.max(76, spec.widthMm - 6);
  const effectiveMeasureWidthMm =
    isLedgerPreview && (previewLedgerFormat === 'a5' || previewLedgerFormat === 'a5-short')
      ? 136
      : isLedgerPreview && spec.widthMm >= 200
      ? 193
      : isCustomerLedgerA5
      ? 139
      : isCrateStatement && spec.widthMm >= 200
      ? 197
      : isCrateStatement && spec.widthMm >= 140
      ? 138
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
        ? 12
        : previewLedgerFormat === 'a5-short'
        ? 11.5
        : previewLedgerFormat === 'a4-short'
        ? 18
        : isLedgerPreview
        ? 20
        : isCustomerLedgerShort && spec.heightMm >= 250
        ? 20
        : isCrateStatement && spec.heightMm >= 250
        ? 16
        : isCrateStatement
        ? 12
        : spec.heightMm >= 250
        ? 22
        : 18;
    const pageUsableHeightPx = Math.floor((spec.heightMm - safetyMarginMm) * 3.7795);
    const footerReservePx =
      isCustomerLedgerA5 || previewLedgerFormat === 'a5' || previewLedgerFormat === 'a5-short'
        ? Math.max(24, footerH + 6)
        : isCrateStatement
        ? Math.max(24, footerH + 6)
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
      if (isLastPage) {
        pageDiv.style.display = 'block';
      } else {
        pageDiv.style.display = 'flex';
        pageDiv.style.flexDirection = 'column';
        pageDiv.style.justifyContent = 'space-between';
      }
      // Never force a tall min-height on single-page or final pages; it creates trailing blank pages.
      const maxSafeNonLastHeightMm = Math.max(90, spec.heightMm - safetyMarginMm - 4);
      const minPageHeightMm = isLastPage
        ? 0
        : isCustomerLedgerA5 || previewLedgerFormat === 'a5' || previewLedgerFormat === 'a5-short'
        ? Math.min(180, maxSafeNonLastHeightMm)
        : previewLedgerFormat === 'a4-short'
        ? Math.min(262, maxSafeNonLastHeightMm)
        : isLedgerPreview
        ? Math.min(spec.heightMm - 24, maxSafeNonLastHeightMm)
        : isCustomerLedgerShort && spec.heightMm >= 250
        ? Math.min(262, maxSafeNonLastHeightMm)
        : isCrateStatement && spec.heightMm >= 250
        ? Math.min(268, maxSafeNonLastHeightMm)
        : isCrateStatement
        ? Math.min(184, maxSafeNonLastHeightMm)
        : spec.heightMm >= 250
        ? Math.min(spec.heightMm - 26, maxSafeNonLastHeightMm)
        : Math.min(Math.max(90, spec.heightMm - 18), maxSafeNonLastHeightMm);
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
      pageFooter.style.flexShrink = '0';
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
 * Splits a multi-page A4 or A5 Cash Sale, Credit Sale, or Sale Proceed bill clone
 * into clean per-page sections before window.print() so that:
 *  - Single-page bills remain completely untouched.
 *  - Page 1 (and any non-last page) closes its table with a crisp bottom horizontal line.
 *  - Continuation pages (Page 2+) get generous top padding so nothing is clipped.
 *  - Repeating table headings and the final totals/footer stay aligned and unbroken.
 */
function paginateMultiPageSaleBillCloneForPrint(
  clone: HTMLElement,
  mountEl: HTMLElement,
  spec: PaperSizeSpec,
  paperSize: BillPaperSize
): void {
  if (paperSize !== 'a4' && paperSize !== 'a5') return;
  const table = (clone.querySelector('table.bill-items-table') ||
    clone.querySelector('table')) as HTMLTableElement | null;
  const tbody = table?.querySelector('tbody') as HTMLTableSectionElement | null;
  if (!table || !tbody) return;

  const thead = table.querySelector('thead') as HTMLTableSectionElement | null;
  const tfoot = table.querySelector('tfoot') as HTMLTableSectionElement | null;
  const colgroup = table.querySelector('colgroup') as HTMLTableColElement | null;
  const tbodyRows = (Array.from(tbody.querySelectorAll(':scope > tr')) as HTMLTableRowElement[]).filter(
    (tr) => !tr.classList.contains('print:hidden') && tr.style.display !== 'none'
  );
  if (tbodyRows.length === 0) return;

  const cloneChildren = Array.from(clone.children) as HTMLElement[];
  const tableContainerIndex = cloneChildren.findIndex(
    (child) => child === table || child.contains(table)
  );
  const docHeaderNodes =
    tableContainerIndex > 0 ? cloneChildren.slice(0, tableContainerIndex) : [];
  const afterTableNodes =
    tableContainerIndex >= 0 && tableContainerIndex < cloneChildren.length - 1
      ? cloneChildren.slice(tableContainerIndex + 1)
      : [];

  const isA4 = paperSize === 'a4';
  const pageMarginVertMm = isA4 ? 5.5 : 5; // matches @page top+bottom margins
  const pageMarginHorizMm = isA4 ? 8 : 7; // matches @page left+right margins
  const sidePadMm = 3;
  const p1TopPadMm = isA4 ? 2.5 : 2;
  const p1BottomPadMm = isA4 ? 2 : 2.5;
  const contTopPadMm = isA4 ? 4.5 : 4.5;
  const contBottomPadMm = isA4 ? 1.5 : 2;
  const safetyMm = 3;

  const sheetInnerHeightMm = spec.heightMm - pageMarginVertMm;
  const sheetMaxOuterPx = Math.floor((sheetInnerHeightMm - safetyMm) * 3.7795);
  const page1MaxPx = Math.floor((sheetInnerHeightMm - p1TopPadMm - p1BottomPadMm - safetyMm) * 3.7795);
  const contMaxPx = Math.floor((sheetInnerHeightMm - contTopPadMm - contBottomPadMm - safetyMm) * 3.7795);
  const pageOuterWidthMm = Math.max(86, spec.widthMm - pageMarginHorizMm);
  const measureWidthMm = Math.max(80, pageOuterWidthMm - sidePadMm * 2);

  const prevMountCssText = mountEl.style.cssText;
  const prevClonePadding = clone.style.padding;
  const prevClonePaddingTop = clone.style.paddingTop;

  // On A4, temporarily apply Tailwind print:* typography/spacing classes and @media print table/header rules
  // so screen-time height measurement matches actual physical print output accurately.
  const savedInlineStyles = new Map<HTMLElement, string>();
  const saveStyle = (el: HTMLElement) => {
    if (!savedInlineStyles.has(el)) {
      savedInlineStyles.set(el, el.getAttribute('style') || '');
    }
  };
  const restoreStyles = () => {
    savedInlineStyles.forEach((origStyle, el) => {
      if (origStyle) {
        el.setAttribute('style', origStyle);
      } else {
        el.removeAttribute('style');
      }
    });
    savedInlineStyles.clear();
  };
  const applyA4PrintMetricsForMeasure = (rootEl: HTMLElement, tableEl: HTMLTableElement | null) => {
    const parseTwSpacing = (val: string): string | null => {
      if (val === 'px') return '1px';
      const bracket = val.match(/^\[(.+)\]$/);
      if (bracket) return bracket[1];
      const num = parseFloat(val);
      return !isNaN(num) ? `${num * 4}px` : null;
    };
    const allEls = [rootEl, ...Array.from(rootEl.querySelectorAll('*'))];
    allEls.forEach((node) => {
      if (!(node instanceof HTMLElement)) return;
      const clsList = Array.from(node.classList);
      if (clsList.some((c) => c.startsWith('print:'))) {
        saveStyle(node);
        clsList.forEach((cls) => {
          if (!cls.startsWith('print:')) return;
          const util = cls.slice(6);
          const textBracket = util.match(/^text-\[(.+)\]$/);
          if (textBracket) {
            node.style.fontSize = textBracket[1];
          } else if (util === 'text-xs') {
            node.style.fontSize = '12px';
          } else if (util === 'text-sm') {
            node.style.fontSize = '14px';
          } else if (util === 'font-black') {
            node.style.fontWeight = '800';
          } else if (util === 'font-extrabold') {
            node.style.fontWeight = '800';
          } else if (util === 'font-bold') {
            node.style.fontWeight = '700';
          } else if (util === 'font-semibold') {
            node.style.fontWeight = '600';
          } else if (util === 'font-medium') {
            node.style.fontWeight = '500';
          } else if (util === 'font-normal') {
            node.style.fontWeight = '400';
          } else if (util === 'leading-none') {
            node.style.lineHeight = '1';
          } else if (util === 'leading-tight') {
            node.style.lineHeight = '1.25';
          } else if (util === 'leading-snug') {
            node.style.lineHeight = '1.375';
          } else if (util === 'leading-normal') {
            node.style.lineHeight = '1.5';
          } else if (util.startsWith('leading-[')) {
            const m = util.match(/^leading-\[(.+)\]$/);
            if (m) node.style.lineHeight = m[1];
          } else if (util === 'tracking-tight') {
            node.style.letterSpacing = '-0.025em';
          } else if (util === 'whitespace-nowrap') {
            node.style.whiteSpace = 'nowrap';
          } else if (util === 'whitespace-normal') {
            node.style.whiteSpace = 'normal';
          } else if (util === 'border-none') {
            node.style.border = 'none';
          } else if (util.startsWith('px-')) {
            const px = parseTwSpacing(util.slice(3));
            if (px) {
              node.style.paddingLeft = px;
              node.style.paddingRight = px;
            }
          } else if (util.startsWith('py-')) {
            const py = parseTwSpacing(util.slice(3));
            if (py) {
              node.style.paddingTop = py;
              node.style.paddingBottom = py;
            }
          } else if (util.startsWith('pt-')) {
            const pt = parseTwSpacing(util.slice(3));
            if (pt) node.style.paddingTop = pt;
          } else if (util.startsWith('pb-')) {
            const pb = parseTwSpacing(util.slice(3));
            if (pb) node.style.paddingBottom = pb;
          } else if (util.startsWith('pl-')) {
            const pl = parseTwSpacing(util.slice(3));
            if (pl) node.style.paddingLeft = pl;
          } else if (util.startsWith('pr-')) {
            const pr = parseTwSpacing(util.slice(3));
            if (pr) node.style.paddingRight = pr;
          } else if (util.startsWith('p-')) {
            const p = parseTwSpacing(util.slice(2));
            if (p) node.style.padding = p;
          } else if (util.startsWith('mt-')) {
            const mt = parseTwSpacing(util.slice(3));
            if (mt) node.style.marginTop = mt;
          } else if (util.startsWith('mb-')) {
            const mb = parseTwSpacing(util.slice(3));
            if (mb) node.style.marginBottom = mb;
          } else if (util.startsWith('my-')) {
            const my = parseTwSpacing(util.slice(3));
            if (my) {
              node.style.marginTop = my;
              node.style.marginBottom = my;
            }
          } else if (util.startsWith('m-')) {
            const m = parseTwSpacing(util.slice(2));
            if (m) node.style.margin = m;
          }
        });
      }
      // Mirror @media print header rules from src/index.css
      if (clsList.includes('print-business-header--bill')) {
        saveStyle(node);
        node.style.paddingTop = '2px';
        node.style.marginTop = '0';
        node.style.overflow = 'visible';
      }
      if (clsList.includes('print-business-short-name')) {
        saveStyle(node);
        node.style.paddingTop = '2.5px';
        node.style.lineHeight = '1.26';
        node.style.overflow = 'visible';
      }
    });

    if (!tableEl) return;

    // Mirror exact @media print table box rules used on bill-items-table
    saveStyle(tableEl);
    tableEl.style.tableLayout = 'fixed';
    tableEl.style.width = '100%';
    tableEl.style.maxWidth = '100%';
    tableEl.style.borderCollapse = 'collapse';
    tableEl.style.border = '1px solid #000000';
    tableEl.style.boxSizing = 'border-box';

    tableEl.querySelectorAll(':scope > thead > tr > th').forEach((cell) => {
      const el = cell as HTMLElement;
      saveStyle(el);
      el.style.borderTop = '1px solid #000000';
      el.style.borderBottom = '1px solid #000000';
    });
    // Mirror @media print rule removing horizontal borders between interior tbody rows
    tableEl
      .querySelectorAll(':scope > tbody > tr:not(.border-b-2):not(.sale-bill-page-closing-row), :scope > tbody > tr:not(.border-b-2):not(.sale-bill-page-closing-row) > td')
      .forEach((cell) => {
        const el = cell as HTMLElement;
        saveStyle(el);
        el.style.borderTopWidth = '0';
        el.style.borderTopStyle = 'none';
        el.style.borderBottomWidth = '0';
        el.style.borderBottomStyle = 'none';
      });
    tableEl.querySelectorAll('thead th:nth-child(2), tbody td:first-child:not([colspan]) + td').forEach((cell) => {
      const el = cell as HTMLElement;
      saveStyle(el);
      el.style.paddingLeft = '6px';
      el.style.paddingRight = '4px';
      el.style.textAlign = 'left';
      if (el.tagName === 'TD') {
        el.style.whiteSpace = 'normal';
        el.style.overflowWrap = 'anywhere';
        el.style.wordBreak = 'break-word';
      }
    });
    tableEl.querySelectorAll('tbody td:nth-child(5), tbody td:nth-child(6)').forEach((cell) => {
      const el = cell as HTMLElement;
      saveStyle(el);
      el.style.whiteSpace = 'nowrap';
    });
  };

  try {
    // Measure at exact printable content width so wrapped text heights match real print output
    clone.style.padding = '0';
    clone.style.paddingTop = '0';
    mountEl.style.cssText =
      `display: block !important; position: fixed !important; left: -99999px !important; top: 0 !important; width: ${measureWidthMm}mm !important; visibility: hidden !important; background-color: #ffffff !important; color: #000000 !important; color-scheme: light !important;`;

    // Apply print typography/spacing metrics on both A4 and A5 so screen-time height
    // measurement accurately matches physical print output.
    applyA4PrintMetricsForMeasure(clone, table);

    const docHeaderH = docHeaderNodes.reduce(
      (sum, el) => sum + (el.getBoundingClientRect?.().height || 0),
      0
    );
    const theadH = thead?.getBoundingClientRect?.().height || 0;
    const tfootH = tfoot?.getBoundingClientRect?.().height || 0;
    const afterTableH = afterTableNodes.reduce(
      (sum, el) => sum + (el.getBoundingClientRect?.().height || 0),
      0
    );
    const rowHeights = tbodyRows.map((tr) => tr.getBoundingClientRect?.().height || 0);
    restoreStyles();

    const canMeasure = spec.heightMm > 0 && rowHeights.some((h) => h > 0);
    if (!canMeasure) {
      clone.style.padding = prevClonePadding;
      clone.style.paddingTop = prevClonePaddingTop;
      return;
    }

    const totalRowsH = rowHeights.reduce((sum, h) => sum + h, 0);
    const totalSinglePageH = docHeaderH + theadH + totalRowsH + tfootH + afterTableH;

    // Single-page bills remain completely untouched
    if (totalSinglePageH <= page1MaxPx) {
      clone.style.padding = prevClonePadding;
      clone.style.paddingTop = prevClonePaddingTop;
      return;
    }

    interface BillPageSlice {
      includeDocHeader: boolean;
      rows: HTMLTableRowElement[];
      includeTfootAndFooter: boolean;
    }

    const closingLineReservePx = isA4 ? 2 : 4;
    const pages: BillPageSlice[] = [];
    let currentRows: HTMLTableRowElement[] = [];
    let isFirstPage = true;
    let usedPx = docHeaderH + theadH + closingLineReservePx;
    let currentMaxPx = page1MaxPx;

    for (let i = 0; i < tbodyRows.length; i++) {
      const rH = rowHeights[i] || 0;
      if (currentRows.length > 0 && usedPx + rH > currentMaxPx) {
        pages.push({ includeDocHeader: isFirstPage, rows: currentRows, includeTfootAndFooter: false });
        isFirstPage = false;
        currentRows = [];
        currentMaxPx = contMaxPx;
        usedPx = theadH + closingLineReservePx;
      }
      currentRows.push(tbodyRows[i]);
      usedPx += rH;
    }

    const tailH = tfootH + afterTableH;
    const usedWithoutClosing = usedPx - closingLineReservePx;
    if (usedWithoutClosing + tailH > currentMaxPx) {
      if (currentRows.length > 1) {
        // Bring 1–2 trailing rows onto the final page so totals never float alone
        const movedRows: HTMLTableRowElement[] = [currentRows.pop()!];
        const movedH = rowHeights[tbodyRows.length - 1] || 0;
        if (
          currentRows.length > 1 &&
          theadH + movedH + (rowHeights[tbodyRows.length - 2] || 0) + tailH <= contMaxPx
        ) {
          movedRows.unshift(currentRows.pop()!);
        }
        pages.push({ includeDocHeader: isFirstPage, rows: currentRows, includeTfootAndFooter: false });
        pages.push({ includeDocHeader: false, rows: movedRows, includeTfootAndFooter: true });
      } else {
        pages.push({ includeDocHeader: isFirstPage, rows: currentRows, includeTfootAndFooter: false });
        pages.push({ includeDocHeader: false, rows: [], includeTfootAndFooter: true });
      }
    } else {
      pages.push({ includeDocHeader: isFirstPage, rows: currentRows, includeTfootAndFooter: true });
    }

    const tableClass = table.className;
    const tableStyle = table.getAttribute('style') || '';
    const tbodyClass = tbody.className;

    const buildPageDiv = (page: BillPageSlice, pIdx: number, pageCount: number): HTMLDivElement => {
      const isLastPage = pIdx === pageCount - 1;
      const pageDiv = document.createElement('div');
      pageDiv.className = 'sale-bill-print-page';
      // Use block layout on A4 and A5 to avoid Chromium flex-container premature page breaks
      pageDiv.style.display = 'block';
      pageDiv.style.boxSizing = 'border-box';
      pageDiv.style.width = '100%';
      pageDiv.style.maxWidth = '100%';
      pageDiv.style.margin = '0';
      pageDiv.style.padding =
        pIdx === 0
          ? `${p1TopPadMm}mm ${sidePadMm}mm ${p1BottomPadMm}mm ${sidePadMm}mm`
          : `${contTopPadMm}mm ${sidePadMm}mm ${contBottomPadMm}mm ${sidePadMm}mm`;
      pageDiv.style.backgroundColor = '#ffffff';
      pageDiv.style.color = '#000000';
      pageDiv.style.overflow = 'visible';
      pageDiv.style.pageBreakAfter = isLastPage ? 'auto' : 'always';
      (pageDiv.style as any).breakAfter = isLastPage ? 'auto' : 'page';

      if (page.includeDocHeader) {
        docHeaderNodes.forEach((node) => {
          pageDiv.appendChild(node.cloneNode(true));
        });
      }

      const pageTable = document.createElement('table');
      pageTable.className = tableClass;
      if (tableStyle) pageTable.setAttribute('style', tableStyle);
      pageTable.style.width = '100%';
      pageTable.style.maxWidth = '100%';
      pageTable.style.tableLayout = 'fixed';
      pageTable.style.borderCollapse = 'collapse';
      pageTable.style.border = '1px solid #000000';
      pageTable.style.boxSizing = 'border-box';
      pageTable.style.margin = '0';
      if (colgroup) pageTable.appendChild(colgroup.cloneNode(true));

      const includeThead = Boolean(thead && (page.rows.length > 0 || !page.includeTfootAndFooter));
      if (includeThead && thead) {
        const theadClone = thead.cloneNode(true) as HTMLTableSectionElement;
        theadClone.querySelectorAll('th').forEach((th) => {
          (th as HTMLElement).style.borderTop = '1px solid #000000';
          (th as HTMLElement).style.borderBottom = '1px solid #000000';
        });
        pageTable.appendChild(theadClone);
      }

      if (page.rows.length > 0) {
        const pageTbody = document.createElement('tbody');
        pageTbody.className = tbodyClass;
        page.rows.forEach((tr, rIdx) => {
          const trClone = tr.cloneNode(true) as HTMLTableRowElement;
          const isClosingRow = !isLastPage && rIdx === page.rows.length - 1;
          if (isClosingRow) {
            trClone.classList.add('sale-bill-page-closing-row');
            trClone.querySelectorAll('td').forEach((td) => {
              (td as HTMLElement).style.setProperty('border-bottom', '1px solid #000000', 'important');
              (td as HTMLElement).style.setProperty('border-bottom-style', 'solid', 'important');
            });
          }
          pageTbody.appendChild(trClone);
        });
        pageTable.appendChild(pageTbody);
      }

      if (page.includeTfootAndFooter && tfoot) {
        pageTable.appendChild(tfoot.cloneNode(true));
      }

      pageDiv.appendChild(pageTable);

      if (page.includeTfootAndFooter && afterTableNodes.length > 0) {
        afterTableNodes.forEach((node) => {
          pageDiv.appendChild(node.cloneNode(true));
        });
      }

      return pageDiv;
    };

    // On both A4 and A5, verify actual rendered height of every pageDiv at exact printable width:
    // 1) Pull rows forward (or merge a trailing final page) whenever Page 1/Page 2 genuinely has space left.
    // 2) Push overflowing trailing rows to the next page so no page spills into an extra blank sheet.
    if (pages.length > 1) {
      const originalCloneChildren = Array.from(clone.childNodes);
      const measurePageHeight = (page: BillPageSlice, pIdx: number, pageCount: number): number => {
        const testDiv = buildPageDiv(page, pIdx, pageCount);
        clone.innerHTML = '';
        clone.appendChild(testDiv);
        const testTable = testDiv.querySelector('table') as HTMLTableElement | null;
        applyA4PrintMetricsForMeasure(testDiv, testTable);
        const h = testDiv.getBoundingClientRect?.().height || 0;
        restoreStyles();
        return h;
      };

      mountEl.style.width = `${pageOuterWidthMm}mm`;

      // Pass 1: pull rows forward into any underfilled page (and merge final page if it fits completely)
      let idx = 0;
      while (idx < pages.length - 1) {
        const cur = pages[idx];
        const next = pages[idx + 1];
        const nextIsLast = idx + 1 === pages.length - 1;

        if (nextIsLast) {
          const mergedCandidate: BillPageSlice = {
            includeDocHeader: cur.includeDocHeader,
            rows: [...cur.rows, ...next.rows],
            includeTfootAndFooter: true,
          };
          if (measurePageHeight(mergedCandidate, idx, pages.length - 1) <= sheetMaxOuterPx) {
            pages.splice(idx, 2, mergedCandidate);
            continue;
          }
        }

        while (next.rows.length > (nextIsLast ? 1 : 0)) {
          const candidateRow = next.rows[0];
          const trialCur: BillPageSlice = {
            includeDocHeader: cur.includeDocHeader,
            rows: [...cur.rows, candidateRow],
            includeTfootAndFooter: false,
          };
          if (measurePageHeight(trialCur, idx, pages.length) <= sheetMaxOuterPx) {
            cur.rows.push(next.rows.shift()!);
          } else {
            break;
          }
        }

        if (!nextIsLast && next.rows.length === 0) {
          pages.splice(idx + 1, 1);
          continue;
        }
        idx++;
      }

      // Pass 2: guarantee no page exceeds sheetMaxOuterPx (prevent 1-row overflow -> blank Page 2)
      idx = 0;
      while (idx < pages.length) {
        const cur = pages[idx];
        if (measurePageHeight(cur, idx, pages.length) <= sheetMaxOuterPx) {
          idx++;
          continue;
        }

        if (idx === pages.length - 1) {
          // Last page itself overflows: spill trailing rows + tfoot/footer onto a new final page
          if (cur.rows.length === 0) break;
          const movedRows: HTMLTableRowElement[] = [cur.rows.pop()!];
          const newLast: BillPageSlice = {
            includeDocHeader: false,
            rows: movedRows,
            includeTfootAndFooter: true,
          };
          cur.includeTfootAndFooter = false;
          // Move 1 more row if it keeps totals paired nicely and fits
          if (cur.rows.length > 1) {
            const extraCandidate: BillPageSlice = {
              includeDocHeader: false,
              rows: [cur.rows[cur.rows.length - 1], ...movedRows],
              includeTfootAndFooter: true,
            };
            if (measurePageHeight(extraCandidate, idx + 1, pages.length + 1) <= sheetMaxOuterPx) {
              movedRows.unshift(cur.rows.pop()!);
            }
          }
          pages.push(newLast);
          // Continue checking cur (now non-last) on the same index
          continue;
        }

        // Non-last page overflows: push its last row onto the next page
        if (cur.rows.length <= 1) {
          idx++;
          continue;
        }
        pages[idx + 1].rows.unshift(cur.rows.pop()!);
      }

      // If merging brought everything cleanly onto 1 page, leave the original bill untouched
      if (pages.length <= 1) {
        clone.innerHTML = '';
        originalCloneChildren.forEach((node) => clone.appendChild(node));
        clone.style.padding = prevClonePadding;
        clone.style.paddingTop = prevClonePaddingTop;
        return;
      }
    }

    const totalPages = pages.length;
    if (totalPages <= 1) {
      clone.style.padding = prevClonePadding;
      clone.style.paddingTop = prevClonePaddingTop;
      return;
    }

    clone.setAttribute('data-sale-bill-paginated', 'true');
    clone.style.padding = '0';
    clone.style.paddingTop = '0';
    clone.innerHTML = '';

    pages.forEach((page, pIdx) => {
      clone.appendChild(buildPageDiv(page, pIdx, totalPages));
    });
  } finally {
    restoreStyles();
    mountEl.style.cssText = prevMountCssText;
    mountEl.style.colorScheme = 'light';
  }
}

function escapeHtmlAttribute(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Waits for local/web fonts and all <img> elements within the printable node
 * to finish loading and decoding before layout measurement, printing, or PDF capture.
 */
async function waitForPrintableAssetsReady(
  root: HTMLElement | null,
  timeoutMs = 2500
): Promise<void> {
  if (typeof document === 'undefined') return;

  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  if (document.fonts && document.fonts.ready) {
    try {
      await Promise.race([document.fonts.ready, wait(timeoutMs)]);
    } catch {
      // Proceed even if fonts.ready rejects
    }
  }

  if (!root) return;
  const imgs = Array.from(root.querySelectorAll('img'));
  if (imgs.length === 0) return;

  await Promise.all(
    imgs.map(async (img) => {
      try {
        if (!img.complete) {
          await Promise.race([
            new Promise<void>((resolve) => {
              img.addEventListener('load', () => resolve(), { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
            }),
            wait(timeoutMs),
          ]);
        }
        if (typeof img.decode === 'function') {
          await Promise.race([img.decode().catch(() => undefined), wait(1500)]);
        }
      } catch {
        // Ignore decode failure for individual images so printing still proceeds
      }
    })
  );
}

export type DesktopPrintBillKind = 'cash-sale' | 'credit-sale' | 'sale-proceed' | 'other';

/**
 * Identifies the exact bill type from the printable DOM node so Cash Sale,
 * Credit Sale, and Sale Proceed follow strictly independent desktop alignment rules.
 */
export function resolveDesktopPrintBillKind(
  el: HTMLElement | null | undefined
): DesktopPrintBillKind {
  if (!el || typeof el.getAttribute !== 'function') return 'other';
  const saleType = (el.getAttribute('data-sale-type') || '').trim().toLowerCase();
  const billKind = (el.getAttribute('data-bill-kind') || '').trim().toLowerCase();
  if (saleType === 'cash') return 'cash-sale';
  if (saleType === 'credit') return 'credit-sale';
  if (
    billKind === 'sale-proceed' ||
    saleType === 'sale-proceed' ||
    Boolean(el.classList?.contains('sale-proceed-print-canvas'))
  ) {
    return 'sale-proceed';
  }
  return 'other';
}

function buildCashSalePrintAlignmentCss(): string {
  return `
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="cash"],
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="cash"] .b7-bill-page,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="cash"] .sale-bill-print-page {
      position: static !important;
      left: auto !important;
      right: auto !important;
      margin-left: auto !important;
      margin-right: auto !important;
      box-sizing: border-box !important;
      transform: none !important;
      transform-origin: top center !important;
    }
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="cash"]:not([data-paper-size="b7"]):not([data-sale-bill-paginated="true"]),
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="cash"] .b7-bill-page,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="cash"] .sale-bill-print-page {
      padding-left: 1.5mm !important;
      padding-right: 1.5mm !important;
    }
  `;
}

function buildCreditSalePrintAlignmentCss(): string {
  return `
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="credit"],
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="credit"] .b7-bill-page,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="credit"] .sale-bill-print-page {
      position: static !important;
      left: auto !important;
      right: auto !important;
      margin-left: auto !important;
      margin-right: auto !important;
      box-sizing: border-box !important;
      transform: none !important;
      transform-origin: top center !important;
    }
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="credit"]:not([data-paper-size="b7"]):not([data-sale-bill-paginated="true"]),
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="credit"] .b7-bill-page,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="credit"] .sale-bill-print-page {
      padding-left: 1.5mm !important;
      padding-right: 1.5mm !important;
    }
  `;
}

function buildSaleProceedPrintAlignmentCss(): string {
  return `
    #erp-isolated-print-mount #mandi-print-area.sale-proceed-print-canvas,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-proceed"],
    #erp-isolated-print-mount #mandi-print-area.sale-proceed-print-canvas .b7-bill-page,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-proceed"] .b7-bill-page,
    #erp-isolated-print-mount #mandi-print-area.sale-proceed-print-canvas .b7-bill-frame,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-proceed"] .b7-bill-frame,
    #erp-isolated-print-mount #mandi-print-area.sale-proceed-print-canvas .b7-bill-header,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-proceed"] .b7-bill-header,
    #erp-isolated-print-mount #mandi-print-area.sale-proceed-print-canvas > div:first-child,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-proceed"] > div:first-child,
    #erp-isolated-print-mount #mandi-print-area.sale-proceed-print-canvas .print-business-header--bill,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-proceed"] .print-business-header--bill,
    #erp-isolated-print-mount #mandi-print-area.sale-proceed-print-canvas .print-business-header--bill > :first-child,
    #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-proceed"] .print-business-header--bill > :first-child {
      display: block !important;
      position: static !important;
      top: 0 !important;
      bottom: auto !important;
      margin-top: 0 !important;
      margin-left: auto !important;
      margin-right: auto !important;
      padding-top: 0 !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      vertical-align: top !important;
      transform: none !important;
      transform-origin: top center !important;
      break-before: avoid !important;
      page-break-before: avoid !important;
    }
  `;
}

/**
 * Builds a complete, static, light-mode HTML document containing ONLY the
 * prepared printable bill markup and active ERP stylesheets.
 * Used by Electron's dedicated hidden print BrowserWindow so printing never
 * races against SPA modal unmounting or `afterprint` cleanup.
 */
export function buildStandalonePrintHtml(
  mountEl: HTMLElement,
  opts: {
    title?: string;
    printTargetId?: string;
    pageSize: BillPaperSize;
    widthMm: number;
    heightMm: number;
    pageSizeRule?: string;
    marginCss?: string;
    printableWidthMm?: number;
    alignTopCenter?: boolean;
    billKind?: DesktopPrintBillKind;
  }
): string {
  const baseHref =
    typeof document !== 'undefined' && document.baseURI
      ? document.baseURI
      : typeof window !== 'undefined' && window.location?.href
      ? window.location.href
      : 'app://harikripa/';

  const headParts: string[] = [];
  if (typeof document !== 'undefined') {
    const nodes = Array.from(
      document.head.querySelectorAll('link[rel="stylesheet"], style')
    );
    for (const node of nodes) {
      if (node.tagName === 'LINK') {
        const link = node as HTMLLinkElement;
        const rawHref = link.getAttribute('href');
        if (!rawHref) continue;
        let absHref = rawHref;
        try {
          absHref = new URL(rawHref, baseHref).href;
        } catch {
          absHref = rawHref;
        }
        const mediaAttr = link.media ? ` media="${escapeHtmlAttribute(link.media)}"` : '';
        headParts.push(`<link rel="stylesheet" href="${escapeHtmlAttribute(absHref)}"${mediaAttr} />`);
      } else if (node.tagName === 'STYLE') {
        const styleEl = node as HTMLStyleElement;
        const cssText = styleEl.textContent || '';
        if (!cssText.trim()) continue;
        const idAttr = styleEl.id ? ` id="${escapeHtmlAttribute(styleEl.id)}"` : '';
        const mediaAttr = styleEl.media ? ` media="${escapeHtmlAttribute(styleEl.media)}"` : '';
        headParts.push(`<style${idAttr}${mediaAttr}>${cssText}</style>`);
      }
    }
  }

  // Emit exact @page size & margin for ALL 10 formats so Electron's dedicated print window
  // preserves exact 1:1 physical dimensions even when a Windows driver defaults to A4/Letter.
  const resolvedPageSizeRule =
    opts.pageSizeRule && opts.pageSizeRule.trim().length > 0
      ? opts.pageSizeRule.trim()
      : opts.pageSize === 'a4'
      ? 'A4 portrait'
      : opts.pageSize === 'a5'
      ? 'A5 portrait'
      : `${opts.widthMm}mm ${opts.heightMm}mm`;
  const resolvedMarginCss =
    opts.marginCss && opts.marginCss.trim().length > 0
      ? opts.marginCss.trim()
      : opts.pageSize === 'b7'
      ? getB7PrintPageMargin({ widthMm: opts.widthMm, heightMm: opts.heightMm }).css
      : opts.pageSize === 'b6'
      ? '2.5mm 3mm 2mm 3mm'
      : opts.pageSize === 'compact'
      ? '2.5mm 3.5mm 2mm 3.5mm'
      : opts.pageSize === 'a5'
      ? '2.5mm 3.5mm 2.5mm 3.5mm'
      : '2.5mm 4mm 3mm 4mm';
  const parsedMargins = parseMarginCssMm(resolvedMarginCss);
  const resolvedPrintableWidthMm =
    typeof opts.printableWidthMm === 'number' &&
    Number.isFinite(opts.printableWidthMm) &&
    opts.printableWidthMm > 0
      ? opts.printableWidthMm
      : Math.max(40, opts.widthMm - parsedMargins.left - parsedMargins.right);

  // Preserve exact horizontal centering (margin: 0 auto) from the first working version.
  // alignTopCenter fixes ONLY vertical top positioning (zero blank top gap, zero left/right shift).
  const mountMarginCss = '0 auto';
  const topCenterRules = opts.alignTopCenter
    ? `
      position: static !important;
      top: 0 !important;
      bottom: auto !important;
      margin-top: 0 !important;
      margin-bottom: 0 !important;
      margin-left: auto !important;
      margin-right: auto !important;
      vertical-align: top !important;
      transform-origin: top center !important;
      break-before: avoid !important;
      page-break-before: avoid !important;`
    : '';

  const b7InnerOverrideCss =
    opts.pageSize === 'b7'
      ? `
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"] {
        padding: 0 !important;
        margin: ${mountMarginCss} !important;
        width: 100% !important;
        max-width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
      }`
      : '';

  const activeBillKind: DesktopPrintBillKind = opts.billKind ?? 'other';
  const isCashOrCredit =
    activeBillKind === 'cash-sale' || activeBillKind === 'credit-sale';
  const independentBillAlignmentCss =
    activeBillKind === 'cash-sale'
      ? buildCashSalePrintAlignmentCss()
      : activeBillKind === 'credit-sale'
      ? buildCreditSalePrintAlignmentCss()
      : activeBillKind === 'sale-proceed'
      ? buildSaleProceedPrintAlignmentCss()
      : '';

  const b7PageAlignOverrideCss =
    opts.alignTopCenter && opts.pageSize === 'b7'
      ? `
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"],
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"],
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] .b7-bill-page,
      #erp-isolated-print-mount #mandi-print-area .b7-bill-page,
      #erp-isolated-print-mount .b7-bill-page {
        display: block !important;
        position: static !important;
        left: auto !important;
        right: auto !important;
        top: 0 !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        margin: 0 auto !important;
        margin-top: 0 !important;
        margin-right: auto !important;
        margin-bottom: 0 !important;
        margin-left: auto !important;${isCashOrCredit ? '' : '\n        padding-top: 0 !important;'}
        vertical-align: top !important;
        transform: none !important;
        transform-origin: top center !important;
      }
      #erp-isolated-print-mount .b7-bill-page:first-child {
        break-before: avoid !important;
        page-break-before: avoid !important;
      }`
      : '';

  const htmlBodyTopCenterRules = opts.alignTopCenter
    ? `
      position: static !important;
      top: 0 !important;
      vertical-align: top !important;
      transform-origin: top center !important;
      break-before: auto !important;
      page-break-before: auto !important;`
    : '';

  // Ensure the isolated print mount is visibly laid out & rasterized in BOTH screen and print media
  // inside Electron's dedicated print BrowserWindow (overrides screen-only `#erp-isolated-print-mount { display: none !important; }`).
  // Preserve exact original bill width, horizontal centering (margin: 0 auto), and 1:1 scale (zoom: 1).
  const visibilityOverrideCss = `
    @page {
      size: ${resolvedPageSizeRule};
      margin: ${resolvedMarginCss};
    }
    html,
    body {
      display: block !important;
      visibility: visible !important;
      opacity: 1 !important;
      zoom: 1 !important;
      transform: none !important;
      background-color: #ffffff !important;
      background: #ffffff !important;
      color: #000000 !important;
      color-scheme: light !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      margin: 0 !important;
      padding: 0 !important;
      width: 100% !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      overflow: visible !important;${htmlBodyTopCenterRules}
    }
    #erp-isolated-print-mount {
      display: block !important;
      visibility: visible !important;
      opacity: 1 !important;
      zoom: 1 !important;
      transform: none !important;
      position: static !important;
      top: 0 !important;
      box-sizing: border-box !important;
      width: 100% !important;
      max-width: ${resolvedPrintableWidthMm}mm !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      margin: ${mountMarginCss} !important;
      padding: 0 !important;
      background-color: #ffffff !important;
      background: #ffffff !important;
      color: #000000 !important;
      color-scheme: light !important;
      border: none !important;
      outline: none !important;
      box-shadow: none !important;
      overflow: visible !important;
      font-synthesis-weight: none !important;${topCenterRules}
    }
    ${opts.alignTopCenter ? '#erp-isolated-print-mount > * { box-sizing: border-box !important; margin-left: auto !important; margin-right: auto !important; margin-top: 0 !important; }' : ''}
    #erp-isolated-print-mount * {
      font-synthesis-weight: none !important;
    }
    @media print {
      @page {
        size: ${resolvedPageSizeRule};
        margin: ${resolvedMarginCss};
      }
      html,
      body,
      #erp-isolated-print-mount {
        display: block !important;
        visibility: visible !important;
        opacity: 1 !important;
        zoom: 1 !important;
        transform: none !important;
      }
      #erp-isolated-print-mount {
        box-sizing: border-box !important;
        width: 100% !important;
        max-width: ${resolvedPrintableWidthMm}mm !important;
        margin: ${mountMarginCss} !important;${topCenterRules}
      }
      ${opts.alignTopCenter ? '#erp-isolated-print-mount > * { box-sizing: border-box !important; margin-left: auto !important; margin-right: auto !important; margin-top: 0 !important; }' : ''}
      html,
      body,
      #erp-isolated-print-mount,
      #erp-isolated-print-mount * {
        font-synthesis-weight: none !important;
      }
      ${b7InnerOverrideCss}
      ${b7PageAlignOverrideCss}
      ${independentBillAlignmentCss}
    }
  `;

  const safeTitle = escapeHtmlAttribute(opts.title || 'HariKripa ERP Print');
  const safeTargetAttr = opts.printTargetId
    ? ` data-print-target="${escapeHtmlAttribute(opts.printTargetId)}"`
    : '';
  const safeBillKindAttr =
    opts.billKind && opts.billKind !== 'other'
      ? ` data-print-bill-kind="${escapeHtmlAttribute(opts.billKind)}"`
      : '';
  const safePaperAttr = escapeHtmlAttribute(opts.pageSize);
  const safeBaseHref = escapeHtmlAttribute(baseHref);

  return `<!doctype html>
<html lang="en" class="light" data-theme="light">
<head>
  <meta charset="utf-8" />
  <base href="${safeBaseHref}" />
  <title>${safeTitle}</title>
  ${headParts.join('\n  ')}
  <style id="electron-print-visibility-override">${visibilityOverrideCss}</style>
</head>
<body class="light bg-white text-black has-print-mount" data-theme="light"${safeTargetAttr}${safeBillKindAttr} data-print-paper-size="${safePaperAttr}" data-print-width-mm="${opts.widthMm}" data-print-height-mm="${opts.heightMm}" data-printable-width-mm="${resolvedPrintableWidthMm}">
  <div id="erp-isolated-print-mount" class="light bg-white text-black" data-theme="light">${mountEl.innerHTML}</div>
</body>
</html>`;
}

function resolveEffectivePrintTargetAndSize(
  paperSize: BillPaperSize = 'a5',
  targetElementId?: string
): { chosenSize: BillPaperSize; targetEl: HTMLElement | null; isPreviewPrintTarget: boolean } {
  const isPreviewPrintTarget =
    targetElementId === 'customer-ledger-preview-print-area' ||
    targetElementId === 'sale-proceeds-preview-print-area';
  const previewEl =
    isPreviewPrintTarget && targetElementId ? document.getElementById(targetElementId) : null;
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

  let targetEl: HTMLElement | null = null;
  if (targetElementId) {
    targetEl = document.getElementById(targetElementId);
  }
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
  if (!targetEl) {
    targetEl =
      (document.querySelector('.print-bill-canvas') as HTMLElement) ||
      (document.querySelector('.erp-print-area') as HTMLElement) ||
      (document.querySelector('[data-theme-isolated="true"]') as HTMLElement);
  }
  return { chosenSize, targetEl, isPreviewPrintTarget };
}

/**
 * Safely trigger browser or Electron desktop print using an isolated print mount outside #root.
 * In Electron desktop mode, sends sanitized standalone HTML to a dedicated print BrowserWindow
 * so printing never races against SPA modal closing or premature `afterprint` cleanup.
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

  const { chosenSize, targetEl } = resolveEffectivePrintTargetAndSize(paperSize, targetElementId);

  // If no specific container is found, fall back to native Electron print or browser window.print()
  if (!targetEl) {
    const desktopPrint = getDesktopBridge()?.print?.printCurrentView;
    if (desktopPrint) {
      const fallbackSpec = resolvePaperSizeSpec(chosenSize);
      await desktopPrint({
        silent: false,
        pageSize: chosenSize,
        widthMm: fallbackSpec.widthMm,
        heightMm: fallbackSpec.heightMm,
      });
    } else {
      window.print();
    }
    return;
  }

  const spec = resolvePaperSizeSpec(chosenSize, targetEl);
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

  let clone: HTMLElement;
  let hasPrepaginatedB7Pages = false;
  let isA4OrA5SaleBillClone = false;

  try {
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
    clone = targetEl.cloneNode(true) as HTMLElement;
    clone.setAttribute('data-paper-size', chosenSize);

    const isCompat105 = clone.getAttribute('data-compat-105') === 'true';
    const compatB7Pages = isCompat105
      ? (Array.from(clone.querySelectorAll('.b7-bill-page')) as HTMLElement[])
      : [];
    hasPrepaginatedB7Pages = compatB7Pages.length > 0;

  // 5. Sanitize and prepare clone for pristine white-background print
  clone.classList.remove('hidden');
  clone.style.display = 'block';
  clone.style.visibility = 'visible';
  clone.style.position = 'static';
  clone.style.top = '0';
  clone.style.verticalAlign = 'top';
  clone.style.transform = 'none';
  clone.style.boxSizing = 'border-box';
  clone.style.width = '100%';
  clone.style.maxWidth = '100%';
  clone.style.height = 'auto';
  clone.style.minHeight = '0';
  clone.style.maxHeight = 'none';
  clone.style.margin = '0 auto';
  const isReceiptClone = clone.id === 'receipt-print-area';
  const isCrateReceiptClone = clone.id === 'crate-receipt-print-area';
  const isCrateStatementClone = clone.id === 'crate-statement-print-area';
  const isCrateAdjClone = clone.id === 'crate-adjustment-print-area';
  const isCustomerLedgerA5Clone = clone.id === 'customer-ledger-a5-print-area';
  const isLedgerPreviewClone =
    clone.id === 'customer-ledger-preview-print-area' ||
    clone.id === 'sale-proceeds-preview-print-area';
  isA4OrA5SaleBillClone =
    (chosenSize === 'a4' || chosenSize === 'a5') &&
    clone.id === 'mandi-print-area' &&
    (clone.getAttribute('data-bill-kind') === 'sale-bill' ||
      clone.classList.contains('sale-proceed-print-canvas'));
  const isA5SaleBillClone = chosenSize === 'a5' && isA4OrA5SaleBillClone;
  const isA4SaleBillClone = chosenSize === 'a4' && isA4OrA5SaleBillClone;
  const isReceiptOrCratePrint =
    isReceiptClone || isCrateReceiptClone || isCrateAdjClone;
  const isSmallBillReceiptOrCrate = isReceiptOrCratePrint && chosenSize === 'b7';
  const receiptOrCrateTopPad =
    chosenSize === 'b7'
      ? '1.5mm'
      : chosenSize === 'b6'
      ? '2.5mm'
      : chosenSize === 'a5' || chosenSize === 'compact'
      ? '3mm'
      : '3.5mm';
  // Provide print-safe internal padding so content never cuts at physical sheet boundaries
  const safePad = isLedgerPreviewClone || isCrateStatementClone
    ? chosenSize === 'a5'
      ? '0 1mm'
      : '0 1.5mm'
    : hasPrepaginatedB7Pages || isCustomerLedgerA5Clone
    ? '0'
    : isSmallBillReceiptOrCrate
    ? '1.5mm 2.5mm 1.5mm 2.5mm'
    : isCrateAdjClone
    ? chosenSize === 'b6'
      ? '2.5mm 3mm 2.5mm 3mm'
      : chosenSize === 'a5'
      ? '3mm 3mm 2.5mm 3mm'
      : chosenSize === 'compact'
      ? '3mm 3.5mm 2.5mm 3.5mm'
      : '3.5mm 4mm 3mm 4mm'
    : isReceiptClone
    ? chosenSize === 'b6'
      ? '2.5mm 2.5mm 2mm 2.5mm'
      : chosenSize === 'a5'
      ? '3mm 3.5mm 3mm 3.5mm'
      : chosenSize === 'compact'
      ? '3mm 3.5mm 3mm 3.5mm'
      : '3.5mm 4.5mm 3.5mm 4.5mm'
    : isCrateReceiptClone
    ? chosenSize === 'b6'
      ? '2.5mm 2.5mm 2mm 2.5mm'
      : chosenSize === 'a5'
      ? '3mm 3.5mm 3mm 3.5mm'
      : chosenSize === 'compact'
      ? '3mm 3.5mm 3mm 3.5mm'
      : '3.5mm 4.5mm 3.5mm 4.5mm'
    : isA5SaleBillClone
    ? '2mm 3mm 2mm 3mm'
    : isA4SaleBillClone
    ? '2.5mm 3mm 2mm 3mm'
    : chosenSize === 'b7'
    ? '0'
    : chosenSize === 'b6'
    ? '0.5mm 1.5mm 1mm 1.5mm'
    : chosenSize === 'compact'
    ? '1mm 2.5mm 1.5mm 2.5mm'
    : '1mm 2.5mm 2mm 2.5mm';
  clone.style.padding = safePad;
  clone.style.paddingTop = isReceiptOrCratePrint
    ? receiptOrCrateTopPad
    : isA5SaleBillClone
    ? '2mm'
    : isA4SaleBillClone
    ? '2.5mm'
    : clone.id === 'report-print-area'
    ? '1.5mm'
    : '0mm';
  clone.style.marginTop = '0';

  if (hasPrepaginatedB7Pages) {
    prepareB7PagesForPrint(compatB7Pages, spec, false);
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
    if (el.classList.contains('font-devanagari') || el.classList.contains('sp-hindi-text')) {
      el.style.fontFamily = "'Noto Sans Devanagari', 'Plus Jakarta Sans', Arial, sans-serif";
      if (
        el.classList.contains('font-mono') ||
        el.classList.contains('font-mono-numbers') ||
        el.tagName === 'TD' ||
        el.tagName === 'TH'
      ) {
        el.style.fontVariantNumeric = 'tabular-nums';
      }
    } else if (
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

  // Wait for local English/Hindi webfonts and any embedded/logo images before measuring heights
  // so pagination matches exactly what Chromium prints.
  await waitForPrintableAssetsReady(clone, 2500);

  if (hasPrepaginatedB7Pages) {
    const mountedB7Pages = Array.from(clone.querySelectorAll('.b7-bill-page')) as HTMLElement[];
    if (mountedB7Pages.length > 0) {
      prepareB7PagesForPrint(mountedB7Pages, spec, true, mountEl);
      mountedB7Pages.forEach((p) => {
        setImportantStyle(p, 'margin', '0 auto');
        setImportantStyle(p, 'margin-top', '0');
        setImportantStyle(p, 'margin-left', 'auto');
        setImportantStyle(p, 'margin-right', 'auto');
        setImportantStyle(p, 'padding-top', '0');
        setImportantStyle(p, 'position', 'static');
        setImportantStyle(p, 'top', '0');
        setImportantStyle(p, 'vertical-align', 'top');
        setImportantStyle(p, 'transform', 'none');
      });
    }
  } else if (clone.getAttribute('data-dynamic-page-numbers') === 'true') {
    paginateDynamicLedgerCloneForPrint(clone, mountEl, spec);
  } else if (isA4OrA5SaleBillClone) {
    paginateMultiPageSaleBillCloneForPrint(clone, mountEl, spec, chosenSize);
  }
  } catch (err) {
    cleanup();
    throw err;
  }

  const desktopPrint = getDesktopBridge()?.print?.printCurrentView;
  if (desktopPrint) {
    // Electron desktop path: build a self-contained static HTML document from the already-paginated
    // clone, clean up the live SPA immediately, and print inside Electron's dedicated hidden window.
    // This eliminates ALL blank-page races caused by `#root { display: none }`, modal closing,
    // `display: none` screen mounts, or premature `afterprint`/`cleanup()` firing.
    try {
      const pageConfig = resolvePrintPageConfig(
        chosenSize,
        targetElementId || targetEl.id
      );
      const billKind = resolveDesktopPrintBillKind(targetEl);
      const standaloneHtml = buildStandalonePrintHtml(mountEl, {
        title: document.title || 'HariKripa ERP Print',
        printTargetId: targetElementId || targetEl.id,
        pageSize: chosenSize,
        widthMm: spec.widthMm,
        heightMm: spec.heightMm,
        pageSizeRule: pageConfig.pageSizeRule,
        marginCss: pageConfig.marginCss,
        printableWidthMm: pageConfig.printableWidthMm,
        alignTopCenter: true,
        billKind,
      });

      // Clean up temporary SPA mount & restore theme immediately so main ERP stays interactive.
      cleanup();

      await desktopPrint({
        silent: false,
        pageSize: chosenSize,
        widthMm: spec.widthMm,
        heightMm: spec.heightMm,
        title: document.title || 'HariKripa ERP Print',
        html: standaloneHtml,
      });
    } catch (err) {
      cleanup();
      throw err;
    }
    return;
  }

  // Web browser print path (unchanged): isolate clone in #erp-isolated-print-mount and invoke window.print().
  document.body.classList.add('has-print-mount');
  if (targetElementId || targetEl.id) {
    document.body.setAttribute('data-print-target', targetElementId || targetEl.id);
  }

  try {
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

const EXACT_LEDGER_PREVIEW_MARGINS: Record<
  'a5' | 'a5-short' | 'a4' | 'a4-short',
  { top: number; right: number; bottom: number; left: number; innerPad: string }
> = {
  a5: { top: 4, right: 5, bottom: 4, left: 5, innerPad: '0 1mm' },
  'a5-short': { top: 3.5, right: 5, bottom: 4, left: 5, innerPad: '0 1mm' },
  a4: { top: 7, right: 7, bottom: 9, left: 7, innerPad: '0 1.5mm' },
  'a4-short': { top: 7, right: 7, bottom: 7, left: 7, innerPad: '0 1.5mm' },
};

/**
 * Generates an exact WYSIWYG PDF for Customer Ledger Statement & Sale Proceeds Ledger
 * Print Preview (#customer-ledger-preview-print-area / #sale-proceeds-preview-print-area)
 * by reusing the exact same @page margins, exact same paginateDynamicLedgerCloneForPrint()
 * page slicing, exact same HTML header/table/Hindi footer DOM, and exact paper size (A5/A4).
 */
async function generateExactLedgerPreviewPdfDoc(
  element: HTMLElement,
  fallbackPaperSize: BillPaperSize
): Promise<{ doc: jsPDF; canvas: HTMLCanvasElement; pageCount: number }> {
  const attrFmt = element.getAttribute('data-ledger-format') as
    | 'a5'
    | 'a5-short'
    | 'a4'
    | 'a4-short'
    | null;
  const resolvedFormat: 'a5' | 'a5-short' | 'a4' | 'a4-short' =
    attrFmt && attrFmt in EXACT_LEDGER_PREVIEW_MARGINS
      ? attrFmt
      : fallbackPaperSize === 'a5' || fallbackPaperSize === 'compact'
      ? 'a5'
      : 'a4';
  const resolvedPaperSize: 'a5' | 'a4' =
    resolvedFormat === 'a5' || resolvedFormat === 'a5-short' ? 'a5' : 'a4';
  const spec = resolvePaperSizeSpec(resolvedPaperSize, element);
  const margin = EXACT_LEDGER_PREVIEW_MARGINS[resolvedFormat];
  const printableWidthMm = spec.widthMm - margin.left - margin.right;
  const printableHeightMm = spec.heightMm - margin.top - margin.bottom;
  const windowWidthPx = Math.ceil(printableWidthMm * 3.7795);

  await waitForPrintableAssetsReady(element, 2500);

  const MOUNT_ID = 'erp-ledger-pdf-exact-mount';
  const existingMount = document.getElementById(MOUNT_ID);
  if (existingMount?.parentNode) {
    existingMount.parentNode.removeChild(existingMount);
  }
  const mountEl = document.createElement('div');
  mountEl.id = MOUNT_ID;
  mountEl.className = 'light bg-white text-black';
  mountEl.setAttribute('data-theme', 'light');
  mountEl.style.cssText =
    `display: block !important; position: fixed !important; left: -99999px !important; top: 0 !important; width: ${printableWidthMm}mm !important; visibility: visible !important; opacity: 1 !important; pointer-events: none !important; z-index: -1 !important; background-color: #ffffff !important; color: #000000 !important; color-scheme: light !important; box-sizing: border-box !important; margin: 0 !important; padding: 0 !important;`;

  const clone = element.cloneNode(true) as HTMLElement;
  clone.setAttribute('data-paper-size', resolvedPaperSize);
  clone.setAttribute('data-ledger-format', resolvedFormat);
  clone.setAttribute('data-ledger-pdf-exact', 'true');
  clone.removeAttribute('data-pdf-export');
  clone.classList.remove('hidden', 'shadow-sm', 'border', 'border-slate-200');
  clone.style.display = 'block';
  clone.style.visibility = 'visible';
  clone.style.position = 'static';
  clone.style.boxSizing = 'border-box';
  clone.style.width = '100%';
  clone.style.maxWidth = '100%';
  clone.style.height = 'auto';
  clone.style.minHeight = '0';
  clone.style.maxHeight = 'none';
  clone.style.margin = '0';
  clone.style.padding = margin.innerPad;
  clone.style.overflow = 'visible';
  clone.style.backgroundColor = '#ffffff';
  clone.style.color = '#000000';
  clone.style.boxShadow = 'none';
  clone.style.border = 'none';

  // Strip non-printable UI elements & dark-mode classes
  clone
    .querySelectorAll('.no-print, [class*="no-print"], button:not(.keep-in-print)')
    .forEach((el) => el.remove());
  clone
    .querySelectorAll('.print\\:hidden, [class*="print:hidden"]')
    .forEach((el) => {
      (el as HTMLElement).style.display = 'none';
    });

  [clone, ...Array.from(clone.querySelectorAll('*'))].forEach((node) => {
    if (node instanceof HTMLElement) {
      const toRemove: string[] = [];
      for (let i = 0; i < node.classList.length; i++) {
        const cls = node.classList.item(i);
        if (cls && (cls === 'dark' || cls.startsWith('dark:'))) {
          toRemove.push(cls);
        }
      }
      toRemove.forEach((cls) => node.classList.remove(cls));
      node.style.fontFeatureSettings = '"tnum" 1, "zero" 0';
      if (node.classList.contains('font-devanagari') || node.classList.contains('sp-hindi-text')) {
        node.style.fontFamily = "'Noto Sans Devanagari', 'Plus Jakarta Sans', Arial, sans-serif";
        if (
          node.classList.contains('font-mono') ||
          node.classList.contains('font-mono-numbers') ||
          node.tagName === 'TD' ||
          node.tagName === 'TH'
        ) {
          node.style.fontVariantNumeric = 'tabular-nums';
        }
      } else if (
        node.classList.contains('font-mono') ||
        node.classList.contains('font-mono-numbers') ||
        node.tagName === 'TD' ||
        node.tagName === 'TH'
      ) {
        node.style.fontFamily = "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif";
        node.style.fontVariantNumeric = 'tabular-nums';
      }
    }
  });

  mountEl.appendChild(clone);
  document.body.appendChild(mountEl);

  try {
    // Reuse the EXACT same page splitter as browser print preview so pagination & footers match 1:1
    paginateDynamicLedgerCloneForPrint(clone, mountEl, spec);

    // Ensure mount is visibly painted offscreen so html2canvas captures crisp pixels
    mountEl.style.cssText =
      `display: block !important; position: fixed !important; left: -99999px !important; top: 0 !important; width: ${printableWidthMm}mm !important; visibility: visible !important; opacity: 1 !important; pointer-events: none !important; z-index: -1 !important; background-color: #ffffff !important; color: #000000 !important; color-scheme: light !important; box-sizing: border-box !important; margin: 0 !important; padding: 0 !important;`;

    // Allow layout flush for cloned DOM pages & webfonts
    await new Promise<void>((resolve) => {
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      } else {
        setTimeout(resolve, 32);
      }
    });

    const pageNodes = Array.from(clone.querySelectorAll(':scope > .sp-print-page')) as HTMLElement[];
    const targets: HTMLElement[] = pageNodes.length > 0 ? pageNodes : [clone];

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [spec.widthMm, spec.heightMm],
    });

    let firstCanvas: HTMLCanvasElement | null = null;
    for (let i = 0; i < targets.length; i++) {
      const pageEl = targets[i];
      if (i > 0) {
        doc.addPage([spec.widthMm, spec.heightMm]);
      }

      const pageCanvas = await html2canvas(pageEl, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false,
        windowWidth: windowWidthPx,
        onclone: (clonedDoc) => {
          clonedDoc.documentElement.classList.remove('dark');
          clonedDoc.body.classList.remove('dark');
          clonedDoc.documentElement.setAttribute('data-theme', 'light');
          clonedDoc.documentElement.style.colorScheme = 'light';
          clonedDoc.body.style.colorScheme = 'light';
        },
      });
      if (pageCanvas.width <= 0 || pageCanvas.height <= 0) {
        throw new Error(`Failed to render PDF page ${i + 1}: canvas dimensions are 0×0.`);
      }
      if (!firstCanvas) firstCanvas = pageCanvas;

      const innerSidePadMm = resolvedPaperSize === 'a5' ? 1 : 1.5;
      const targetDrawWidthMm = printableWidthMm - innerSidePadMm * 2;
      let renderWidthMm = targetDrawWidthMm;
      let renderHeightMm = (pageCanvas.height * renderWidthMm) / pageCanvas.width;
      if (renderHeightMm > printableHeightMm && renderHeightMm > 0) {
        const fitRatio = printableHeightMm / renderHeightMm;
        renderHeightMm = printableHeightMm;
        renderWidthMm = renderWidthMm * fitRatio;
      }
      const xOffsetMm = margin.left + (printableWidthMm - renderWidthMm) / 2;
      const imgData = pageCanvas.toDataURL('image/jpeg', 0.96);
      doc.addImage(imgData, 'JPEG', xOffsetMm, margin.top, renderWidthMm, renderHeightMm, undefined, 'FAST');
    }

    return {
      doc,
      canvas: firstCanvas || document.createElement('canvas'),
      pageCount: targets.length,
    };
  } finally {
    if (mountEl.parentNode) {
      mountEl.parentNode.removeChild(mountEl);
    }
  }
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

  // Exact WYSIWYG page-by-page PDF export for Customer Ledger Statement & Sale Proceeds Ledger Print Preview
  if (
    elementId === 'customer-ledger-preview-print-area' ||
    elementId === 'sale-proceeds-preview-print-area'
  ) {
    return generateExactLedgerPreviewPdfDoc(element, paperSize);
  }

  const spec = resolvePaperSizeSpec(paperSize, element);
  const targetPxWidth = Math.round(spec.widthMm * 3.7795);

  // CRITICAL: Ensure all web fonts (especially Noto Sans Devanagari & Plus Jakarta Sans)
  // and embedded/logo images are fully loaded and decoded before capturing canvas.
  await waitForPrintableAssetsReady(element, 2500);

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
    tableCssBounds: { left: number; right: number } | null;
  } = {
    theadCssBounds: null,
    tfootCssTop: null,
    tableCssBounds: null,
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
        const isCrateReceiptPdfClone = clonedElement.id === 'crate-receipt-print-area';
        const isCrateStatementPdfClone = clonedElement.id === 'crate-statement-print-area';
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
            pageEl.style.minHeight = spec.heightMm >= 145 ? '484px' : '0';
            pageEl.style.padding = '10px 10px 6px 10px';
            pageEl.style.boxSizing = 'border-box';
            pageEl.style.borderBottom = 'none';
            pageEl.style.marginBottom = '0';
          });
        } else if (isCrateStatementPdfClone) {
          if (paperSize === 'b7') {
            clonedElement.style.padding = '8px 8px 8px 8px';
          } else if (paperSize === 'b6') {
            clonedElement.style.padding = '10px 10px 10px 10px';
          } else if (paperSize === 'a5' || paperSize === 'compact') {
            clonedElement.style.padding = '3px 10px 8px 10px';
          } else {
            clonedElement.style.padding = '4px 12px 10px 12px';
          }
        } else if (isCrateReceiptPdfClone) {
          if (paperSize === 'b7') {
            clonedElement.style.padding = '8px 10px 6px 10px';
          } else if (paperSize === 'b6') {
            clonedElement.style.padding = '10px 10px 8px 10px';
          } else if (paperSize === 'a5' || paperSize === 'compact') {
            clonedElement.style.padding = '12px 12px 11px 12px';
          } else {
            clonedElement.style.padding = '14px 15px 13px 15px';
          }
        } else if (isCrateAdjPdfClone) {
          if (paperSize === 'b7') {
            clonedElement.style.padding = '8px 10px 6px 10px';
          } else if (paperSize === 'b6') {
            clonedElement.style.padding = '14px 14px 12px 14px';
          } else if (paperSize === 'a5') {
            clonedElement.style.padding = '12px 14px 12px 14px';
          } else if (paperSize === 'compact') {
            clonedElement.style.padding = '16px 16px 14px 16px';
          } else {
            clonedElement.style.padding = '14px 18px 14px 18px';
          }
        } else if (isReceiptPdfClone) {
          if (paperSize === 'b7') {
            clonedElement.style.padding = '8px 10px 6px 10px';
          } else if (paperSize === 'b6') {
            clonedElement.style.padding = '10px 10px 8px 10px';
          } else if (paperSize === 'a5' || paperSize === 'compact') {
            clonedElement.style.padding = '12px 12px 11px 12px';
          } else {
            clonedElement.style.padding = '14px 15px 13px 15px';
          }
        } else if (
          clonedElement.id === 'customer-ledger-preview-print-area' ||
          clonedElement.id === 'sale-proceeds-preview-print-area'
        ) {
          const previewFmt = clonedElement.getAttribute('data-ledger-format');
          if (previewFmt === 'a5' || previewFmt === 'a5-short') {
            clonedElement.style.padding = '5px 12px 6px 12px';
          } else {
            clonedElement.style.padding = '6px 16px 8px 16px';
          }
        } else if (
          clonedElement.getAttribute('data-bill-kind') === 'sale-bill' ||
          clonedElement.classList.contains('sale-proceed-print-canvas')
        ) {
          if (paperSize === 'a5') {
            clonedElement.style.padding = '8px 12px 6px 12px';
          } else if (paperSize === 'b6') {
            clonedElement.style.padding = '8px 8px 6px 8px';
          } else if (paperSize === 'a4') {
            clonedElement.style.padding = '10px 12px 8px 12px';
          } else if (paperSize === 'compact') {
            clonedElement.style.padding = '8px 10px 6px 10px';
          } else {
            clonedElement.style.padding = '8px 8px 6px 8px';
          }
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
        const printBlocks = clonedElement.querySelectorAll('.print\\:block, [class*="print:block"], [class*="print:flex"], [class*="print:inline"], [class*="print:inline-block"], [class*="print:table-row"]');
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

        const isAllowedStatementFooter =
          elementId.startsWith('customer-ledger-') ||
          elementId.startsWith('sale-proceeds-') ||
          elementId === 'ledger-print-area' ||
          elementId === 'crate-statement-print-area';

        // Hide DOM page footer during canvas capture when dynamic PDF page numbers are stamped per page
        if (hasDynamicPageNumbers && isAllowedStatementFooter) {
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
          if (el.classList.contains('font-devanagari') || el.classList.contains('sp-hindi-text')) {
            el.style.fontFamily = "'Noto Sans Devanagari', 'Plus Jakarta Sans', Arial, sans-serif";
            if (
              el.classList.contains('font-mono') ||
              el.classList.contains('font-mono-numbers') ||
              el.tagName === 'TD' ||
              el.tagName === 'TH'
            ) {
              el.style.fontVariantNumeric = 'tabular-nums';
            }
          } else if (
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

        const primaryTable = (clonedElement.querySelector('table.bill-items-table') ||
          clonedElement.querySelector('table')) as HTMLElement | null;
        if (primaryTable) {
          const tblR = primaryTable.getBoundingClientRect();
          if (tblR.width > 0) {
            tableMeasure.tableCssBounds = {
              left: Math.max(0, tblR.left - rootRect.left),
              right: Math.min(rootRect.width, tblR.right - rootRect.left),
            };
          }
        }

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

    if (canvas.width <= 0 || canvas.height <= 0) {
      throw new Error(`Failed to render PDF for #${elementId}: canvas dimensions are 0×0.`);
    }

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
          // Inset Receipt PDF slightly from page edges so all 4 sides remain crisp and unclipped (matches Credit Sale Small Bill on B7)
          const sideMarginMm = paperSize === 'b7' ? 2.5 : paperSize === 'b6' ? 2.5 : paperSize === 'a5' || paperSize === 'compact' ? 3.5 : 4.5;
          const topMarginMm = paperSize === 'b7' ? 2 : paperSize === 'b6' || paperSize === 'a5' || paperSize === 'compact' ? 1.5 : 2;
          const bottomMarginMm = paperSize === 'b7' ? 2 : 2.5;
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
          const isSaleBillPdf = element.getAttribute('data-bill-kind') === 'sale-bill';
          if (isSaleBillPdf && totalContentHeightMm > effectiveSinglePageHeightMm) {
            const fitRatio = effectiveSinglePageHeightMm / totalContentHeightMm;
            const renderWidthMm = pageWidthMm * fitRatio;
            const renderHeightMm = effectiveSinglePageHeightMm;
            const xOffsetMm = (pageWidthMm - renderWidthMm) / 2;
            const imgData = canvas.toDataURL('image/jpeg', 0.95);
            doc.addImage(imgData, 'JPEG', xOffsetMm, 0, renderWidthMm, renderHeightMm, undefined, 'FAST');
          } else {
            const fitHeightMm = Math.min(totalContentHeightMm, effectiveSinglePageHeightMm);
            const imgData = canvas.toDataURL('image/jpeg', 0.95);
            doc.addImage(imgData, 'JPEG', 0, 0, pageWidthMm, fitHeightMm, undefined, 'FAST');
          }
        }
      } else {
      // Case 2: Multi-page document — slice canvas at clean row/footer boundaries, repeat table headers on continuation pages, and reserve safe top/bottom margins
      const isA4OrA5SaleBillPdf =
        (paperSize === 'a4' || paperSize === 'a5') &&
        element.id === 'mandi-print-area' &&
        (element.getAttribute('data-bill-kind') === 'sale-bill' ||
          element.classList.contains('sale-proceed-print-canvas'));

      const canvasScaleY =
        clonedScrollHeight > 0 ? canvas.height / clonedScrollHeight : 2;
      const canvasScaleX =
        targetPxWidth > 0 ? canvas.width / targetPxWidth : 2;
      const canvasBounds = unbreakableCssBounds.map((b) => ({
        top: b.top * canvasScaleY,
        bottom: b.bottom * canvasScaleY,
      }));
      const theadCanvasBounds = tableMeasure.theadCssBounds
        ? {
            top: Math.max(0, Math.floor(tableMeasure.theadCssBounds.top * canvasScaleY) - (isA4OrA5SaleBillPdf ? Math.ceil(canvasScaleY) : 0)),
            bottom: Math.min(canvas.height, Math.ceil(tableMeasure.theadCssBounds.bottom * canvasScaleY)),
          }
        : null;
      const tfootCanvasTop =
        tableMeasure.tfootCssTop !== null
          ? Math.floor(tableMeasure.tfootCssTop * canvasScaleY)
          : null;
      const tableLeftCanvasPx = tableMeasure.tableCssBounds
        ? Math.max(0, Math.floor(tableMeasure.tableCssBounds.left * canvasScaleX))
        : 0;
      const tableRightCanvasPx = tableMeasure.tableCssBounds
        ? Math.min(canvas.width, Math.ceil(tableMeasure.tableCssBounds.right * canvasScaleX))
        : canvas.width;
      const borderLineThicknessPx = Math.max(2, Math.round(canvasScaleY));

      const page1BottomMarginMm = hasDynamicPageNumbers
        ? 11
        : isA4OrA5SaleBillPdf
        ? paperSize === 'a4'
          ? 4
          : 4.5
        : 6;
      const continuationTopMarginMm = isA4OrA5SaleBillPdf
        ? paperSize === 'a4'
          ? 5
          : 5.5
        : 6;
      const continuationBottomMarginMm = hasDynamicPageNumbers
        ? 11
        : isA4OrA5SaleBillPdf
        ? paperSize === 'a4'
          ? 4
          : 4.5
        : 7;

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
          if (isA4OrA5SaleBillPdf && tableRightCanvasPx > tableLeftCanvasPx) {
            hCtx.fillStyle = '#000000';
            hCtx.fillRect(
              tableLeftCanvasPx,
              0,
              tableRightCanvasPx - tableLeftCanvasPx,
              borderLineThicknessPx
            );
          }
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
          (tfootCanvasTop === null || startY < tfootCanvasTop - 10);

        const headerGapMm = isA4OrA5SaleBillPdf ? 0 : 0.8;
        const headerReserveMm = shouldRepeatThead ? repeatedTheadHeightMm + headerGapMm : 0;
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
        const needsClosingLine =
          isA4OrA5SaleBillPdf &&
          endY < canvas.height &&
          (tfootCanvasTop === null || endY <= tfootCanvasTop + 4) &&
          tableRightCanvasPx > tableLeftCanvasPx;
        const closingLinePadPx = needsClosingLine ? 1 : 0;

        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = slicePxHeight + closingLinePadPx;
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
          if (needsClosingLine) {
            ctx.fillStyle = '#000000';
            ctx.fillRect(
              tableLeftCanvasPx,
              Math.max(0, pageCanvas.height - borderLineThicknessPx),
              tableRightCanvasPx - tableLeftCanvasPx,
              borderLineThicknessPx
            );
          }
        }

        const sliceImgData = pageCanvas.toDataURL('image/jpeg', 0.95);
        const sliceHeightMm = (pageCanvas.height * pageWidthMm) / canvas.width;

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
          drawY += repeatedTheadHeightMm + headerGapMm;
        }

        doc.addImage(sliceImgData, 'JPEG', 0, drawY, pageWidthMm, sliceHeightMm, undefined, 'FAST');
        actualPages++;
        startY = endY;
      }
      pageCount = actualPages;
    }
    }

    const isAllowedStatementFooter =
      elementId.startsWith('customer-ledger-') ||
      elementId.startsWith('sale-proceeds-') ||
      elementId === 'ledger-print-area' ||
      elementId === 'crate-statement-print-area';

    if (hasDynamicPageNumbers && isAllowedStatementFooter) {
      const footerEl = element.querySelector('[data-sp-page-footer="true"]');
      const companyTopEl = footerEl?.querySelector('[data-sp-footer-company="true"]');
      const devBottomEl = footerEl?.querySelector('[data-sp-footer-dev="true"]');
      const isCustomLedgerDottedFooter =
        elementId.startsWith('customer-ledger-') ||
        elementId.startsWith('sale-proceeds-') ||
        elementId === 'ledger-print-area';
      if (companyTopEl || devBottomEl) {
        stampPdfDynamicPageNumbers(
          doc,
          pageCount,
          pageWidthMm,
          pageHeightMm,
          devBottomEl?.textContent?.trim() || '',
          isCustomLedgerDottedFooter,
          companyTopEl?.textContent?.trim() || ''
        );
      } else {
        const footerLeftEl = footerEl?.firstElementChild;
        const childSpanLines = footerLeftEl
          ? Array.from(footerLeftEl.querySelectorAll(':scope > span'))
              .map((s) => s.textContent?.trim() || '')
              .filter(Boolean)
          : [];
        const footerLeftLines =
          childSpanLines.length > 0
            ? childSpanLines
            : footerLeftEl?.textContent?.trim() || '';
        stampPdfDynamicPageNumbers(
          doc,
          pageCount,
          pageWidthMm,
          pageHeightMm,
          footerLeftLines,
          isCustomLedgerDottedFooter
        );
      }
    }

    return { doc, canvas, pageCount };
  } finally {
    if (isCurrentlyHidden) {
      element.setAttribute('style', prevStyleAttr);
      element.setAttribute('class', prevClassAttr);
    }
  }
}

function estimatePdfPageCount(bytes: Uint8Array): number {
  try {
    const latin1 = new TextDecoder('latin1').decode(bytes);
    const matches = latin1.match(/\/Type\s*\/Page\b(?!\s*s)/g);
    return matches && matches.length > 0 ? matches.length : 1;
  } catch {
    return 1;
  }
}

/**
 * Generates exact vector PDF bytes via Electron's Chromium printToPDF engine using the
 * IDENTICAL cloned markup, pagination, @page rules, and bundled fonts as triggerPrint().
 * Returns null when not running in Electron desktop mode so web html2canvas PDF export stays untouched.
 */
async function exportDesktopVectorPdfBytes(
  elementId: string,
  filename: string,
  paperSize: BillPaperSize = 'a5'
): Promise<{ bytes: Uint8Array; pageCount: number } | null> {
  const desktopExportPdf = getDesktopBridge()?.print?.exportCurrentPdf;
  if (!desktopExportPdf || typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }

  const { chosenSize, targetEl } = resolveEffectivePrintTargetAndSize(paperSize, elementId);
  if (!targetEl) {
    throw new Error(`Printable element #${elementId} not found in the DOM`);
  }
  const spec = resolvePaperSizeSpec(chosenSize, targetEl);

  const wasDark =
    document.documentElement.classList.contains('dark') ||
    document.body.classList.contains('dark') ||
    document.documentElement.getAttribute('data-theme') === 'dark';
  const prevHtmlClass = document.documentElement.className;
  const prevBodyClass = document.body.className;
  const prevDataTheme = document.documentElement.getAttribute('data-theme');
  const prevHtmlColorScheme = document.documentElement.style.colorScheme;
  const prevBodyColorScheme = document.body.style.colorScheme;

  if (wasDark) {
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.style.colorScheme = 'light';
    document.body.style.colorScheme = 'light';
  }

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

  try {
    const clone = targetEl.cloneNode(true) as HTMLElement;
    clone.setAttribute('data-paper-size', chosenSize);

    const isCompat105 = clone.getAttribute('data-compat-105') === 'true';
    const compatB7Pages = isCompat105
      ? (Array.from(clone.querySelectorAll('.b7-bill-page')) as HTMLElement[])
      : [];
    const hasPrepaginatedB7Pages = compatB7Pages.length > 0;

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
    const isCrateReceiptClone = clone.id === 'crate-receipt-print-area';
    const isCrateStatementClone = clone.id === 'crate-statement-print-area';
    const isCrateAdjClone = clone.id === 'crate-adjustment-print-area';
    const isCustomerLedgerA5Clone = clone.id === 'customer-ledger-a5-print-area';
    const isLedgerPreviewClone =
      clone.id === 'customer-ledger-preview-print-area' ||
      clone.id === 'sale-proceeds-preview-print-area';
    const isA4OrA5SaleBillClone =
      (chosenSize === 'a4' || chosenSize === 'a5') &&
      clone.id === 'mandi-print-area' &&
      (clone.getAttribute('data-bill-kind') === 'sale-bill' ||
        clone.classList.contains('sale-proceed-print-canvas'));
    const isA5SaleBillClone = chosenSize === 'a5' && isA4OrA5SaleBillClone;
    const isA4SaleBillClone = chosenSize === 'a4' && isA4OrA5SaleBillClone;
    const isReceiptOrCratePrint = isReceiptClone || isCrateReceiptClone || isCrateAdjClone;
    const isSmallBillReceiptOrCrate = isReceiptOrCratePrint && chosenSize === 'b7';
    const receiptOrCrateTopPad =
      chosenSize === 'b7'
        ? '1.5mm'
        : chosenSize === 'b6'
        ? '2.5mm'
        : chosenSize === 'a5' || chosenSize === 'compact'
        ? '3mm'
        : '3.5mm';
    const safePad = isLedgerPreviewClone || isCrateStatementClone
      ? chosenSize === 'a5'
        ? '0 1mm'
        : '0 1.5mm'
      : hasPrepaginatedB7Pages || isCustomerLedgerA5Clone
      ? '0'
      : isSmallBillReceiptOrCrate
      ? '1.5mm 2.5mm 1.5mm 2.5mm'
      : isCrateAdjClone
      ? chosenSize === 'b6'
        ? '2.5mm 3mm 2.5mm 3mm'
        : chosenSize === 'a5'
        ? '3mm 3mm 2.5mm 3mm'
        : chosenSize === 'compact'
        ? '3mm 3.5mm 2.5mm 3.5mm'
        : '3.5mm 4mm 3mm 4mm'
      : isReceiptClone || isCrateReceiptClone
      ? chosenSize === 'b6'
        ? '2.5mm 2.5mm 2mm 2.5mm'
        : chosenSize === 'a5' || chosenSize === 'compact'
        ? '3mm 3.5mm 3mm 3.5mm'
        : '3.5mm 4.5mm 3.5mm 4.5mm'
      : isA5SaleBillClone
      ? '2mm 3mm 2mm 3mm'
      : isA4SaleBillClone
      ? '2.5mm 3mm 2mm 3mm'
      : chosenSize === 'b7'
      ? '0'
      : chosenSize === 'b6'
      ? '0.5mm 1.5mm 1mm 1.5mm'
      : chosenSize === 'compact'
      ? '1mm 2.5mm 1.5mm 2.5mm'
      : '1mm 2.5mm 2mm 2.5mm';
    clone.style.padding = safePad;
    clone.style.paddingTop = isReceiptOrCratePrint
      ? receiptOrCrateTopPad
      : isA5SaleBillClone
      ? '2mm'
      : isA4SaleBillClone
      ? '2.5mm'
      : clone.id === 'report-print-area'
      ? '1.5mm'
      : '0mm';
    clone.style.marginTop = '0';

    if (hasPrepaginatedB7Pages) {
      prepareB7PagesForPrint(compatB7Pages, spec, false);
    }
    clone.style.overflow = 'visible';
    clone.style.backgroundColor = '#ffffff';
    clone.style.color = '#000000';
    clone.style.boxShadow = 'none';
    clone.style.border = 'none';
    clone.style.pageBreakAfter = 'auto';
    (clone.style as any).breakAfter = 'auto';

    clone.querySelectorAll('.no-print, [class*="no-print"], button:not(.keep-in-print)').forEach((el) => el.remove());
    clone.querySelectorAll('.print\\:hidden, [class*="print:hidden"]').forEach((el) => {
      (el as HTMLElement).style.display = 'none';
    });
    clone
      .querySelectorAll(
        '.print\\:block, [class*="print:block"], [class*="print:flex"], [class*="print:inline"], [class*="print:inline-block"], [class*="print:table-row"]'
      )
      .forEach((el) => {
        const htmlEl = el as HTMLElement;
        if (htmlEl.classList.contains('print:hidden') || htmlEl.className.includes('print:hidden')) return;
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

    [clone, ...Array.from(clone.querySelectorAll('*'))].forEach((node) => {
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

    clone.querySelectorAll('*').forEach((node) => {
      const el = node as HTMLElement;
      el.style.fontFeatureSettings = '"tnum" 1, "zero" 0';
      if (el.classList.contains('font-devanagari') || el.classList.contains('sp-hindi-text')) {
        el.style.fontFamily = "'Noto Sans Devanagari', 'Plus Jakarta Sans', Arial, sans-serif";
        if (
          el.classList.contains('font-mono') ||
          el.classList.contains('font-mono-numbers') ||
          el.tagName === 'TD' ||
          el.tagName === 'TH'
        ) {
          el.style.fontVariantNumeric = 'tabular-nums';
        }
      } else if (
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

    await waitForPrintableAssetsReady(clone, 2500);

    if (hasPrepaginatedB7Pages) {
      const mountedB7Pages = Array.from(clone.querySelectorAll('.b7-bill-page')) as HTMLElement[];
      if (mountedB7Pages.length > 0) {
        prepareB7PagesForPrint(mountedB7Pages, spec, true, mountEl);
      }
    } else if (clone.getAttribute('data-dynamic-page-numbers') === 'true') {
      paginateDynamicLedgerCloneForPrint(clone, mountEl, spec);
    } else if (isA4OrA5SaleBillClone) {
      paginateMultiPageSaleBillCloneForPrint(clone, mountEl, spec, chosenSize);
    }

    const pageConfig = resolvePrintPageConfig(
      chosenSize,
      elementId || targetEl.id
    );
    const standaloneHtml = buildStandalonePrintHtml(mountEl, {
      title: filename.replace(/\.pdf$/i, '') || document.title || 'HariKripa ERP PDF',
      printTargetId: elementId || targetEl.id,
      pageSize: chosenSize,
      widthMm: spec.widthMm,
      heightMm: spec.heightMm,
      pageSizeRule: pageConfig.pageSizeRule,
      marginCss: pageConfig.marginCss,
      printableWidthMm: pageConfig.printableWidthMm,
    });

    const bytes = await desktopExportPdf({
      filename,
      pageSize: chosenSize,
      widthMm: spec.widthMm,
      heightMm: spec.heightMm,
      title: filename.replace(/\.pdf$/i, '') || document.title || 'HariKripa ERP PDF',
      html: standaloneHtml,
      saveWithDialog: false,
    });

    if (!bytes || bytes.byteLength === 0) {
      throw new Error('Desktop PDF export returned empty data.');
    }

    return { bytes, pageCount: estimatePdfPageCount(bytes) };
  } finally {
    if (mountEl) {
      mountEl.innerHTML = '';
    }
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
  }
}

/**
 * Generate and download formatted PDF file using reliable Blob URL triggering.
 * In Electron desktop mode, uses Chromium's native vector printToPDF engine so downloaded
 * PDFs match Print Preview and physical printing 1:1. Web browser mode uses html2canvas unchanged.
 */
export async function downloadPdfFromElement(
  elementId: string,
  filename: string,
  paperSize: BillPaperSize = 'a5'
): Promise<{ success: boolean; pageCount: number }> {
  const cleanFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;

  const desktopPdf = await exportDesktopVectorPdfBytes(elementId, cleanFilename, paperSize);
  let finalBlob: Blob;
  let finalPageCount: number;
  if (desktopPdf) {
    finalBlob = new Blob([desktopPdf.bytes.slice().buffer as ArrayBuffer], {
      type: 'application/pdf',
    });
    finalPageCount = desktopPdf.pageCount;
  } else {
    const webPdf = await generatePdfDoc(elementId, paperSize);
    finalBlob = webPdf.doc.output('blob');
    finalPageCount = webPdf.pageCount;
  }

  // Directly construct Blob and download via anchor for reliable iframe/browser compatibility
  const url = URL.createObjectURL(finalBlob);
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

  return { success: true, pageCount: finalPageCount };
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
  const desktopPdf = await exportDesktopVectorPdfBytes(elementId, cleanFilename, paperSize);
  if (desktopPdf) {
    return new File(
      [new Blob([desktopPdf.bytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' })],
      cleanFilename,
      { type: 'application/pdf' }
    );
  }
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

  // In Electron desktop mode, open approved WhatsApp URL externally through main process allowlist.
  const openExternalWhatsApp = getDesktopBridge()?.app?.openExternalWhatsApp;
  if (openExternalWhatsApp) {
    await openExternalWhatsApp(waUrl);
    return;
  }

  // Web mode: use anchor to open WhatsApp without window.alert/window.open restrictions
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
