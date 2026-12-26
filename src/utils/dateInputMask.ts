import { parseStrictIsoDate } from './formatters';

export interface MaskedDateResult {
  formatted: string;
  digits: string;
  nextCursor: number;
  error: string | null;
  isoDate: string | null; // Non-null only when 6 digits form a strictly valid calendar date
}

/**
 * Formats up to 6 numeric digits into DD-MM-YY with automatic hyphens.
 * When inserting forward:
 *   "1"      -> "1"
 *   "12"     -> "12-"
 *   "121"    -> "12-1"
 *   "1212"   -> "12-12-"
 *   "12122"  -> "12-12-2"
 *   "121226" -> "12-12-26"
 * When deleting (backspace), trailing hyphens on digit boundaries are not re-inserted
 * so Backspace always progresses smoothly backwards.
 */
export function formatDigitsToShortDate(rawDigits: string, isDeleting: boolean): string {
  const d = rawDigits.replace(/\D/g, '').slice(0, 6);
  if (d.length === 0) return '';
  if (d.length === 1) return d;
  if (d.length === 2) return isDeleting ? d : `${d}-`;
  if (d.length === 3) return `${d.slice(0, 2)}-${d.slice(2)}`;
  if (d.length === 4) return isDeleting ? `${d.slice(0, 2)}-${d.slice(2)}` : `${d.slice(0, 2)}-${d.slice(2)}-`;
  return `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4, 6)}`;
}

/**
 * Validates progressive or complete DD-MM-YY digits.
 * Returns a concise error message if invalid, or null if valid/in-progress.
 */
export function validateShortDateDigits(rawDigits: string): string | null {
  const d = rawDigits.replace(/\D/g, '').slice(0, 6);
  if (d.length === 0) return null;

  // Day validation (first two digits: 01–31)
  if (d.length >= 1) {
    const firstDayDigit = Number(d[0]);
    if (firstDayDigit > 3) {
      return 'Day must be 01–31';
    }
  }
  if (d.length >= 2) {
    const day = Number(d.slice(0, 2));
    if (day < 1 || day > 31) {
      return 'Day must be 01–31';
    }
  }

  // Month validation (next two digits: 01–12 only)
  if (d.length >= 3) {
    const firstMonthDigit = Number(d[2]);
    if (firstMonthDigit > 1) {
      return 'Month must be 01–12';
    }
  }
  if (d.length >= 4) {
    const month = Number(d.slice(2, 4));
    if (month < 1 || month > 12) {
      return 'Month must be 01–12';
    }
    // Check day against month length even before year is finished (allow Feb 29 until year known)
    const day = Number(d.slice(0, 2));
    const maxDayByMonth = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (day > maxDayByMonth[month - 1]) {
      return 'Invalid day for month';
    }
  }

  // Full calendar date validation (checks leap year for Feb 29, etc.)
  if (d.length === 6) {
    const formatted = `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4, 6)}`;
    if (!parseStrictIsoDate(formatted)) {
      return 'Invalid calendar date';
    }
  }

  return null;
}

/**
 * Given the number of digits before the cursor in the raw input,
 * maps it to the exact character index in the formatted DD-MM-YY string.
 */
export function mapDigitCountToCursor(
  formatted: string,
  digitsBeforeCursor: number,
  isDeleting: boolean
): number {
  if (digitsBeforeCursor <= 0) return 0;

  let seenDigits = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i])) {
      seenDigits++;
      if (seenDigits === digitsBeforeCursor) {
        // When typing forward, step past an auto-inserted hyphen so typing flows naturally
        if (!isDeleting && formatted[i + 1] === '-') {
          return i + 2;
        }
        return i + 1;
      }
    }
  }
  return formatted.length;
}

/**
 * Processes an input change event into a masked DD-MM-YY value with preserved cursor,
 * real-time validation error, and strictly validated ISO date (only when complete & valid).
 */
export function processDateInputChange(
  prevFormatted: string,
  nextRaw: string,
  rawCursorPos: number | null
): MaskedDateResult {
  const isDeleting = nextRaw.length < prevFormatted.length;
  const digitsBeforeCursor =
    rawCursorPos !== null
      ? nextRaw.slice(0, rawCursorPos).replace(/\D/g, '').length
      : nextRaw.replace(/\D/g, '').length;

  const digits = nextRaw.replace(/\D/g, '').slice(0, 6);
  const formatted = formatDigitsToShortDate(digits, isDeleting);
  const nextCursor = mapDigitCountToCursor(formatted, digitsBeforeCursor, isDeleting);
  const error = validateShortDateDigits(digits);

  let isoDate: string | null = null;
  if (digits.length === 6 && !error) {
    const parsed = parseStrictIsoDate(formatted);
    if (parsed) {
      isoDate = parsed;
    }
  }

  return {
    formatted,
    digits,
    nextCursor,
    error,
    isoDate,
  };
}

/**
 * Normalizes pasted text from any common format into DD-MM-YY digits + formatted text.
 * Supports:
 * - DD-MM-YY / DD/MM/YY / DD.MM.YY
 * - DD-MM-YYYY / DD/MM/YYYY / DD.MM.YYYY
 * - YYYY-MM-DD / YYYY/MM/DD
 * - DDMMYY (6 digits) / DDMMYYYY (8 digits)
 */
export function parsePastedDateToShort(pastedText: string): MaskedDateResult {
  const trimmed = (pastedText || '').trim();
  if (!trimmed) {
    return { formatted: '', digits: '', nextCursor: 0, error: null, isoDate: null };
  }

  // Try ISO YYYY-MM-DD or YYYY/MM/DD first
  const isoMatch = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/.exec(trimmed);
  if (isoMatch) {
    const dd = isoMatch[3].padStart(2, '0');
    const mm = isoMatch[2].padStart(2, '0');
    const yy = isoMatch[1].slice(-2);
    const digits = `${dd}${mm}${yy}`;
    const formatted = `${dd}-${mm}-${yy}`;
    const error = validateShortDateDigits(digits);
    const isoDate = !error ? parseStrictIsoDate(formatted) || null : null;
    return { formatted, digits, nextCursor: formatted.length, error, isoDate };
  }

  // Try DD-MM-YYYY / DD/MM/YYYY / DD.MM.YYYY or DD-MM-YY
  const dmyMatch = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2}|\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const dd = dmyMatch[1].padStart(2, '0');
    const mm = dmyMatch[2].padStart(2, '0');
    const yy = dmyMatch[3].slice(-2);
    const digits = `${dd}${mm}${yy}`;
    const formatted = `${dd}-${mm}-${yy}`;
    const error = validateShortDateDigits(digits);
    const isoDate = !error ? parseStrictIsoDate(formatted) || null : null;
    return { formatted, digits, nextCursor: formatted.length, error, isoDate };
  }

  // Try raw 8-digit DDMMYYYY
  const onlyDigits = trimmed.replace(/\D/g, '');
  if (onlyDigits.length === 8) {
    // Check if YYYYMMDD (starts with 19 or 20 and month 01-12)
    const startsLikeYear = /^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(onlyDigits);
    const dd = startsLikeYear ? onlyDigits.slice(6, 8) : onlyDigits.slice(0, 2);
    const mm = startsLikeYear ? onlyDigits.slice(4, 6) : onlyDigits.slice(2, 4);
    const yy = startsLikeYear ? onlyDigits.slice(2, 4) : onlyDigits.slice(6, 8);
    const digits = `${dd}${mm}${yy}`;
    const formatted = `${dd}-${mm}-${yy}`;
    const error = validateShortDateDigits(digits);
    const isoDate = !error ? parseStrictIsoDate(formatted) || null : null;
    return { formatted, digits, nextCursor: formatted.length, error, isoDate };
  }

  // Fallback: mask first 6 digits as DD-MM-YY
  return processDateInputChange('', onlyDigits.slice(0, 6), onlyDigits.slice(0, 6).length);
}
