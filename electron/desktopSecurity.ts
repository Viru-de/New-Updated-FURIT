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

export function isPrintJobUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === `${APP_PROTOCOL_SCHEME}:` &&
      parsed.hostname === APP_PROTOCOL_HOST &&
      parsed.pathname.startsWith(PRINT_JOB_PATH_PREFIX)
    );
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
