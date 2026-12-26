/**
 * Utility functions for Indian currency, dates, and number formatting.
 */

export function formatCurrency(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(amount)) {
    return '';
  }
  
  const isNegative = amount < 0;
  const absAmount = Math.abs(amount);
  
  // Format in Indian number system with 2 decimals
  const fixed = absAmount.toFixed(2);
  const [integerPart, decimalPart] = fixed.split('.');
  
  let result = '';
  if (integerPart.length <= 3) {
    result = integerPart;
  } else {
    const lastThree = integerPart.substring(integerPart.length - 3);
    const otherNumbers = integerPart.substring(0, integerPart.length - 3);
    const formattedOther = otherNumbers.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    result = formattedOther + ',' + lastThree;
  }
  
  const formattedWithDecimals = `${result}.${decimalPart}`;
  return isNegative ? `-₹${formattedWithDecimals}` : `₹${formattedWithDecimals}`;
}

export function formatQuantity(qty: number | null | undefined): string {
  if (qty === null || qty === undefined || isNaN(qty)) return '0';
  return Number.isInteger(qty) ? qty.toString() : qty.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Format ISO date string (YYYY-MM-DD) to Indian DD-MM-YYYY
 */
export function formatDate(isoDateString: string | null | undefined): string {
  if (!isoDateString) return '';
  // If already DD-MM-YYYY
  if (/^\d{2}-\d{2}-\d{4}$/.test(isoDateString)) {
    return isoDateString;
  }
  try {
    const parts = isoDateString.split('T')[0].split('-');
    if (parts.length === 3) {
      const [year, month, day] = parts;
      return `${day.padStart(2, '0')}-${month.padStart(2, '0')}-${year}`;
    }
  } catch {
    // fallback
  }
  return isoDateString;
}

/**
 * Convert DD-MM-YYYY to YYYY-MM-DD for standard date input
 */
export function toIsoDate(ddMmYyyy: string): string {
  if (!ddMmYyyy) return getTodayIso();
  if (/^\d{4}-\d{2}-\d{2}$/.test(ddMmYyyy)) {
    return ddMmYyyy;
  }
  const parts = ddMmYyyy.split('-');
  if (parts.length === 3) {
    const [day, month, year] = parts;
    const normalizedYear = year.length === 2 ? `20${year}` : year;
    return `${normalizedYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  return ddMmYyyy;
}

/**
 * Strictly validate and parse YYYY-MM-DD, DD-MM-YYYY, or DD-MM-YY (with '-' or '/')
 * into YYYY-MM-DD. Returns '' if empty or invalid calendar date.
 */
export function parseStrictIsoDate(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = String(raw).trim().split('T')[0];
  if (!cleaned) return '';

  let year = 0;
  let month = 0;
  let day = 0;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(cleaned);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const dmyMatch = /^(\d{1,2})[-\/](\d{1,2})[-\/](\d{2}|\d{4})$/.exec(cleaned);
    if (!dmyMatch) return '';
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    const yStr = dmyMatch[3];
    year = yStr.length === 2 ? 2000 + Number(yStr) : Number(yStr);
  }

  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) {
    return '';
  }

  // Validate actual calendar day (handles Feb 29 leap years, 30-day months, etc.)
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return '';
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Format ISO date string (YYYY-MM-DD) or DD-MM-YYYY to DD-MM-YY (e.g., 12-12-26).
 */
export function formatDateShort(dateString: string | null | undefined): string {
  const iso = parseStrictIsoDate(dateString);
  if (!iso) return '';
  const [year, month, day] = iso.split('-');
  return `${day}-${month}-${year.slice(-2)}`;
}

/**
 * Inclusive date-range check using actual transaction date.
 * - Both empty => true (All Time)
 * - Inverted range (fromIso > toIso) => false (handled safely)
 */
export function isDateInRange(
  txDate: string | null | undefined,
  fromDate?: string | null,
  toDate?: string | null
): boolean {
  const fromIso = parseStrictIsoDate(fromDate);
  const toIso = parseStrictIsoDate(toDate);

  if (!fromIso && !toIso) return true;
  if (fromIso && toIso && fromIso > toIso) return false;

  const txIso = parseStrictIsoDate(txDate);
  if (!txIso) return false;
  if (fromIso && txIso < fromIso) return false;
  if (toIso && txIso > toIso) return false;
  return true;
}

export function getTodayIso(): string {
  // Respect user prompt current date anchor: 2026-10-08
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayDisplay(): string {
  return formatDate(getTodayIso());
}

/**
 * Compare two dates for chronological sorting
 */
export function compareDates(dateA: string, dateB: string): number {
  const isoA = toIsoDate(dateA);
  const isoB = toIsoDate(dateB);
  return isoA.localeCompare(isoB);
}

/**
 * Generate serial formatted code like "001", "002"
 */
export function formatSequence(seq: number | string, digits: number = 3): string {
  const num = typeof seq === 'string' ? parseInt(seq, 10) || 0 : seq;
  return String(num).padStart(digits, '0');
}

const INDIAN_ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'
];
const INDIAN_TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function convertTwoDigitsIndian(num: number): string {
  if (num < 20) return INDIAN_ONES[num];
  const t = INDIAN_TENS[Math.floor(num / 10)];
  const o = INDIAN_ONES[num % 10];
  return o ? `${t} ${o}` : t;
}

function convertThreeDigitsIndian(num: number): string {
  const h = Math.floor(num / 100);
  const rest = num % 100;
  if (h > 0 && rest > 0) return `${INDIAN_ONES[h]} Hundred ${convertTwoDigitsIndian(rest)}`;
  if (h > 0) return `${INDIAN_ONES[h]} Hundred`;
  return convertTwoDigitsIndian(rest);
}

function convertIntegerToIndianWords(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return 'Zero';
  const crore = Math.floor(num / 10000000);
  let remainder = num % 10000000;
  const lakh = Math.floor(remainder / 100000);
  remainder = remainder % 100000;
  const thousand = Math.floor(remainder / 1000);
  remainder = remainder % 1000;
  const hundreds = remainder;

  const parts: string[] = [];
  if (crore > 0) {
    parts.push(`${crore >= 100 ? convertIntegerToIndianWords(crore) : convertTwoDigitsIndian(crore)} Crore`);
  }
  if (lakh > 0) parts.push(`${convertTwoDigitsIndian(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${convertTwoDigitsIndian(thousand)} Thousand`);
  if (hundreds > 0) parts.push(convertThreeDigitsIndian(hundreds));

  return parts.join(' ').trim() || 'Zero';
}

/**
 * Convert number to Indian English words: e.g. Rupees Two Thousand Five Hundred Only.
 */
export function numberToWordsIndian(amount: number): string {
  if (amount === null || amount === undefined || isNaN(amount) || !Number.isFinite(amount)) {
    return 'Rupees Zero Only.';
  }

  const isNegative = amount < 0;
  const totalPaise = Math.round(Math.abs(amount) * 100);
  if (totalPaise === 0) return 'Rupees Zero Only.';

  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;

  const rupeeWords = convertIntegerToIndianWords(rupees);
  const paisePart = paise > 0 ? ` and ${convertTwoDigitsIndian(paise)} Paise` : '';

  return `${isNegative ? 'Minus ' : ''}Rupees ${rupeeWords}${paisePart} Only.`;
}

/**
 * Full labeled English amount in words for bills:
 * e.g. "Amount in Words: Rupees Two Thousand Five Hundred Only."
 */
export function formatAmountInWordsEnglish(amount: number): string {
  return `Amount in Words: ${numberToWordsIndian(amount)}`;
}

/**
 * Format plain 2-decimal accounting numbers for traditional mandi bills (e.g. 4186.00, -116.00)
 */
export function formatBillAmount(amount: number | string | null | undefined): string {
  if (amount === null || amount === undefined || amount === '') return '0.00';
  const num = typeof amount === 'number' ? amount : Number(amount);
  if (isNaN(num)) return '0.00';
  return num.toFixed(2);
}

/**
 * Format the company signature for printed bills across the ERP,
 * ensuring "FOR, [Full Company Name]" appears exactly once,
 * using the full company name dynamically loaded from Company Profile / Company Settings.
 */
export function formatCompanySignature(
  profile?: { name?: string; signatureTitle?: string } | null,
  fallbackName: string = 'HARIKRIPA FRUIT COMPANY'
): string {
  // Use the full company name exactly as saved in the existing Company Profile / Company Settings
  let rawName = profile?.name ? profile.name.trim() : '';

  // If profile.name wasn't available, check if signatureTitle has the name
  if (!rawName && profile?.signatureTitle) {
    rawName = profile.signatureTitle.trim();
  }

  if (!rawName) {
    rawName = fallbackName;
  }

  // Remove duplicate/redundant leading "FOR, " or "FOR " (case-insensitive)
  const cleanName = rawName.replace(/^FOR,?\s*/i, '').trim();

  return `FOR, ${cleanName}`;
}

/**
 * Strips redundant document-type prefixes (e.g., "Credit Sale No.", "Cash Sale No.",
 * "Group Sale No.", "Sale Proceeds No.", "Sale Proceed No.", "Bill No.", "No.") from
 * printed bill numbers so only the actual bill number renders.
 * Example: "Credit Sale No. 004" -> "004", "Group Sale No. 011" -> "011"
 */
export function formatCleanBillNumber(raw?: string | null): string {
  if (!raw) return '';
  let cleaned = String(raw).trim();
  let previous = '';

  while (cleaned !== previous) {
    previous = cleaned;
    cleaned = cleaned
      .replace(
        /^(?:credit\s+sale|cash\s+sale|group\s+sale|sale\s+proceeds?|bill|invoice|receipt)\s*(?:no\.?|number|#)?\s*[:\-.]?\s*/i,
        ''
      )
      .replace(/^(?:no\.?|number|#)\s*[:\-.]?\s*/i, '')
      .trim();
  }

  return cleaned || String(raw).trim();
}

