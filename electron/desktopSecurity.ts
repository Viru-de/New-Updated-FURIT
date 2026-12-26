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

export interface ElectronPrintSizeOption {
  /** Standard Electron paper name or exact width/height in microns. */
  pageSize: 'A4' | 'A5' | { width: number; height: number };
  label: string;
  margins: { marginType: 'default' | 'none' | 'printableArea' };
}

/**
 * Maps HariKripa ERP bill/ledger layout names to native Electron print/PDF page dimensions.
 * Preserves existing print CSS, margins, page numbering, and footers untouched.
 */
export function resolvePrintPageSize(rawSize?: string): ElectronPrintSizeOption {
  const key = String(rawSize || 'A4').trim().toUpperCase();
  switch (key) {
    case 'A5':
      return { pageSize: 'A5', label: 'A5', margins: { marginType: 'default' } };
    case 'B6':
      // ISO B6: 125mm x 176mm -> microns
      return {
        pageSize: { width: 125000, height: 176000 },
        label: 'B6',
        margins: { marginType: 'default' },
      };
    case 'B7':
      // ISO B7: 88mm x 125mm -> microns
      return {
        pageSize: { width: 88000, height: 125000 },
        label: 'B7',
        margins: { marginType: 'none' },
      };
    case 'COMPACT':
    case 'THERMAL':
      // Compact (Mandi) format from PAPER_SIZE_SPECS: 140mm x 210mm -> microns
      return {
        pageSize: { width: 140000, height: 210000 },
        label: 'Compact',
        margins: { marginType: 'none' },
      };
    case 'A4':
    default:
      return { pageSize: 'A4', label: 'A4', margins: { marginType: 'default' } };
  }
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
