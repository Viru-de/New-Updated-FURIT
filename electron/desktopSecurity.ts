import path from 'node:path';
import fs from 'node:fs';
import { SQLITE_COLLECTION_TABLES, type SqliteCollectionTable } from '../src/platform/sqliteSchema.ts';

/**
 * Pure security & asset-resolution helpers for Electron desktop runtime (Stage 4).
 * Zero Electron runtime imports so every policy is directly unit-testable in Node.
 */

export const APP_PROTOCOL_SCHEME = 'app';
export const APP_PROTOCOL_HOST = 'harikripa';
export const APP_PROTOCOL_ORIGIN = `${APP_PROTOCOL_SCHEME}://${APP_PROTOCOL_HOST}`;

export const APPROVED_WHATSAPP_HOSTS = new Set<string>([
  'wa.me',
  'api.whatsapp.com',
  'web.whatsapp.com',
]);

/**
 * Internal auth/security keys stored in kv_store that MUST NEVER be readable
 * or writable directly by the renderer process through db.getKv / db.setKv.
 */
export const PROTECTED_KV_KEYS = new Set<string>([
  'auth_rate_limits',
  'pending_support_challenge',
]);

const COLLECTION_TABLE_SET = new Set<string>(SQLITE_COLLECTION_TABLES);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

export const DESKTOP_CONTENT_SECURITY_POLICY = [
  `default-src 'self' ${APP_PROTOCOL_ORIGIN}`,
  `script-src 'self' ${APP_PROTOCOL_ORIGIN}`,
  `style-src 'self' ${APP_PROTOCOL_ORIGIN} 'unsafe-inline'`,
  `font-src 'self' ${APP_PROTOCOL_ORIGIN} data:`,
  `img-src 'self' ${APP_PROTOCOL_ORIGIN} data: blob:`,
  `connect-src 'self' ${APP_PROTOCOL_ORIGIN}`,
  `object-src 'none'`,
  `base-uri 'self' ${APP_PROTOCOL_ORIGIN}`,
  `frame-ancestors 'none'`,
].join('; ');

export function assertApprovedCollectionTable(table: unknown): SqliteCollectionTable {
  if (typeof table !== 'string' || !COLLECTION_TABLE_SET.has(table)) {
    throw new Error('Unauthorized or unsupported collection table.');
  }
  return table as SqliteCollectionTable;
}

export function isProtectedKvKey(key: string): boolean {
  const normalized = String(key || '').trim().toLowerCase();
  return PROTECTED_KV_KEYS.has(normalized) || normalized.startsWith('auth_');
}

export function isAllowedInternalNavigationUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === `${APP_PROTOCOL_SCHEME}:` && parsed.hostname === APP_PROTOCOL_HOST;
  } catch {
    return false;
  }
}

/**
 * Validates that an external link targets an explicitly approved WhatsApp HTTPS domain.
 * Rejects non-HTTPS schemes, credentials in URL, non-standard ports, and lookalike domains.
 */
export function validateApprovedWhatsAppUrl(rawUrl: unknown): {
  ok: boolean;
  url?: string;
  error?: string;
} {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return { ok: false, error: 'External URL must be a non-empty string.' };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 4096 || trimmed.includes('\0')) {
    return { ok: false, error: 'External URL is invalid.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'External URL is malformed.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only HTTPS WhatsApp links are permitted.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs containing embedded credentials are not permitted.' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: 'Non-standard ports are not permitted.' };
  }
  if (!APPROVED_WHATSAPP_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: 'Only approved WhatsApp domains may be opened externally.' };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * Resolves an app://harikripa/... request safely inside the bundled `dist/` folder.
 * Protects against path traversal, null bytes, encoded traversal, and directory escape.
 */
export function resolveAppProtocolAsset(
  requestUrl: string,
  distRootDir: string
): { ok: true; filePath: string; contentType: string } | { ok: false; status: number; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return { ok: false, status: 400, error: 'Malformed app protocol URL.' };
  }

  if (parsed.protocol !== `${APP_PROTOCOL_SCHEME}:` || parsed.hostname !== APP_PROTOCOL_HOST) {
    return { ok: false, status: 403, error: 'Forbidden protocol origin.' };
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(parsed.pathname || '/');
  } catch {
    return { ok: false, status: 400, error: 'Malformed URL encoding.' };
  }

  if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
    return { ok: false, status: 400, error: 'Invalid path characters.' };
  }

  const normalizedRoot = path.resolve(distRootDir);
  const relativeRequest = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  let candidatePath = path.resolve(normalizedRoot, relativeRequest);

  // Strict containment check prevents any traversal outside distRootDir.
  if (
    candidatePath !== normalizedRoot &&
    !candidatePath.startsWith(normalizedRoot + path.sep)
  ) {
    return { ok: false, status: 403, error: 'Path traversal blocked.' };
  }

  // SPA fallback only for extension-less routes (e.g. /customers or /ledgers).
  const exists = fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile();
  if (!exists) {
    if (!path.extname(relativeRequest)) {
      candidatePath = path.resolve(normalizedRoot, 'index.html');
      if (!fs.existsSync(candidatePath)) {
        return { ok: false, status: 404, error: 'Application entry file not found.' };
      }
    } else {
      return { ok: false, status: 404, error: 'Asset not found.' };
    }
  }

  const ext = path.extname(candidatePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  return { ok: true, filePath: candidatePath, contentType };
}

export const DESKTOP_PRINT_CONTENT_SECURITY_POLICY = [
  `default-src 'self' ${APP_PROTOCOL_ORIGIN}`,
  `script-src 'none'`,
  `style-src 'self' ${APP_PROTOCOL_ORIGIN} 'unsafe-inline'`,
  `font-src 'self' ${APP_PROTOCOL_ORIGIN} data:`,
  `img-src 'self' ${APP_PROTOCOL_ORIGIN} data: blob:`,
  `connect-src 'none'`,
  `object-src 'none'`,
  `base-uri 'self' ${APP_PROTOCOL_ORIGIN}`,
  `frame-ancestors 'none'`,
].join('; ');

export const PRINT_JOB_PATH_PREFIX = '/__print_job__/';
const MAX_PRINT_HTML_BYTES = 25 * 1024 * 1024; // 25 MB safety limit

export interface ElectronPrintSizeOption {
  /** Standard Electron paper name or exact width/height in microns. */
  pageSize: 'A4' | 'A5' | { width: number; height: number };
  label: string;
  widthMm: number;
  heightMm: number;
  /** Margins object for webContents.print() (uses Electron PrintMargins schema). */
  margins: { marginType: 'default' | 'none' | 'printableArea' };
  /** Margins object in inches for webContents.printToPDF() (Electron 22+ schema). */
  pdfMargins: { top: number; bottom: number; left: number; right: number };
}

/**
 * Maps HariKripa ERP bill/ledger layout names to native Electron print/PDF page dimensions.
 * Supports explicit mm overrides (e.g., B7 compat 105 x 148.5 mm for Cash/Credit Sale bills)
 * while preserving standard PAPER_SIZE_SPECS defaults untouched.
 */
export function resolvePrintPageSize(
  rawSize?: string,
  overrideMm?: { widthMm?: unknown; heightMm?: unknown }
): ElectronPrintSizeOption {
  const customWidth =
    overrideMm && typeof overrideMm.widthMm === 'number' && Number.isFinite(overrideMm.widthMm)
      ? overrideMm.widthMm
      : undefined;
  const customHeight =
    overrideMm && typeof overrideMm.heightMm === 'number' && Number.isFinite(overrideMm.heightMm)
      ? overrideMm.heightMm
      : undefined;

  const hasValidOverride =
    customWidth !== undefined &&
    customHeight !== undefined &&
    customWidth >= 40 &&
    customWidth <= 600 &&
    customHeight >= 40 &&
    customHeight <= 600;

  const key = String(rawSize || 'A4').trim().toUpperCase();
  const zeroPdfMargins = { top: 0, bottom: 0, left: 0, right: 0 };

  if (key === 'B7') {
    const widthMm = hasValidOverride ? customWidth : 88;
    const heightMm = hasValidOverride ? customHeight : 125;
    return {
      pageSize: {
        width: Math.round(widthMm * 1000),
        height: Math.round(heightMm * 1000),
      },
      label: widthMm === 105 ? 'B7 (105x148.5mm)' : 'B7',
      widthMm,
      heightMm,
      margins: { marginType: 'none' },
      pdfMargins: zeroPdfMargins,
    };
  }

  if (key === 'A5') {
    return {
      pageSize: 'A5',
      label: 'A5',
      widthMm: 148,
      heightMm: 210,
      margins: { marginType: 'none' },
      pdfMargins: zeroPdfMargins,
    };
  }

  if (key === 'B6') {
    return {
      pageSize: { width: 125000, height: 176000 },
      label: 'B6',
      widthMm: 125,
      heightMm: 176,
      margins: { marginType: 'none' },
      pdfMargins: zeroPdfMargins,
    };
  }

  if (key === 'COMPACT' || key === 'THERMAL') {
    return {
      pageSize: { width: 140000, height: 210000 },
      label: 'Compact',
      widthMm: 140,
      heightMm: 210,
      margins: { marginType: 'none' },
      pdfMargins: zeroPdfMargins,
    };
  }

  return {
    pageSize: 'A4',
    label: 'A4',
    widthMm: 210,
    heightMm: 297,
    margins: { marginType: 'none' },
    pdfMargins: zeroPdfMargins,
  };
}

export const A4_CARRIER_SAFE_MARGIN_MM = 5;
export const HP_LASER_MIN_WIDTH_MM = 76;
export const HP_LASER_MIN_HEIGHT_MM = 127;
export const HP_LASER_MAX_WIDTH_MM = 216;
export const HP_LASER_MAX_HEIGHT_MM = 356;

/**
 * Returns true only for standard metric paper sizes natively supported by
 * office laser drivers such as HP Laser 108 (A4 / A5).
 */
export function isDriverSafeStandardPaperSize(sizeSpec: ElectronPrintSizeOption): boolean {
  return typeof sizeSpec.pageSize === 'string';
}

export const A6_SMALL_BILL_WIDTH_MM = 105;
export const A6_SMALL_BILL_HEIGHT_MM = 148.5;
export const A6_SMALL_BILL_TOP_MARGIN_MM = 5;
export const A6_SMALL_BILL_SIDE_MARGIN_MM = 5.5;
export const A6_SMALL_BILL_BOTTOM_MARGIN_MM = 4;
export const A6_SMALL_BILL_CONTENT_WIDTH_MM = 94;

/**
 * Matches the existing A6-named Small Bill format (105 × 148.5 mm, 2-column footer).
 * Excludes the 88 × 125 mm format (which is shorter than HP Laser 108's 127 mm minimum)
 * and excludes all other print formats.
 */
export function isA6SmallBill105Spec(sizeSpec: ElectronPrintSizeOption): boolean {
  return (
    sizeSpec.label.trim().toUpperCase().startsWith('B7') &&
    sizeSpec.widthMm === A6_SMALL_BILL_WIDTH_MM &&
    sizeSpec.heightMm >= 145 &&
    sizeSpec.heightMm <= 150
  );
}

/**
 * Returns true when a paper format must use the A4 top-center carrier on standard
 * A4 office laser printers (e.g. HP Laser 108, hardware media limits 76×127 mm to 216×356 mm).
 *
 * - A6-named Small Bill (105 × 148.5 mm) -> false
 *   Because 148.5 mm exceeds HP Laser 108's 127 mm minimum length, printing natively at
 *   105 × 148.5 mm with `zoom: 1; transform: none;` preserves 100% original web-app font
 *   sizes, 100 mm centered width, unclipped HFC/JD heading clearance (5 mm top margin),
 *   and eliminates the ~0.48× A4-to-A6 shrink that left the lower half blank.
 * - 88 × 125 mm Small Bill -> true (physically shorter than 127 mm minimum length).
 * - Other formats (125×176 mm, Compact 140×210 mm, A5, A4) -> false.
 */
export function requiresA4CarrierForLaserPrinter(sizeSpec: ElectronPrintSizeOption): boolean {
  if (isDriverSafeStandardPaperSize(sizeSpec)) return false;
  if (isA6SmallBill105Spec(sizeSpec)) return false;
  if (sizeSpec.label.trim().toUpperCase().startsWith('B7')) {
    return true;
  }
  return (
    sizeSpec.widthMm < HP_LASER_MIN_WIDTH_MM ||
    sizeSpec.heightMm < HP_LASER_MIN_HEIGHT_MM ||
    sizeSpec.widthMm > HP_LASER_MAX_WIDTH_MM ||
    sizeSpec.heightMm > HP_LASER_MAX_HEIGHT_MM
  );
}

/**
 * Detects thermal/receipt/POS/label printers that natively accept narrow custom media
 * so they are never forced onto an A4 carrier sheet.
 */
export function isThermalOrLabelPrinter(printerName?: string | null): boolean {
  if (typeof printerName !== 'string' || printerName.trim().length === 0) return false;
  return /(thermal|receipt|pos[-\s]*\d|label|ticket|zebra|tsc\b|xprinter|bixolon|star\s+tsp|epson\s+tm|rollo|godex|argox|rongta)/i.test(
    printerName.trim()
  );
}

/**
 * Detects standard A4/A5 office laser printers (e.g. HP Laser 108a/108w, HP LaserJet)
 * that cannot physically accept sub-A5 custom media like 88×125 mm.
 * Explicitly excludes thermal/receipt/POS/label printers.
 */
export function isKnownA4LaserPrinter(printerName?: string | null): boolean {
  if (typeof printerName !== 'string' || printerName.trim().length === 0) return false;
  const trimmed = printerName.trim();
  if (isThermalOrLabelPrinter(trimmed)) {
    return false;
  }
  return /(hp\s*laser\s*10[78]|hp\s*10[78][aw]?\b|laser\s*10[78]|laserjet|laser\s*pro|hp\s*neverstop|canon\s*lbp|brother\s*hl-|pantum|samsung\s*m\d|kyocera|ricoh\s*sp)/i.test(
    trimmed
  );
}

/**
 * Identifies Windows/Chromium native print errors caused by unsupported paper size,
 * marginType rejection, PrintTicket translation failure, or driver DEVMODE errors
 * (including 0x80040004 and 0x800705b4).
 */
export function isUnsupportedPaperOrPrintError(rawReason?: string | null): boolean {
  if (typeof rawReason !== 'string' || rawReason.trim().length === 0) return false;
  const lower = rawReason.trim().toLowerCase();
  if (lower.includes('cancel')) return false;
  return (
    lower.includes('0x80040004') ||
    lower.includes('0x800705b4') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('unsupported') ||
    lower.includes('not supported') ||
    lower.includes('devmode') ||
    lower.includes('printticket') ||
    lower.includes('unexpected configuration') ||
    lower.includes('configuration problem') ||
    lower.includes('startdoc') ||
    (lower.includes('invalid') &&
      (lower.includes('page') ||
        lower.includes('paper') ||
        lower.includes('size') ||
        lower.includes('margin') ||
        lower.includes('print'))) ||
    lower.includes('print failed')
  );
}

/**
 * Resolves the exact inner printable content width (mm) used when laying out the bill,
 * reading `data-printable-width-mm` from standalone HTML when present so A4-carrier
 * physical printing matches Download PDF width to the exact tenth of a millimeter.
 */
export function resolvePrintableWidthMmForSpec(
  sizeSpec: ElectronPrintSizeOption,
  html?: string
): number {
  if (typeof html === 'string') {
    const m = html.match(/data-printable-width-mm\s*=\s*"([0-9]+(?:\.[0-9]+)?)"/i);
    if (m) {
      const parsed = Number.parseFloat(m[1]);
      if (Number.isFinite(parsed) && parsed >= 40 && parsed <= 210) {
        return parsed;
      }
    }
  }
  const key = sizeSpec.label.toUpperCase();
  if (key.includes('105X148.5') || sizeSpec.widthMm === 105) return 100;
  if (key.startsWith('B7') || sizeSpec.widthMm === 88) return 84;
  if (key.startsWith('B6') || sizeSpec.widthMm === 125) return 119;
  if (key.includes('COMPACT') || sizeSpec.widthMm === 140) return 133;
  if (key.startsWith('A5') || sizeSpec.widthMm === 148) return 141;
  return 202;
}

export type DesktopPrintBillKind = 'cash-sale' | 'credit-sale' | 'sale-proceed' | 'other';

/**
 * Identifies the specific bill type from standalone print HTML so Cash Sale,
 * Credit Sale, and Sale Proceed receive strictly independent alignment rules
 * instead of one common global override.
 */
export function detectBillKindFromPrintHtml(html: string): DesktopPrintBillKind {
  if (typeof html !== 'string' || html.length === 0) return 'other';
  const bodyKindMatch = html.match(/data-print-bill-kind\s*=\s*"([^"]+)"/i);
  if (bodyKindMatch) {
    const val = bodyKindMatch[1].trim().toLowerCase();
    if (val === 'cash-sale' || val === 'credit-sale' || val === 'sale-proceed') {
      return val;
    }
  }
  if (/data-sale-type\s*=\s*"cash"/i.test(html)) return 'cash-sale';
  if (/data-sale-type\s*=\s*"credit"/i.test(html)) return 'credit-sale';
  if (
    /data-bill-kind\s*=\s*"sale-proceed"/i.test(html) ||
    /data-sale-type\s*=\s*"sale-proceed"/i.test(html) ||
    /class\s*=\s*"[^"]*\bsale-proceed-print-canvas\b/i.test(html)
  ) {
    return 'sale-proceed';
  }
  return 'other';
}

/**
 * Independent Cash Sale alignment CSS:
 * Fixes left-side clipping by cancelling inherited `left: 0` positioning and enforcing
 * symmetrical horizontal centering + safe left/right border inset within the actual
 * printable area, while leaving vertical top position untouched.
 */
export function buildCashSaleLaserCss(): string {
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

/**
 * Independent Credit Sale alignment CSS:
 * Fixes left-side clipping by cancelling inherited `left: 0` positioning and enforcing
 * symmetrical horizontal centering + safe left/right border inset within the actual
 * printable area, while leaving vertical top position untouched.
 */
export function buildCreditSaleLaserCss(): string {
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

/**
 * Independent Sale Proceed alignment CSS:
 * Preserves existing horizontal centering (`margin-left: auto; margin-right: auto;`)
 * untouched and eliminates unnecessary vertical top blank space across B7, B6, Compact,
 * A5, and A4 Sale Proceed layouts.
 */
export function buildSaleProceedLaserCss(): string {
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

function buildBillKindLaserCss(billKind: DesktopPrintBillKind): string {
  if (billKind === 'cash-sale') return buildCashSaleLaserCss();
  if (billKind === 'credit-sale') return buildCreditSaleLaserCss();
  if (billKind === 'sale-proceed') return buildSaleProceedLaserCss();
  return '';
}

const A4_CARRIER_CONTAINER_SELECTORS = [
  '#erp-isolated-print-mount #mandi-print-area',
  '#erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"]',
  '#erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"]',
  '#erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] .b7-bill-page',
  '#erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"] .b7-bill-page',
  '#erp-isolated-print-mount #mandi-print-area .b7-bill-page',
  '#erp-isolated-print-mount .b7-bill-page',
  '#erp-isolated-print-mount #receipt-print-area',
  '#erp-isolated-print-mount #receipt-print-area.receipt-framed-print',
  '#erp-isolated-print-mount #crate-receipt-print-area',
  '#erp-isolated-print-mount #crate-adjustment-print-area',
  '#erp-isolated-print-mount #crate-statement-print-area',
  '#erp-isolated-print-mount #ledger-print-area',
  '#erp-isolated-print-mount #customer-ledger-detailed-print-area',
  '#erp-isolated-print-mount #customer-ledger-preview-print-area',
  '#erp-isolated-print-mount #customer-ledger-a5-print-area',
  '#erp-isolated-print-mount #customer-ledger-short-print-area',
  '#erp-isolated-print-mount #sale-proceeds-print-area',
  '#erp-isolated-print-mount #sale-proceeds-preview-print-area',
  '#erp-isolated-print-mount #sale-proceeds-short-print-area',
  '#erp-isolated-print-mount #group-sale-print-summary',
  '#erp-isolated-print-mount #report-print-area',
].join(',\n    ');

export interface CarrierHorizontalFitSpec {
  isB7: boolean;
  layoutWidthMm: number;
  usableWidthMm: number;
  scale: number;
  safeSideMarginMm: number;
}

/**
 * Computes the usable horizontal printable width on an A4 office laser carrier
 * after reserving safe left/right hardware margins (HP Laser 108 unprintable border
 * is ~4.2 mm per side; we reserve `A4_CARRIER_SAFE_MARGIN_MM` = 5 mm per side).
 *
 * - Small Bill (B7 88×125 mm): layout 84 mm -> usable 78 mm (scale 0.9286)
 * - Small Bill (B7 105×148.5 mm): layout 100 mm -> usable 95 mm (scale 0.95)
 *   (matches V5's effective printable width: 105 - 5 - 5 = 95 mm)
 * - All non-B7 formats (B6, Compact, A5, A4, statements): unchanged (scale 1).
 */
export function resolveA4CarrierHorizontalFit(
  sizeSpec: ElectronPrintSizeOption,
  html?: string,
  safeSideMarginMm: number = A4_CARRIER_SAFE_MARGIN_MM
): CarrierHorizontalFitSpec {
  const layoutWidthMm = resolvePrintableWidthMmForSpec(sizeSpec, html);
  const isB7 = sizeSpec.label.trim().toUpperCase().startsWith('B7');
  if (!isB7) {
    return {
      isB7: false,
      layoutWidthMm,
      usableWidthMm: layoutWidthMm,
      scale: 1,
      safeSideMarginMm,
    };
  }
  const usableWidthMm = Math.min(
    layoutWidthMm,
    Math.max(40, sizeSpec.widthMm - safeSideMarginMm * 2)
  );
  const rawScale = layoutWidthMm > 0 ? usableWidthMm / layoutWidthMm : 1;
  const scale =
    Number.isFinite(rawScale) && rawScale > 0 && rawScale < 1
      ? Number(rawScale.toFixed(4))
      : 1;
  return {
    isB7: true,
    layoutWidthMm,
    usableWidthMm,
    scale,
    safeSideMarginMm,
  };
}

/**
 * Wraps an already-rendered bill HTML document inside a driver-safe A4 portrait
 * carrier sheet while keeping V6's exact top-center vertical anchor untouched.
 *
 * For Small Bill (B7: both 88×125 mm and compat 105×148.5 mm), ensures the
 * complete original bill fits within the usable printable width after HP Laser 108's
 * 5 mm left/right hardware margins (78 mm for 88×125, 95 mm for 105×148.5):
 * - Single-page B7: preserves full layout width (84 mm / 100 mm) so all 6 table
 *   columns keep exact proportions and applies uniform `transform: scale(...)`
 *   with `transform-origin: top center` (zero vertical or horizontal shift).
 * - Multi-page B7: uses `width: ${usableWidthMm}mm` with `transform: none` so
 *   Chromium page-break pagination stays completely reliable.
 *
 * Non-B7 formats (B6, Compact, A5, A4, statements) are completely unchanged.
 * Download PDF NEVER passes through this function and keeps exact native PDF dimensions.
 */
export function buildA4CarrierHtml(
  html: string,
  sizeSpec: ElectronPrintSizeOption,
  explicitPrintableWidthMm?: number
): string {
  const fit =
    typeof explicitPrintableWidthMm === 'number' &&
    Number.isFinite(explicitPrintableWidthMm) &&
    explicitPrintableWidthMm >= 40 &&
    explicitPrintableWidthMm <= 210
      ? {
          isB7: sizeSpec.label.trim().toUpperCase().startsWith('B7'),
          layoutWidthMm: explicitPrintableWidthMm,
          usableWidthMm: sizeSpec.label.trim().toUpperCase().startsWith('B7')
            ? Math.min(
                explicitPrintableWidthMm,
                Math.max(40, sizeSpec.widthMm - A4_CARRIER_SAFE_MARGIN_MM * 2)
              )
            : explicitPrintableWidthMm,
          scale: sizeSpec.label.trim().toUpperCase().startsWith('B7')
            ? Number(
                Math.min(
                  1,
                  Math.max(40, sizeSpec.widthMm - A4_CARRIER_SAFE_MARGIN_MM * 2) /
                    explicitPrintableWidthMm
                ).toFixed(4)
              )
            : 1,
          safeSideMarginMm: A4_CARRIER_SAFE_MARGIN_MM,
        }
      : resolveA4CarrierHorizontalFit(sizeSpec, html, A4_CARRIER_SAFE_MARGIN_MM);
  const printableWidthMm = fit.layoutWidthMm;
  const b7PageCount = fit.isB7 ? (html.match(/data-b7-page\s*=\s*"/gi) || []).length : 0;
  const useProportionalScale = fit.isB7 && fit.scale < 1 && b7PageCount <= 1;
  const mountWidthMm = fit.isB7 && !useProportionalScale ? fit.usableWidthMm : fit.layoutWidthMm;
  const mountTransformCss = useProportionalScale ? `scale(${fit.scale})` : 'none';
  const billKind = detectBillKindFromPrintHtml(html);
  const billKindCss = buildBillKindLaserCss(billKind);

  const carrierCssBlock = `
    html,
    body {
      display: block !important;
      position: static !important;
      top: 0 !important;
      bottom: auto !important;
      width: 100% !important;
      max-width: 100% !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      margin: 0 !important;
      margin-top: 0 !important;
      margin-bottom: 0 !important;
      padding: 0 !important;
      padding-top: 0 !important;
      padding-right: 0 !important;
      padding-bottom: 0 !important;
      padding-left: 0 !important;
      vertical-align: top !important;
      zoom: 1 !important;
      transform: none !important;
      transform-origin: top center !important;
      background-color: #ffffff !important;
      background: #ffffff !important;
      break-before: auto !important;
      page-break-before: auto !important;
      overflow: visible !important;
    }
    html body.has-print-mount[data-print-carrier="a4-top-center"] #erp-isolated-print-mount,
    body.has-print-mount #erp-isolated-print-mount,
    #erp-isolated-print-mount {
      display: block !important;
      position: static !important;
      left: auto !important;
      right: auto !important;
      top: 0 !important;
      bottom: auto !important;
      box-sizing: border-box !important;
      width: ${mountWidthMm}mm !important;
      max-width: ${mountWidthMm}mm !important;
      min-width: 0 !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      margin: 0 auto !important;
      margin-top: 0 !important;
      margin-right: auto !important;
      margin-bottom: 0 !important;
      margin-left: auto !important;
      padding: 0 !important;
      padding-top: 0 !important;
      padding-right: 0 !important;
      padding-bottom: 0 !important;
      padding-left: 0 !important;
      vertical-align: top !important;
      zoom: 1 !important;
      transform: ${mountTransformCss} !important;
      transform-origin: top center !important;
      break-before: avoid !important;
      page-break-before: avoid !important;
      overflow: visible !important;
    }
    ${A4_CARRIER_CONTAINER_SELECTORS} {
      box-sizing: border-box !important;
      position: static !important;
      top: 0 !important;
      bottom: auto !important;
      width: 100% !important;
      max-width: 100% !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      margin: 0 auto !important;
      margin-top: 0 !important;
      margin-right: auto !important;
      margin-bottom: 0 !important;
      margin-left: auto !important;
      vertical-align: top !important;
      transform: none !important;
      transform-origin: top center !important;
      break-before: avoid !important;
      page-break-before: avoid !important;
      overflow: visible !important;
    }
    #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"],
    #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"],
    #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] .b7-bill-page,
    #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"] .b7-bill-page,
    #erp-isolated-print-mount .b7-bill-page {
      display: block !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      padding: 0 !important;
      padding-top: 0 !important;
      overflow: visible !important;
    }
    #erp-isolated-print-mount .b7-bill-page:not(:first-child) {
      break-before: auto !important;
      page-break-before: auto !important;
    }
    #erp-isolated-print-mount .b7-bill-page:first-child {
      break-before: avoid !important;
      page-break-before: avoid !important;
    }
    ${billKindCss}
  `;

  // Use a real symmetrical hardware-safe margin (5 mm) on A4 portrait so laser drivers like
  // HP Laser 108 (physical unprintable border ~4.2 mm on all four sides) preserve exact
  // horizontal centering while starting cleanly at the top with zero edge clipping.
  const carrierCss = `
    @page {
      size: A4 portrait;
      margin: ${A4_CARRIER_SAFE_MARGIN_MM}mm;
    }
    ${carrierCssBlock}
    @media print {
      @page {
        size: A4 portrait;
        margin: ${A4_CARRIER_SAFE_MARGIN_MM}mm;
      }
      ${carrierCssBlock}
    }
  `;

  let out = html;
  // Annotate <body> for diagnostics, preview clarity, and automated regression checks.
  const b7DiagAttrs = fit.isB7
    ? ` data-carrier-usable-width-mm="${fit.usableWidthMm}" data-carrier-fit-scale="${useProportionalScale ? fit.scale : 1}" data-carrier-fit-mode="${useProportionalScale ? 'proportional-scale' : 'safe-width'}"`
    : '';
  if (/<body\b/i.test(out)) {
    out = out.replace(
      /<body\b([^>]*)>/i,
      `<body$1 data-print-carrier="a4-top-center" data-carrier-align="top-center" data-carrier-bill-kind="${billKind}" data-carrier-margin-mm="${A4_CARRIER_SAFE_MARGIN_MM}" data-requested-paper-mm="${sizeSpec.widthMm}x${sizeSpec.heightMm}" data-carrier-printable-width-mm="${printableWidthMm}"${b7DiagAttrs}>`
    );
  }
  const styleTag = `<style id="electron-a4-carrier-override">${carrierCss}</style>`;
  if (/<\/head\s*>/i.test(out)) {
    out = out.replace(/<\/head\s*>/i, `${styleTag}\n</head>`);
  } else {
    out = `${styleTag}\n${out}`;
  }
  return out;
}

function clampMarginMmValue(value: number, minMm: number): number {
  return Number.isFinite(value) ? Math.max(minMm, value) : minMm;
}

function parsePageMarginShorthandMm(raw: string, minMm: number): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => Number.parseFloat(t.replace(/mm$/i, '')));
  if (tokens.length === 0 || tokens.some((n) => !Number.isFinite(n))) {
    return `${minMm}mm`;
  }
  const [t, r = t, b = t, l = r] = tokens;
  // Preserve exact horizontal symmetry so bills remain horizontally centered.
  const horizMm = Math.max(clampMarginMmValue(r, minMm), clampMarginMmValue(l, minMm));
  return `${clampMarginMmValue(t, minMm)}mm ${horizMm}mm ${clampMarginMmValue(b, minMm)}mm ${horizMm}mm`;
}

/**
 * Ensures native direct-print HTML maintains safe margins on every side when printing
 * to an office laser printer like HP Laser 108 whose physical unprintable border is ~4.2 mm.
 *
 * For the existing A6-named Small Bill format (105 × 148.5 mm, 2-column footer,
 * `#mandi-print-area[data-paper-size="b7"][data-compat-105="true"]`):
 * - Matches `@page` directly to `105mm 148.5mm` with `margin: 5mm 5.5mm 4mm 5.5mm`:
 *   - 5 mm top safely clears HP Laser 108's ~4.2 mm hardware top cutoff so HFC/JD is never clipped.
 *   - 5.5 mm left/right keeps both outer vertical border lines completely inside HP Laser 108's
 *     horizontal printable area (~6.2 mm left / ~2.9 mm right observed cutoff) while centered at 94 mm.
 *   - 4 mm bottom prevents unnecessary blank space below the bill.
 * - Defeats `src/index.css`'s `body.has-print-mount #erp-isolated-print-mount` (1,1,1) rule
 *   so `#erp-isolated-print-mount` locks cleanly to 94 mm at `zoom: 1; transform: none;`
 *   (100% original web-app font sizes, zero shrinking).
 * - Clears redundant outer horizontal/vertical padding across Cash Sale, Credit Sale, and
 *   Sale Proceed so all 6 table columns, borders, totals, and the 2-column footer align identically.
 * - Leaves all other print formats, Download PDF, and browser printing untouched.
 */
export function buildSafeLaserNativeHtml(
  html: string,
  sizeSpec: ElectronPrintSizeOption,
  minMarginMm: number = A4_CARRIER_SAFE_MARGIN_MM
): string {
  const isA6SmallBillOnSheet =
    isA6SmallBill105Spec(sizeSpec) &&
    /(?:id\s*=\s*"mandi-print-area"|data-print-target\s*=\s*"mandi-print-area")/i.test(html);

  const sizeRule = isA6SmallBillOnSheet
    ? `${A6_SMALL_BILL_WIDTH_MM}mm ${A6_SMALL_BILL_HEIGHT_MM}mm`
    : typeof sizeSpec.pageSize === 'string'
    ? `${sizeSpec.pageSize} portrait`
    : `${sizeSpec.widthMm}mm ${sizeSpec.heightMm}mm`;

  // Extract the effective margin from the last @page block in the document so larger margins
  // (like A4 Long/Short ST 7mm 6mm 9mm 6mm) are preserved verbatim.
  let baseMarginCss = isA6SmallBillOnSheet
    ? `${A6_SMALL_BILL_TOP_MARGIN_MM}mm ${A6_SMALL_BILL_SIDE_MARGIN_MM}mm ${A6_SMALL_BILL_BOTTOM_MARGIN_MM}mm ${A6_SMALL_BILL_SIDE_MARGIN_MM}mm`
    : `${minMarginMm}mm`;
  if (!isA6SmallBillOnSheet) {
    const pageMatches = html.match(/@page\s*\{[^}]*margin\s*:\s*([^;}\n]+)/gi);
    if (pageMatches && pageMatches.length > 0) {
      const lastMatch = pageMatches[pageMatches.length - 1];
      const m = lastMatch.match(/margin\s*:\s*([^;}\n]+)/i);
      if (m && m[1]) {
        baseMarginCss = parsePageMarginShorthandMm(m[1], minMarginMm);
      }
    }
  }

  const billKind = detectBillKindFromPrintHtml(html);
  const billKindCss = buildBillKindLaserCss(billKind);

  const a6SmallBillNativeCss = isA6SmallBillOnSheet
    ? `
      html body.has-print-mount[data-laser-safe-native="true"] #erp-isolated-print-mount,
      body.has-print-mount #erp-isolated-print-mount,
      #erp-isolated-print-mount {
        box-sizing: border-box !important;
        position: static !important;
        left: auto !important;
        right: auto !important;
        top: 0 !important;
        bottom: auto !important;
        width: ${A6_SMALL_BILL_CONTENT_WIDTH_MM}mm !important;
        max-width: ${A6_SMALL_BILL_CONTENT_WIDTH_MM}mm !important;
        min-width: 0 !important;
        margin: 0 auto !important;
        margin-top: 0 !important;
        margin-right: auto !important;
        margin-bottom: 0 !important;
        margin-left: auto !important;
        padding: 0 !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        vertical-align: top !important;
        overflow: visible !important;
        zoom: 1 !important;
        transform: none !important;
        transform-origin: top center !important;
        break-before: avoid !important;
        page-break-before: avoid !important;
      }
      html body.has-print-mount[data-laser-safe-native="true"] #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"],
      html body.has-print-mount[data-laser-safe-native="true"] #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] .b7-bill-page,
      html body.has-print-mount[data-laser-safe-native="true"] #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="cash"] .b7-bill-page,
      html body.has-print-mount[data-laser-safe-native="true"] #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="credit"] .b7-bill-page,
      html body.has-print-mount[data-laser-safe-native="true"] #erp-isolated-print-mount #mandi-print-area[data-bill-kind="sale-proceed"] .b7-bill-page,
      html body.has-print-mount[data-laser-safe-native="true"] #erp-isolated-print-mount #mandi-print-area.sale-proceed-print-canvas .b7-bill-page {
        display: block !important;
        position: static !important;
        left: auto !important;
        right: auto !important;
        top: 0 !important;
        bottom: auto !important;
        box-sizing: border-box !important;
        width: 100% !important;
        max-width: 100% !important;
        margin: 0 auto !important;
        margin-top: 0 !important;
        margin-right: auto !important;
        margin-bottom: 0 !important;
        margin-left: auto !important;
        padding: 0 !important;
        padding-top: 0 !important;
        padding-right: 0 !important;
        padding-bottom: 0 !important;
        padding-left: 0 !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
        zoom: 1 !important;
        transform: none !important;
        transform-origin: top center !important;
      }
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] .print-business-header--bill {
        padding-top: 1px !important;
        margin-top: 0 !important;
        overflow: visible !important;
      }
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] .print-business-header--bill .print-business-short-name {
        padding-top: 1.5px !important;
        line-height: 1.25 !important;
        overflow: visible !important;
      }
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] .print-business-header--bill h1 {
        overflow: visible !important;
      }
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] .b7-bill-frame,
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] table.b7-bill-table,
      #erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] table.b7-footer-summary-table {
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
      }
      #erp-isolated-print-mount .b7-bill-page:first-child {
        break-before: avoid !important;
        page-break-before: avoid !important;
      }
    `
    : '';

  const safeCss = `
    @page {
      size: ${sizeRule};
      margin: ${baseMarginCss};
    }
    @media print {
      @page {
        size: ${sizeRule};
        margin: ${baseMarginCss};
      }
      html,
      body {
        margin: 0 !important;
        padding: 0 !important;
        width: 100% !important;
        max-width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        vertical-align: top !important;
        overflow: visible !important;
        zoom: 1 !important;
        transform: none !important;
        transform-origin: top center !important;
      }
      #erp-isolated-print-mount {
        box-sizing: border-box !important;
        width: 100% !important;
        margin: 0 auto !important;
        margin-top: 0 !important;
        margin-left: auto !important;
        margin-right: auto !important;
        padding: 0 !important;
        height: auto !important;
        min-height: 0 !important;
        vertical-align: top !important;
        overflow: visible !important;
        zoom: 1 !important;
        transform: none !important;
        transform-origin: top center !important;
      }
      #erp-isolated-print-mount > * {
        box-sizing: border-box !important;
        margin-left: auto !important;
        margin-right: auto !important;
        margin-top: 0 !important;
      }
      ${a6SmallBillNativeCss}
      ${billKindCss}
    }
  `;

  let out = html;
  const a6DiagAttrs = isA6SmallBillOnSheet
    ? ` data-a6-physical-paper-mm="${A6_SMALL_BILL_WIDTH_MM}x${A6_SMALL_BILL_HEIGHT_MM}" data-a6-content-width-mm="${A6_SMALL_BILL_CONTENT_WIDTH_MM}"`
    : '';
  if (/<body\b/i.test(out)) {
    out = out.replace(
      /<body\b([^>]*)>/i,
      `<body$1 data-laser-safe-native="true" data-laser-bill-kind="${billKind}" data-laser-safe-min-margin-mm="${minMarginMm}"${a6DiagAttrs}>`
    );
  }
  const styleTag = `<style id="electron-laser-safe-native-override">${safeCss}</style>`;
  if (/<\/head\s*>/i.test(out)) {
    out = out.replace(/<\/head\s*>/i, `${styleTag}\n</head>`);
  } else {
    out = `${styleTag}\n${out}`;
  }
  return out;
}

/**
 * Builds native options for Electron's `webContents.print()`.
 *
 * Why omit `pageSize` for non-standard formats (B7 88×125, B7 105×148.5, B6, Compact)?
 * On Windows, passing custom micron `pageSize` objects into Win32 `DEVMODE` forces
 * custom paper-form matching on the printer driver, which can trigger `0x800705b4`
 * (`ERROR_TIMEOUT`) or `0x80040004` on drivers like HP Laser 108 (whose minimum
 * supported custom length is 127 mm).
 *
 * When `opts.useA4Carrier` is explicitly true (for printing sub-A5 bills top-left
 * at 100% scale on an A4-only laser driver), we pass `pageSize: 'A4'` and
 * `margins: { marginType: 'printableArea' }` so the bill prints at exact 1:1 physical
 * dimensions flush to the top-left printable corner with zero clipping or driver error.
 *
 * If a Windows driver still rejects explicit `PrintTicket`/`DEVMODE` fields with
 * `0x80040004`, fallback attempts may pass `omitScaleFactor: true` and `omitPageSize: true`
 * with `marginType: 'default'` so Windows uses the driver's own A4 DEVMODE cleanly.
 */
export function buildNativePrintOptions(
  sizeSpec: ElectronPrintSizeOption,
  opts?: {
    silent?: boolean;
    deviceName?: string;
    useA4Carrier?: boolean;
    marginType?: 'default' | 'none' | 'printableArea';
    omitScaleFactor?: boolean;
    omitPageSize?: boolean;
  }
): Record<string, unknown> {
  const useA4Carrier = Boolean(opts?.useA4Carrier);
  const resolvedMarginType =
    opts?.marginType ?? (useA4Carrier ? 'printableArea' : sizeSpec.margins.marginType);
  const options: Record<string, unknown> = {
    silent: Boolean(opts?.silent),
    printBackground: true,
    landscape: false,
    margins: { marginType: resolvedMarginType },
  };
  if (!opts?.omitScaleFactor) {
    options.scaleFactor = 100;
  }
  if (!opts?.omitPageSize) {
    if (useA4Carrier) {
      options.pageSize = 'A4';
    } else if (typeof sizeSpec.pageSize === 'string') {
      options.pageSize = sizeSpec.pageSize;
    }
  }
  if (typeof opts?.deviceName === 'string' && opts.deviceName.trim().length > 0) {
    options.deviceName = opts.deviceName.trim();
  }
  return options;
}

/**
 * Sanitizes standalone print HTML before serving it inside Electron's isolated print window.
 * Strips script tags, inline event handlers, and meta refresh tags, and rejects empty documents.
 */
export function sanitizePrintHtmlDocument(
  rawHtml: unknown
): { ok: true; html: string } | { ok: false; error: string } {
  if (typeof rawHtml !== 'string' || rawHtml.trim().length === 0) {
    return { ok: false, error: 'Print document HTML is empty.' };
  }
  const byteLength = Buffer.byteLength(rawHtml, 'utf8');
  if (byteLength > MAX_PRINT_HTML_BYTES) {
    return { ok: false, error: 'Print document exceeds maximum allowed size (25 MB).' };
  }
  if (rawHtml.includes('\0')) {
    return { ok: false, error: 'Print document contains invalid null characters.' };
  }

  let sanitized = rawHtml
    // Strip any <script> blocks (print window is strictly static HTML/CSS).
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    // Strip <meta http-equiv="refresh"> and <iframe>/<object>/<embed>.
    .replace(/<meta\b[^>]*http-equiv\s*=\s*(['"]?)refresh\1[^>]*>/gi, '')
    .replace(/<(iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(iframe|object|embed)\b[^>]*\/?>/gi, '')
    // Strip inline event handler attributes (onload=, onerror=, onclick=, etc.).
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Ensure the body has real content (not empty tags / whitespace).
  const bodyMatch = sanitized.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
  const bodyInner = bodyMatch ? bodyMatch[1] : sanitized;
  const textOnly = bodyInner
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .trim();
  const hasVisualElement = /<(img|svg|canvas|table)\b/i.test(bodyInner);
  if (textOnly.length === 0 && !hasVisualElement) {
    return { ok: false, error: 'Print document contains no printable content.' };
  }

  return { ok: true, html: sanitized };
}

/**
 * Verifies a generated PDF buffer is non-empty and begins with the valid `%PDF-` header.
 */
export function isValidPdfBuffer(buffer: Uint8Array | Buffer | null | undefined): boolean {
  if (!buffer || buffer.byteLength < 64) return false;
  return (
    buffer[0] === 0x25 && // %
    buffer[1] === 0x50 && // P
    buffer[2] === 0x44 && // D
    buffer[3] === 0x46 && // F
    buffer[4] === 0x2d // -
  );
}

const PRINT_JOB_TOKEN_FILE_RE = /^[a-f0-9]{32}\.html$/;

export function isPrintJobUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== `${APP_PROTOCOL_SCHEME}:` ||
      parsed.hostname !== APP_PROTOCOL_HOST ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      !parsed.pathname.startsWith(PRINT_JOB_PATH_PREFIX)
    ) {
      return false;
    }
    const file = parsed.pathname.slice(PRINT_JOB_PATH_PREFIX.length);
    return PRINT_JOB_TOKEN_FILE_RE.test(file);
  } catch {
    return false;
  }
}

export interface PrintJobStore {
  register: (html: string) => { token: string; url: string };
  resolveByUrl: (rawUrl: string) => string | null;
  remove: (token: string) => void;
  size: () => number;
}

/**
 * Ephemeral in-memory HTML store served on `app://harikripa/__print_job__/<token>.html`.
 * Keeps printed bills strictly same-origin with bundled offline fonts/CSS and avoids writing
 * sensitive customer bill HTML files to `%TEMP%`.
 */
export function createPrintJobStore(ttlMs: number = 5 * 60 * 1000): PrintJobStore {
  const jobs = new Map<string, { html: string; createdAt: number }>();

  const pruneExpired = () => {
    const now = Date.now();
    for (const [token, entry] of jobs.entries()) {
      if (now - entry.createdAt > ttlMs) {
        jobs.delete(token);
      }
    }
  };

  const makeToken = (): string => {
    const bytes = new Uint8Array(16);
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  };

  return {
    register(html: string) {
      pruneExpired();
      const token = makeToken();
      jobs.set(token, { html, createdAt: Date.now() });
      return {
        token,
        url: `${APP_PROTOCOL_ORIGIN}${PRINT_JOB_PATH_PREFIX}${token}.html`,
      };
    },
    resolveByUrl(rawUrl: string) {
      pruneExpired();
      try {
        const parsed = new URL(rawUrl);
        if (
          parsed.protocol !== `${APP_PROTOCOL_SCHEME}:` ||
          parsed.hostname !== APP_PROTOCOL_HOST ||
          !parsed.pathname.startsWith(PRINT_JOB_PATH_PREFIX)
        ) {
          return null;
        }
        const file = parsed.pathname.slice(PRINT_JOB_PATH_PREFIX.length);
        if (!/^[a-f0-9]{32}\.html$/.test(file)) return null;
        const token = file.slice(0, -5);
        return jobs.get(token)?.html ?? null;
      } catch {
        return null;
      }
    },
    remove(token: string) {
      jobs.delete(token);
    },
    size() {
      pruneExpired();
      return jobs.size;
    },
  };
}

export function validateBackupDbPath(rawPath: unknown): {
  ok: boolean;
  path?: string;
  error?: string;
} {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    return { ok: false, error: 'Backup file path must be a non-empty string.' };
  }
  const trimmed = rawPath.trim();
  if (trimmed.includes('\0')) {
    return { ok: false, error: 'Backup file path contains invalid characters.' };
  }
  const abs = path.resolve(trimmed);
  if (path.extname(abs).toLowerCase() !== '.db') {
    return { ok: false, error: 'Only SQLite backup files (.db) are allowed.' };
  }
  return { ok: true, path: abs };
}

export function sanitizeExportFilename(rawName: unknown, fallback: string = 'HariKripa_Document.pdf'): string {
  if (typeof rawName !== 'string' || rawName.trim().length === 0) {
    return fallback;
  }
  const normalized = rawName.trim().replace(/\\/g, '/');
  const base = path.posix
    .basename(normalized)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .slice(0, 120);
  if (!base || base === '.' || base === '..') return fallback;
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}
