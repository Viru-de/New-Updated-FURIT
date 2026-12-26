import React from 'react';
import { CompanyProfile } from '../../types';
import { BillPaperSize } from '../../utils/pdfAndShareEngine';
import { CompanyContactsHeader } from './CompanyContactsHeader';
import { renderWithHindiTextBoost } from '../../utils/hindiTextHelper';

interface PrintBusinessHeaderProps {
  profile?: Partial<CompanyProfile> | null;
  variant?: 'bill' | 'ledger' | 'ledger-centered';
  paperSize?: BillPaperSize;
  className?: string;
  enlargeContactAndAddressOnB7?: boolean;
  boldContactAndAddressOnB7?: boolean;
  compactCrateAdjustment?: boolean;
  ledgerHeaderReadableSize?: boolean;
  boostHindi?: boolean;
}

/**
 * Shared traditional wholesale fruit-market business header used across all
 * Bill (Sale Proceed, Cash Sale, Credit Sale, Receipt, Tax Invoice) and
 * Ledger (Detailed & Short) print views.
 *
 * - Bill (`variant="bill"`): Classic centered single vertical sequence (no logo, starts near top):
 *   Short Code (e.g. HFC / JD) -> English Name -> Hindi Name -> Address -> Contacts
 * - Customer / Sale Proceed Ledger (`variant="ledger-centered"`): Centered vertical sequence:
 *   Short Code -> English Name -> Hindi Name -> Complete Address -> Contacts
 * - Other Reports / Statements (`variant="ledger"`): Two-column layout:
 *   LEFT SIDE: Logo (if present), Short Code, Bold English Name, Hindi Name
 *   RIGHT SIDE: Complete Business Address, Configured Contact Number(s)
 */
export const PrintBusinessHeader: React.FC<PrintBusinessHeaderProps> = ({
  profile,
  variant = 'ledger',
  paperSize = 'a5',
  className = '',
  enlargeContactAndAddressOnB7 = false,
  boldContactAndAddressOnB7 = false,
  compactCrateAdjustment = false,
  ledgerHeaderReadableSize = false,
  boostHindi = false,
}) => {
  if (!profile) return null;

  const logoSrc = (profile.logo || '').trim();
  const shortLabel = (profile.shortName || profile.shortCode || '').trim();
  const englishName = (profile.name || profile.tradeName || '').trim();
  const hindiName = (profile.hindiName || '').trim();
  const rawAddressParts = [profile.address, profile.city, profile.state]
    .map((part) => (part || '').trim())
    .filter(Boolean);
  const dedupedAddressParts: string[] = [];
  for (const part of rawAddressParts) {
    const lowerPart = part.toLowerCase();
    if (!dedupedAddressParts.some((existing) => existing.toLowerCase().includes(lowerPart))) {
      dedupedAddressParts.push(part);
    }
  }
  const addressLine = dedupedAddressParts.join(', ');

  const showShortLabel =
    Boolean(shortLabel) && shortLabel.toUpperCase() !== englishName.toUpperCase();

  const isBill = variant === 'bill';
  const isLedgerCentered = variant === 'ledger-centered';
  const isCompactCrateAdj = isLedgerCentered && Boolean(compactCrateAdjustment);
  const isB7 = isBill && paperSize === 'b7';
  const isB6 = isBill && paperSize === 'b6';
  const isA5Bill = isBill && paperSize === 'a5';
  const isA4Bill = isBill && paperSize === 'a4';
  const isCompactHeader = isB7 || isCompactCrateAdj;

  const ledgerLogoSizeClass = 'w-11 h-11 sm:w-12 sm:h-12 print:w-11 print:h-11';

  const shortClass = isCompactCrateAdj
    ? paperSize === 'b7'
      ? 'text-[11px] print:text-[11px] tracking-[0.08em]'
      : paperSize === 'a5'
      ? 'text-[12px] print:text-[12px] tracking-[0.10em]'
      : 'text-[12.5px] print:text-[12.5px] tracking-[0.11em]'
    : isLedgerCentered
    ? 'text-[19px] sm:text-[21px] print:text-[20px] tracking-[0.14em]'
    : !isBill
    ? 'text-[13px] sm:text-[14px] print:text-[13.5px] tracking-[0.18em]'
    : isB7
    ? 'text-[11px] print:text-[11px] tracking-[0.08em]'
    : isB6
    ? 'text-[14px] print:text-[14.5px] tracking-[0.12em]'
    : isA5Bill
    ? 'text-[17px] sm:text-[18px] print:text-[17.5px] tracking-[0.14em]'
    : isA4Bill
    ? 'text-[19px] sm:text-[21px] print:text-[21px] tracking-[0.14em]'
    : 'text-[17px] sm:text-[18.5px] print:text-[18px] tracking-[0.14em]';

  const englishClass = isCompactCrateAdj
    ? paperSize === 'b7'
      ? 'text-[11.5px] print:text-[11.5px]'
      : paperSize === 'a5'
      ? 'text-[12.5px] print:text-[12.5px]'
      : 'text-[13px] print:text-[13px]'
    : !isBill
    ? 'text-[19px] sm:text-[21px] print:text-[20px]'
    : isB7
    ? 'text-[11.5px] print:text-[11.5px]'
    : isB6
    ? 'text-[13.5px] print:text-[14px]'
    : isA5Bill
    ? 'text-base sm:text-[17px] print:text-[16.5px]'
    : isA4Bill
    ? 'text-lg sm:text-xl print:text-[20px]'
    : 'text-base sm:text-lg print:text-[17px]';

  const hindiClass = isCompactCrateAdj
    ? paperSize === 'b7'
      ? 'text-[9.5px] print:text-[10px]'
      : paperSize === 'a5'
      ? 'text-[11.5px] print:text-[11.5px]'
      : 'text-[10px] print:text-[10px]'
    : !isBill
    ? 'text-[14.5px] sm:text-[16px] print:text-[15.5px]'
    : isB7
    ? 'text-[9.5px] print:text-[10px]'
    : isB6
    ? 'text-[11px] print:text-[11.5px]'
    : isA5Bill
    ? 'text-[15.5px] print:text-[15.5px]'
    : isA4Bill
    ? 'text-base sm:text-lg print:text-[16px]'
    : 'text-sm sm:text-base print:text-[14px]';

  const addressClass = isCompactCrateAdj
    ? paperSize === 'b7'
      ? 'text-[8px] print:text-[8.5px] leading-[1.2] font-semibold text-black'
      : paperSize === 'a5'
      ? 'text-[8px] print:text-[8px] leading-tight font-semibold text-black'
      : 'text-[8.5px] print:text-[8.5px] leading-tight font-semibold text-black'
    : !isBill
    ? ledgerHeaderReadableSize
      ? 'text-[12.5px] sm:text-[13.5px] print:text-[13.5px]'
      : 'text-[11px] sm:text-[12px] print:text-[11.5px]'
    : isB7
    ? enlargeContactAndAddressOnB7
      ? 'text-[9px] print:text-[9.5px] font-semibold text-black leading-[1.2]'
      : boldContactAndAddressOnB7
      ? 'text-[7.5px] print:text-[8px] font-bold text-black leading-[1.2]'
      : 'text-[8px] print:text-[8.5px] leading-[1.2] font-semibold text-black'
    : isB6
    ? 'text-[9px] print:text-[9.5px]'
    : isA5Bill
    ? 'text-[10px] sm:text-[10.5px] print:text-[10px]'
    : isA4Bill
    ? 'text-[11px] sm:text-[12px] print:text-[11.5px]'
    : 'text-[10.5px] sm:text-[11px] print:text-[10.5px]';

  const contactClass = isCompactCrateAdj
    ? paperSize === 'b7'
      ? 'text-[7.5px] print:text-[8px] leading-[1.2] tracking-tight font-semibold text-black'
      : paperSize === 'a5'
      ? 'text-[7.5px] print:text-[7.5px] leading-tight font-semibold text-black'
      : 'text-[8px] print:text-[8px] leading-tight font-semibold text-black'
    : !isBill
    ? ledgerHeaderReadableSize
      ? 'text-[12px] sm:text-[13px] print:text-[13px] font-semibold text-black'
      : 'text-[10.5px] sm:text-[11.5px] print:text-[11px] font-semibold text-black'
    : isB7
    ? enlargeContactAndAddressOnB7
      ? 'text-[8.5px] print:text-[9px] tracking-tight font-bold text-black leading-[1.2]'
      : boldContactAndAddressOnB7
      ? 'text-[6.5px] print:text-[7px] tracking-tight font-bold text-black leading-[1.2]'
      : 'text-[7.5px] print:text-[8px] leading-[1.2] tracking-tight font-semibold text-black'
    : isB6
    ? 'text-[8.5px] print:text-[9px] font-medium text-slate-800 dark:text-slate-800 print:text-black'
    : isA5Bill
    ? 'text-[9.5px] sm:text-[10px] print:text-[9.5px] font-medium text-slate-800 dark:text-slate-800 print:text-black'
    : isA4Bill
    ? 'text-[10.5px] sm:text-[11px] print:text-[11px] font-medium text-slate-800 dark:text-slate-800 print:text-black'
    : 'text-[10px] sm:text-[10.5px] print:text-[10px] font-medium text-slate-800 dark:text-slate-800 print:text-black';

  const addressBaseToneClass = isLedgerCentered
    ? 'font-semibold text-black'
    : isB7 && (enlargeContactAndAddressOnB7 || boldContactAndAddressOnB7)
    ? ''
    : isB7
    ? ''
    : 'font-medium text-slate-800 dark:text-slate-800 print:text-black';

  if (isBill || isLedgerCentered) {
    return (
      <div
        className={`print-business-header ${
          isCompactCrateAdj
            ? 'print-business-header--ledger-centered print-business-header--crate-adj-compact pb-0.5 mb-0.5 pt-0'
            : isLedgerCentered
            ? 'print-business-header--ledger-centered pb-1.5 mb-1 pt-1'
            : `print-business-header--bill ${isB7 ? 'pb-0.5 mb-0.5 pt-[2px] overflow-visible' : isA5Bill ? 'pb-1 mb-0.5 pt-[2px] overflow-visible' : 'pb-1 mb-0.5 pt-[2px] overflow-visible'}`
        } text-center border-b border-black mt-0 ${className}`}
      >
        {showShortLabel && (
          <div
            className={`print-business-short-name font-black text-slate-950 dark:text-slate-950 print:text-black break-words overflow-visible m-0 px-0 pb-0 ${
              isCompactHeader ? 'leading-[1.24] pt-[2px]' : isA5Bill ? 'leading-[1.28] pt-[3px]' : 'leading-[1.26] pt-[2px]'
            } ${shortClass}`}
          >
            {renderWithHindiTextBoost(shortLabel, boostHindi)}
          </div>
        )}

        {englishName && (
          <h1
            className={`font-black tracking-wide text-slate-950 dark:text-slate-950 print:text-black m-0 p-0 break-words overflow-visible ${
              isCompactHeader
                ? 'leading-[1.12] mt-0'
                : `${isA5Bill ? 'leading-[1.18] pt-[1px]' : 'leading-[1.12]'} ${showShortLabel ? 'mt-0.5' : 'mt-0'}`
            } ${englishClass}`}
          >
            {renderWithHindiTextBoost(englishName, boostHindi)}
          </h1>
        )}

        {hindiName && (
          <div
            className={`font-bold tracking-wide font-devanagari text-slate-900 dark:text-slate-900 print:text-black m-0 p-0 break-words ${
              isCompactHeader ? 'leading-[1.15] mt-0' : 'leading-tight mt-0.5'
            } ${hindiClass}`}
          >
            {hindiName}
          </div>
        )}

        {addressLine && (
          <div
            className={`print-business-header-address ${addressBaseToneClass} break-words m-0 p-0 ${
              isCompactHeader ? 'leading-[1.18] mt-0' : 'leading-snug mt-0.5'
            } ${addressClass}`.trim()}
          >
            {renderWithHindiTextBoost(addressLine, boostHindi)}
          </div>
        )}

        <CompanyContactsHeader
          profile={profile}
          align="center"
          className={
            isCompactHeader
              ? 'mt-0 w-full gap-x-1 gap-y-0 leading-[1.18]'
              : ledgerHeaderReadableSize
              ? 'mt-0.5 w-full gap-x-2 text-[12px] sm:text-[13px] print:text-[13px]'
              : 'mt-0.5 w-full'
          }
          itemClassName={contactClass}
        />
      </div>
    );
  }

  return (
    <div
      className={`print-business-header print-business-header--ledger flex items-center justify-between border-b border-black mt-0 pt-0 gap-4 sm:gap-5 pb-1.5 mb-1 ${className}`}
    >
      {/* LEFT SIDE: Logo (if present) + Short Code + English Name + Hindi Name */}
      <div className="print-business-header-left flex items-center min-w-0 flex-1 text-left m-0 p-0 gap-2.5 sm:gap-3">
        {logoSrc && (
          <img
            src={logoSrc}
            alt={shortLabel || englishName || 'Company Logo'}
            className={`block shrink-0 object-contain rounded-full m-0 ${ledgerLogoSizeClass}`}
          />
        )}
        <div className="print-business-header-text min-w-0 flex-1 text-left m-0 p-0">
          {showShortLabel && (
            <div className={`font-black text-black leading-none m-0 p-0 ${shortClass}`}>
              {shortLabel}
            </div>
          )}

          {englishName && (
            <h1
              className={`font-black tracking-wide text-black leading-[1.15] m-0 p-0 break-words ${
                showShortLabel ? 'mt-0.5' : 'mt-0'
              } ${englishClass}`}
            >
              {englishName}
            </h1>
          )}

          {hindiName && (
            <div
              className={`font-bold tracking-wide font-devanagari text-black leading-tight m-0 p-0 mt-0.5 break-words ${hindiClass}`}
            >
              {hindiName}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT SIDE: Complete Address + Contact Details */}
      <div className="print-business-header-right shrink-0 text-right flex flex-col items-end justify-center min-w-0 m-0 p-0 max-w-[48%]">
        {addressLine && (
          <div className={`font-semibold text-black leading-snug text-right break-words m-0 p-0 w-full ${addressClass}`}>
            {addressLine}
          </div>
        )}

        <CompanyContactsHeader
          profile={profile}
          align="right"
          className="mt-0.5 w-full"
          itemClassName={contactClass}
        />
      </div>
    </div>
  );
};

