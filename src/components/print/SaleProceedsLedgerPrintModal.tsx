import React, { useEffect, useState } from 'react';
import {
  CompanyProfile,
  Customer,
  LedgerEntry,
  SaleProceeds,
} from '../../types';
import { db } from '../../services/db';
import { Building2, Loader2, Printer, X } from 'lucide-react';
import { BillShareButtons } from '../common/BillShareButtons';
import { PrintBusinessHeader } from '../common/PrintBusinessHeader';
import { formatCompanySignature, formatDate } from '../../utils/formatters';
import { applyPrintPageSize, clearPrintPageSize, triggerPrint } from '../../utils/pdfAndShareEngine';
import {
  formatSaleProceedShortParticulars,
  sanitizeOpeningBalanceLabel,
  stripLedgerCrateInOut,
} from '../../utils/shortPrintUtils';
import { renderWithHindiTextBoost } from '../../utils/hindiTextHelper';

export type SaleProceedsLedgerPrintFormat = 'a5' | 'a5-short' | 'a4' | 'a4-short';

const SALE_PROCEEDS_FORMAT_OPTIONS: Array<{
  key: SaleProceedsLedgerPrintFormat;
  label: string;
  paperSize: 'a5' | 'a4';
}> = [
  { key: 'a5', label: 'A5 Long ST', paperSize: 'a5' },
  { key: 'a5-short', label: 'A5 Short ST', paperSize: 'a5' },
  { key: 'a4', label: 'A4 Long ST', paperSize: 'a4' },
  { key: 'a4-short', label: 'A4 Short ST', paperSize: 'a4' },
];

export interface SaleProceedsLedgerPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedCustomer: Customer | null;
  resolvedPrintCustomer: Partial<Customer> | null;
  selectedProfileId: string;
  onProfileChange?: (profileId: string) => void;
  ledger: {
    entries: LedgerEntry[];
    closingBalance: number;
    totalDebit: number;
    totalCredit: number;
  };
  printedDateLabel: string;
  crateSummary: {
    balanceCrate: number;
    typeBalances: Array<{
      crateName: string;
      issued: number;
      returned: number;
      balance: number;
    }>;
  };
  totalQty: number;
  saleProceedsMap: Map<string, SaleProceeds>;
}

const PREVIEW_CANVAS_CLASS: Record<SaleProceedsLedgerPrintFormat, string> = {
  a5: 'sp-ledger-uniform-font max-w-[559px] w-full mx-auto pt-1 px-2.5 pb-1.5',
  'a5-short': 'sp-ledger-uniform-font max-w-[559px] w-full mx-auto pt-1 px-2.5 pb-1.5',
  a4: 'sp-ledger-uniform-font max-w-[760px] w-full mx-auto pt-1.5 print:pt-1 px-3 pb-2',
  'a4-short': 'sp-ledger-uniform-font max-w-[760px] w-full mx-auto pt-1.5 print:pt-1 px-3 pb-2',
};

export const SaleProceedsLedgerPrintModal: React.FC<SaleProceedsLedgerPrintModalProps> = ({
  isOpen,
  onClose,
  selectedCustomer,
  resolvedPrintCustomer,
  selectedProfileId,
  onProfileChange,
  ledger,
  printedDateLabel,
  crateSummary,
  totalQty,
  saleProceedsMap,
}) => {
  const profiles = db.getCompanyProfiles();
  const defaultProfile = db.getDefaultProfile() || profiles[0];

  const [localProfileId, setLocalProfileId] = useState<string>(
    selectedProfileId || defaultProfile?.id || profiles[0]?.id || ''
  );
  // Always default to A4 when Print Preview opens
  const [selectedFormat, setSelectedFormat] = useState<SaleProceedsLedgerPrintFormat>('a4');
  const [isPrinting, setIsPrinting] = useState(false);
  const isPrintingRef = React.useRef(false);

  useEffect(() => {
    if (selectedProfileId) {
      setLocalProfileId(selectedProfileId);
    }
  }, [selectedProfileId]);

  useEffect(() => {
    if (isOpen) {
      setSelectedFormat('a4');
      isPrintingRef.current = false;
      setIsPrinting(false);
    }
  }, [isOpen]);

  const activeProfileId =
    localProfileId || selectedProfileId || defaultProfile?.id || profiles[0]?.id || '';
  const currentProfile: CompanyProfile =
    profiles.find((p) => p.id === activeProfileId) || defaultProfile || profiles[0];

  const activeOption =
    SALE_PROCEEDS_FORMAT_OPTIONS.find((opt) => opt.key === selectedFormat) ||
    SALE_PROCEEDS_FORMAT_OPTIONS[2];
  const paperSize: 'a5' | 'a4' = activeOption.paperSize;
  const isShortFormat = selectedFormat === 'a5-short' || selectedFormat === 'a4-short';
  const statementHeading = isShortFormat ? 'Short Statement' : 'Long Statement';
  const isA5Paper = paperSize === 'a5';

  useEffect(() => {
    if (!isOpen) return;

    applyPrintPageSize(paperSize, 'sale-proceeds-preview-print-area', selectedFormat);

    const handleBeforePrint = () => {
      applyPrintPageSize(paperSize, 'sale-proceeds-preview-print-area', selectedFormat);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (!isPrintingRef.current) {
          applyPrintPageSize(paperSize, 'sale-proceeds-preview-print-area', selectedFormat);
          isPrintingRef.current = true;
          setIsPrinting(true);
          triggerPrint(paperSize, 'sale-proceeds-preview-print-area')
            .catch((err) => console.error('Sale proceeds ledger print failed:', err))
            .finally(() => {
              isPrintingRef.current = false;
              setIsPrinting(false);
            });
        }
      }
    };

    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, selectedFormat, paperSize]);

  useEffect(() => {
    if (!isOpen) {
      clearPrintPageSize('sale-proceeds-preview-print-area');
      return;
    }
    return () => {
      clearPrintPageSize('sale-proceeds-preview-print-area');
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const findSaleProceedsForEntry = (entry: LedgerEntry): SaleProceeds | undefined => {
    let sp: SaleProceeds | undefined;
    if (entry.referenceId) sp = saleProceedsMap.get(entry.referenceId);
    if (!sp && entry.id) sp = saleProceedsMap.get(entry.id);
    if (!sp && entry.referenceNo) sp = saleProceedsMap.get(entry.referenceNo.trim().toLowerCase());
    if (!sp && entry.particulars) sp = saleProceedsMap.get(entry.particulars.trim().toLowerCase());
    return sp;
  };

  const getEntryQty = (entry: LedgerEntry, sp?: SaleProceeds): number => {
    if (sp?.items && sp.items.length > 0) {
      return Math.round(sp.items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0) * 1000) / 1000;
    }
    return sp?.quantity ?? entry.subDetails?.qty ?? 0;
  };

  const handleProfileSelect = (nextId: string) => {
    setLocalProfileId(nextId);
    onProfileChange?.(nextId);
  };

  const handleFormatSelect = (
    formatKey: SaleProceedsLedgerPrintFormat,
    nextPaperSize: 'a5' | 'a4'
  ) => {
    setSelectedFormat(formatKey);
    applyPrintPageSize(nextPaperSize, 'sale-proceeds-preview-print-area', formatKey);
  };

  const handlePrint = async () => {
    if (isPrintingRef.current) return;
    try {
      isPrintingRef.current = true;
      setIsPrinting(true);
      applyPrintPageSize(paperSize, 'sale-proceeds-preview-print-area', selectedFormat);
      await triggerPrint(paperSize, 'sale-proceeds-preview-print-area');
    } catch (err) {
      console.error('Sale proceeds ledger print failed:', err);
    } finally {
      isPrintingRef.current = false;
      setIsPrinting(false);
    }
  };

  const customerFilePart = selectedCustomer
    ? `${selectedCustomer.name.replace(/\s+/g, '_')}_`
    : resolvedPrintCustomer?.name
    ? `${resolvedPrintCustomer.name.replace(/\s+/g, '_')}_`
    : '';
  const safeFilename = `Sale_Proceeds_Ledger_${customerFilePart}${printedDateLabel.replace(
    /[^a-zA-Z0-9-]+/g,
    '_'
  )}_${selectedFormat.toUpperCase()}`;
  const documentTitle = selectedCustomer
    ? `Sale Proceeds Ledger — ${selectedCustomer.name} (${activeOption.label})`
    : `Sale Proceeds Ledger Statement (${activeOption.label})`;
  const summaryText = `Account: Sale Proceeds Ledger${
    selectedCustomer
      ? `\nCustomer: ${selectedCustomer.name}`
      : resolvedPrintCustomer?.name
      ? `\nCustomer: ${resolvedPrintCustomer.name}`
      : ''
  }\nDate: ${printedDateLabel}\nTotal Debit: ₹${ledger.totalDebit.toLocaleString(
    'en-IN'
  )}\nTotal Credit: ₹${ledger.totalCredit.toLocaleString(
    'en-IN'
  )}\nClosing Balance: ₹${ledger.closingBalance.toLocaleString('en-IN')}`;

  const itemChunkLimit = isA5Paper ? 18 : 24;
  const itemChunkSize = isA5Paper ? 16 : 22;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-2 sm:p-4 md:p-6 backdrop-blur-xs overflow-hidden no-print">
      <div className="flex flex-col w-full max-w-4xl max-h-[90vh] max-h-[90dvh] rounded-xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Controls Bar */}
        <div className="shrink-0 flex flex-wrap items-center justify-between border-b border-slate-200 px-4 sm:px-6 py-2.5 sm:py-3 no-print bg-slate-50 dark:border-slate-800 dark:bg-slate-800/80 gap-2 sm:gap-3 z-10">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
              Sale Proceeds Ledger Print Preview
            </span>
            <div className="flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={activeProfileId}
                onChange={(e) => handleProfileSelect(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800 outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.shortName || p.shortCode ? `(${p.shortName || p.shortCode})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div
              className="flex flex-wrap items-center gap-1 text-xs"
              role="group"
              aria-label="Sale Proceeds Ledger Print Format"
            >
              {SALE_PROCEEDS_FORMAT_OPTIONS.map((opt) => {
                const isSelected = selectedFormat === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleFormatSelect(opt.key, opt.paperSize)}
                    className={`px-2.5 py-1 rounded text-[11px] sm:text-xs cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-2xs font-bold'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 font-semibold'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <BillShareButtons
              elementId="sale-proceeds-preview-print-area"
              filename={safeFilename}
              customerMobile={resolvedPrintCustomer?.mobile || selectedCustomer?.mobile}
              title={documentTitle}
              summaryText={summaryText}
              defaultPaperSize={paperSize}
              directPdfDownload
            />
            <button
              type="button"
              disabled={isPrinting}
              onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 shadow-xs cursor-pointer disabled:opacity-60"
            >
              {isPrinting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Printer className="h-3.5 w-3.5" />
              )}{' '}
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 cursor-pointer"
              title="Close Print Preview"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Printable Sale Proceeds Ledger Preview Canvas */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto p-3 sm:p-6 flex justify-center items-start bg-slate-100 dark:bg-slate-950">
          <div
            key={selectedFormat}
            id="sale-proceeds-preview-print-area"
            data-theme-isolated="true"
            data-dynamic-page-numbers="true"
            data-paper-size={paperSize}
            data-ledger-format={selectedFormat}
            className={`bg-white text-black print-bill-canvas shadow-sm border border-slate-200 print:shadow-none print:border-0 ${PREVIEW_CANVAS_CLASS[selectedFormat]}`}
            style={{ fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif" }}
          >
            {/* Header Layout: Centered Company Header, Statement Type Heading, then Customer on Left & ACCOUNT DETAILS on Right */}
            <div className="pb-1.5 mb-1">
              <PrintBusinessHeader
                profile={currentProfile}
                variant="ledger-centered"
                ledgerHeaderReadableSize
                paperSize={paperSize}
                boostHindi
              />
              <div className="sp-statement-type-heading text-center text-[13.5px] font-extrabold tracking-wide text-black pt-1 pb-0.5 leading-tight">
                {statementHeading}
              </div>
              <div className="flex justify-between items-end gap-4 pt-0.5">
                {/* Top-Left: M/s: Customer Name or ALL CUSTOMERS */}
                <div className="max-w-[65%] min-w-0">
                  {resolvedPrintCustomer ? (
                    <div className="sp-ledger-party-name text-[17px] font-extrabold text-black uppercase tracking-tight leading-tight break-words">
                      M/s: {renderWithHindiTextBoost(resolvedPrintCustomer.name || 'Customer')}
                    </div>
                  ) : (
                    <div className="sp-ledger-party-name text-[17px] font-extrabold text-black uppercase tracking-tight leading-tight">
                      ALL CUSTOMERS
                    </div>
                  )}
                </div>

                {/* Top-Right: ACCOUNT DETAILS & Date Range */}
                <div className="text-right shrink-0">
                  <div className="sp-ledger-account-heading text-[16px] font-black uppercase tracking-wider text-black leading-tight">
                    ACCOUNT DETAILS
                  </div>
                  <div className="sp-ledger-date-range text-[13px] font-bold text-black mt-0.5 tabular-nums">
                    <span>{printedDateLabel}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Sale Proceeds Ledger Table (Short vs Detailed) */}
            {isShortFormat ? (
              <div className="w-full overflow-visible">
                <table className="sp-short-table w-full table-fixed box-border text-left text-[13px] border-collapse bg-white text-black">
                  <colgroup>
                    <col style={{ width: isA5Paper ? '16%' : '94px' }} />
                    <col style={isA5Paper ? { width: '41%' } : undefined} />
                    <col style={{ width: isA5Paper ? '13.5%' : '104px' }} />
                    <col style={{ width: isA5Paper ? '13.5%' : '104px' }} />
                    <col style={{ width: isA5Paper ? '16%' : '116px' }} />
                  </colgroup>
                  <thead>
                    <tr className="sp-short-col-header border-t border-b border-black bg-white text-[13.5px] font-extrabold uppercase tracking-wider text-black">
                      <th className="py-2 px-2 text-left whitespace-nowrap box-border">DATE</th>
                      <th className="py-2 px-2.5 text-left box-border">PARTICULARS</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap box-border">DEBIT</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap box-border">CREDIT</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap box-border">BALANCE</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white text-black">
                    {ledger.entries.length === 0 ? (
                      <tr className="bg-white">
                        <td colSpan={5} className="py-6 text-center text-[13px] font-bold text-black">
                          No transactions found in this period.
                        </td>
                      </tr>
                    ) : (
                      ledger.entries.map((entry, idx) => {
                        const isOb = entry.referenceType === 'Opening Balance';
                        const sp = findSaleProceedsForEntry(entry);
                        const qty = getEntryQty(entry, sp);
                        const shortInfo = formatSaleProceedShortParticulars(entry, sp, qty);
                        const cleanPrimaryRef = stripLedgerCrateInOut(shortInfo.primaryRef);
                        const cleanAccountRef = stripLedgerCrateInOut(shortInfo.accountRef);

                        const debitVal =
                          entry.debit !== null && entry.debit !== undefined && entry.debit > 0
                            ? Number(entry.debit).toFixed(2)
                            : '';
                        const creditVal =
                          entry.credit !== null && entry.credit !== undefined && entry.credit > 0
                            ? Number(entry.credit).toFixed(2)
                            : '';
                        const balanceVal =
                          entry.balance < 0
                            ? `(${Math.abs(entry.balance).toFixed(2)})`
                            : Number(entry.balance).toFixed(2);
                        const isShaded = idx % 2 === 0;

                        return (
                          <tr
                            key={`sp-prev-short-${entry.id}`}
                            className={`ledger-tx-row ${
                              isShaded ? 'sp-zebra-even bg-[#eaedf1]' : 'sp-zebra-odd bg-white'
                            }`}
                          >
                            <td className="py-1.5 px-2 text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {formatDate(entry.date)}
                            </td>
                            <td className="py-1.5 px-2.5 text-[13px] font-bold text-black align-top box-border overflow-hidden">
                              {isOb ? (
                                <span className="font-bold text-[13px] text-black uppercase break-words">
                                  {renderWithHindiTextBoost(cleanPrimaryRef || 'Opening Balance')}
                                </span>
                              ) : (
                                <div className="sp-tx-header flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-0.5 text-[13px] font-bold leading-snug text-black max-w-full min-w-0">
                                  <div className="flex flex-wrap items-baseline gap-1.5 min-w-0">
                                    <span className="sp-tx-ref font-bold text-black min-w-0 break-words">
                                      {renderWithHindiTextBoost(cleanPrimaryRef)}
                                    </span>
                                    {!resolvedPrintCustomer && (sp?.customerName || entry.customerName) && (
                                      <span className="font-bold text-black break-words">
                                        ({renderWithHindiTextBoost(sp?.customerName || entry.customerName)})
                                      </span>
                                    )}
                                  </div>
                                  {(cleanAccountRef || shortInfo.qty > 0) && (
                                    <div className="sp-tx-meta flex items-baseline gap-2.5 shrink-0 ml-auto font-bold text-black tabular-nums">
                                      {cleanAccountRef && (
                                        <span className="uppercase font-bold whitespace-nowrap">
                                          {renderWithHindiTextBoost(cleanAccountRef)}
                                        </span>
                                      )}
                                      {shortInfo.qty > 0 && (
                                        <span className="font-bold whitespace-nowrap">
                                          Qty:{shortInfo.qty}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {debitVal}
                            </td>
                            <td className="py-1.5 px-2 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {creditVal}
                            </td>
                            <td className="py-1.5 px-2 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {balanceVal}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="sp-short-total-row border-t border-black text-[13.5px] bg-white text-black">
                      <td
                        colSpan={2}
                        className="pt-1.5 pb-0.5 px-2 text-left text-[13.5px] font-extrabold text-black align-top box-border"
                      >
                        <div>Crate Balance: {crateSummary.balanceCrate}</div>
                      </td>
                      <td className="pt-1.5 pb-0.5 px-2 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap tabular-nums align-top box-border overflow-hidden">
                        {ledger.totalDebit > 0 ? Number(ledger.totalDebit).toFixed(2) : ''}
                      </td>
                      <td className="pt-1.5 pb-0.5 px-2 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap tabular-nums align-top box-border overflow-hidden">
                        {ledger.totalCredit > 0 ? Number(ledger.totalCredit).toFixed(2) : ''}
                      </td>
                      <td className="pt-1.5 pb-0.5 px-2 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap align-top box-border overflow-hidden">
                        &nbsp;
                      </td>
                    </tr>
                    <tr className="sp-short-closing-row bg-white text-black">
                      <td
                        colSpan={2}
                        className="py-1 px-2 text-left text-[13.5px] font-extrabold text-black align-top box-border"
                      >
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                          <span>= {crateSummary.balanceCrate}</span>
                          {totalQty > 0 && <span>Total Qty: {totalQty}</span>}
                        </div>
                      </td>
                      <td
                        colSpan={3}
                        className="sp-short-closing-cell border-t border-black py-1.5 px-2 align-top box-border"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                          <span className="sp-closing-label text-[14.5px] font-extrabold uppercase tracking-wide text-black whitespace-nowrap">
                            CLOSING BALANCE :
                          </span>
                          <span className="sp-closing-value text-[16px] font-black text-black whitespace-nowrap ml-auto tabular-nums">
                            {Math.abs(ledger.closingBalance).toFixed(2)}{' '}
                            {ledger.closingBalance < 0
                              ? 'Dr'
                              : ledger.closingBalance > 0
                              ? 'Cr'
                              : ''}
                          </span>
                        </div>
                      </td>
                    </tr>
                    <tr className="ledger-closing-meta-row bg-white text-black">
                      <td colSpan={5} className="ledger-closing-meta-cell px-2 pt-2 pb-1 bg-white text-black">
                        <div className="flex justify-between items-end text-[10.5px] bg-white text-black">
                          <div className="text-[10.5px] font-medium text-black">
                            Software Developed By:{' '}
                            {renderWithHindiTextBoost(
                              currentProfile.softwareDevelopedBy ||
                                defaultProfile.softwareDevelopedBy ||
                                'Klyia Technology'
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-[10.5px] font-bold uppercase text-black">
                              {renderWithHindiTextBoost(formatCompanySignature(currentProfile))}
                            </div>
                            <div className="text-[9.5px] uppercase tracking-wider text-black mt-3">
                              AUTHORISED SIGNATURE
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <div className="w-full overflow-visible">
                <table className="ledger-ref-table sp-detailed-ref-table w-full table-fixed box-border text-left text-[13px] border-collapse bg-white text-black">
                  <colgroup>
                    <col style={{ width: isA5Paper ? '16%' : '94px' }} />
                    <col style={isA5Paper ? { width: '41%' } : undefined} />
                    <col style={{ width: isA5Paper ? '13.5%' : '104px' }} />
                    <col style={{ width: isA5Paper ? '13.5%' : '104px' }} />
                    <col style={{ width: isA5Paper ? '16%' : '116px' }} />
                  </colgroup>
                  <thead>
                    <tr className="border-t border-b border-black bg-white text-[13.5px] font-extrabold uppercase tracking-wider text-black">
                      <th className="py-2 px-2 text-left border-r border-black/35 whitespace-nowrap box-border">
                        DATE
                      </th>
                      <th className="py-2 px-2.5 text-left border-r border-black/35 box-border">
                        PARTICULARS
                      </th>
                      <th className="py-2 px-2 text-right border-r border-black/35 whitespace-nowrap box-border">
                        DEBIT
                      </th>
                      <th className="py-2 px-2 text-right border-r border-black/35 whitespace-nowrap box-border">
                        CREDIT
                      </th>
                      <th className="py-2 px-2 text-right whitespace-nowrap box-border">BALANCE</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white text-black">
                    {ledger.entries.length === 0 ? (
                      <tr className="border-b border-black/35">
                        <td colSpan={5} className="py-8 text-center text-[13px] font-bold text-black">
                          No transactions found in this period.
                        </td>
                      </tr>
                    ) : (
                      ledger.entries.map((entry) => {
                        const isOb = entry.referenceType === 'Opening Balance';
                        const sp = findSaleProceedsForEntry(entry);
                        const qty = getEntryQty(entry, sp);
                        const shortInfo = formatSaleProceedShortParticulars(entry, sp, qty);
                        const cleanPrimaryRef = stripLedgerCrateInOut(shortInfo.primaryRef);
                        const cleanAccountRef = stripLedgerCrateInOut(shortInfo.accountRef);
                        const topWeight = sp?.weight !== undefined && sp.weight !== null ? sp.weight : sp?.kg;

                        const rawItems: Array<{
                          name: string;
                          qty: number;
                          unit: string;
                          weight?: number;
                          rate: number;
                          amount: number;
                        }> = [];

                        if (sp?.items && sp.items.length > 0) {
                          for (const it of sp.items) {
                            rawItems.push({
                              name: it.fruitName,
                              qty: it.quantity,
                              unit: it.unit || 'Box',
                              weight:
                                it.weight ??
                                it.kg ??
                                (sp.items.length === 1 && topWeight ? topWeight : undefined),
                              rate: it.rate,
                              amount: it.amount,
                            });
                          }
                        } else if (entry.subDetails?.items && entry.subDetails.items.length > 0) {
                          for (const it of entry.subDetails.items) {
                            rawItems.push({
                              name: it.name,
                              qty: it.qty,
                              unit: it.unit || 'Box',
                              weight:
                                entry.subDetails.items.length === 1 && topWeight ? topWeight : undefined,
                              rate: it.rate,
                              amount: it.amount,
                            });
                          }
                        }

                        const txQty =
                          rawItems.length > 0
                            ? Math.round(
                                rawItems.reduce((s, it) => s + (Number(it.qty) || 0), 0) * 1000
                              ) / 1000
                            : sp
                            ? sp.quantity
                            : entry.subDetails?.qty || 0;

                        const txExpenses =
                          sp?.expenses && sp.expenses.length > 0
                            ? sp.expenses
                            : entry.subDetails?.expenses || [];

                        const totalExpenseSum =
                          sp?.totalExpense ??
                          txExpenses.reduce((s: number, e: any) => s + (Number(e.amount) || 0), 0);

                        const debitVal =
                          entry.debit !== null && entry.debit !== undefined && entry.debit > 0
                            ? Number(entry.debit).toFixed(2)
                            : '';
                        const creditVal =
                          entry.credit !== null && entry.credit !== undefined && entry.credit > 0
                            ? Number(entry.credit).toFixed(2)
                            : '';
                        const balanceVal =
                          entry.balance < 0
                            ? `(${Math.abs(entry.balance).toFixed(2)})`
                            : Number(entry.balance).toFixed(2);
                        const cleanObLabel =
                          stripLedgerCrateInOut(sanitizeOpeningBalanceLabel(entry.particulars)) ||
                          'Opening Balance';

                        const itemChunks: typeof rawItems[] =
                          rawItems.length > itemChunkLimit
                            ? Array.from(
                                { length: Math.ceil(rawItems.length / itemChunkSize) },
                                (_, cIdx) =>
                                  rawItems.slice(cIdx * itemChunkSize, (cIdx + 1) * itemChunkSize)
                              )
                            : [rawItems];

                        return (
                          <React.Fragment key={`sp-prev-full-grp-${entry.id}`}>
                            {itemChunks.map((chunkItems, chunkIdx) => {
                              const isFirstChunk = chunkIdx === 0;
                              const isLastChunk = chunkIdx === itemChunks.length - 1;
                              return (
                                <tr
                                  key={`sp-prev-full-${entry.id}${
                                    itemChunks.length > 1 ? `-c${chunkIdx}` : ''
                                  }`}
                                  className="ledger-tx-row border-b border-black/35"
                                >
                                  {/* DATE */}
                                  <td className="py-1.5 px-2 text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums border-r border-black/35 box-border overflow-hidden">
                                    {isFirstChunk ? formatDate(entry.date) : ''}
                                  </td>

                                  {/* PARTICULARS */}
                                  <td className="py-1.5 px-2.5 text-[13px] font-bold text-black align-top border-r border-black/35 box-border overflow-hidden">
                                    {isOb ? (
                                      <div className="ledger-tx-block font-bold text-[13px] text-black uppercase break-words">
                                        {renderWithHindiTextBoost(cleanObLabel)}
                                      </div>
                                    ) : (
                                      <div className="ledger-tx-block space-y-0.5 max-w-full min-w-0">
                                        {/* Line 1: Transaction number on Left, Account Ref / Qty on Right */}
                                        <div className="sp-tx-header flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-0.5 text-[13px] font-bold leading-snug text-black max-w-full min-w-0">
                                          <div className="flex flex-wrap items-baseline gap-1.5 min-w-0">
                                            <span className="sp-tx-ref font-bold text-black min-w-0 break-words">
                                              {renderWithHindiTextBoost(cleanPrimaryRef)}
                                              {!isFirstChunk ? ' (contd.)' : ''}
                                            </span>
                                            {isFirstChunk &&
                                              sp?.challanDate &&
                                              sp.challanDate !== sp.date && (
                                                <span className="text-[13px] font-bold text-black">
                                                  Challan Dt: {formatDate(sp.challanDate)}
                                                </span>
                                              )}
                                            {isFirstChunk &&
                                              !resolvedPrintCustomer &&
                                              (sp?.customerName || entry.customerName) && (
                                                <span className="text-[13px] font-bold text-black break-words">
                                                  ({renderWithHindiTextBoost(sp?.customerName || entry.customerName)})
                                                </span>
                                              )}
                                          </div>
                                          <div className="flex items-baseline gap-2.5 shrink-0 ml-auto font-bold text-black tabular-nums">
                                            {cleanAccountRef && (
                                              <span className="uppercase font-bold whitespace-nowrap">
                                                {renderWithHindiTextBoost(cleanAccountRef)}
                                              </span>
                                            )}
                                            {isFirstChunk && txQty > 0 && (
                                              <span className="font-bold whitespace-nowrap">
                                                Qty:{txQty}
                                              </span>
                                            )}
                                          </div>
                                        </div>

                                        {/* Item details: Name on Left, Qty Unit [Weight] / Rate = Amount on Right */}
                                        {chunkItems.length > 0 ? (
                                          <div className="space-y-0.5 text-black max-w-full min-w-0">
                                            {chunkItems.map((it, iIdx) => {
                                              const itRate = Number(it.rate ?? 0);
                                              const itAmount = Number(
                                                it.amount ?? it.qty * itRate
                                              );

                                              return (
                                                <div
                                                  key={iIdx}
                                                  className="sp-detail-line flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[13px] font-bold leading-snug text-black max-w-full min-w-0"
                                                >
                                                  <span className="font-bold text-black uppercase min-w-0 break-words">
                                                    {renderWithHindiTextBoost(it.name || 'Item')}
                                                  </span>
                                                  <span className="font-bold text-black text-right ml-auto max-w-full whitespace-normal tabular-nums">
                                                    <span className="whitespace-nowrap sp-qty-nowrap">
                                                      {it.qty} {renderWithHindiTextBoost(it.unit)}
                                                    </span>
                                                    {it.weight && Number(it.weight) > 0 ? (
                                                      <span className="whitespace-nowrap">{` ${it.weight}kg`}</span>
                                                    ) : null}
                                                    <span className="whitespace-nowrap">{` / ${Number(
                                                      itRate.toFixed(2)
                                                    )}`}</span>
                                                    {itAmount > 0 ? (
                                                      <span className="whitespace-nowrap">{` = ${Number(
                                                        itAmount.toFixed(2)
                                                      )}`}</span>
                                                    ) : null}
                                                  </span>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        ) : isFirstChunk &&
                                          sp &&
                                          (sp.quantity > 0 || sp.rate > 0) ? (
                                          <div className="sp-detail-line flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[13px] font-bold text-black tabular-nums max-w-full min-w-0">
                                            <span>&nbsp;</span>
                                            <span className="text-right ml-auto max-w-full whitespace-normal">
                                              <span className="whitespace-nowrap sp-qty-nowrap">
                                                {sp.quantity} {renderWithHindiTextBoost(sp.unit || 'Crate')}
                                              </span>
                                              {topWeight ? (
                                                <span className="whitespace-nowrap">{` ${topWeight}kg`}</span>
                                              ) : null}
                                              {sp.rate ? (
                                                <span className="whitespace-nowrap">{` / ${sp.rate}`}</span>
                                              ) : null}
                                              {sp.amount ? (
                                                <span className="whitespace-nowrap">{` = ${Number(
                                                  Number(sp.amount).toFixed(2)
                                                )}`}</span>
                                              ) : null}
                                            </span>
                                          </div>
                                        ) : null}

                                        {/* Expenses Breakdown: attached to the transaction's final chunk */}
                                        {isLastChunk && txExpenses.length > 0 && (
                                          <div className="sp-expense-line flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[13px] font-bold leading-snug text-black max-w-full min-w-0">
                                            <span className="min-w-0 break-words">
                                              {txExpenses.map((e, eIdx) => (
                                                <React.Fragment key={eIdx}>
                                                  {eIdx > 0 ? '  ' : ''}
                                                  {renderWithHindiTextBoost(e.name)}{' '}
                                                  {Number(Number(e.amount).toFixed(2))}
                                                </React.Fragment>
                                              ))}
                                            </span>
                                            {totalExpenseSum > 0 && (
                                              <span className="font-bold shrink-0 ml-auto tabular-nums">
                                                {Number(totalExpenseSum.toFixed(2))}
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </td>

                                  {/* DEBIT */}
                                  <td className="py-1.5 px-2 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums border-r border-black/35 box-border overflow-hidden">
                                    {isLastChunk ? debitVal : ''}
                                  </td>

                                  {/* CREDIT */}
                                  <td className="py-1.5 px-2 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums border-r border-black/35 box-border overflow-hidden">
                                    {isLastChunk ? creditVal : ''}
                                  </td>

                                  {/* BALANCE */}
                                  <td className="py-1.5 px-2 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                                    {isLastChunk ? balanceVal : ''}
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot>
                    {/* Total Row with Crate Balance on Left and Debit/Credit Totals aligned under columns */}
                    <tr className="border-t border-b border-black text-[13.5px] bg-white text-black">
                      <td
                        colSpan={2}
                        className="py-1.5 px-2 text-left text-[13.5px] font-extrabold text-black border-r border-black/35 align-top box-border"
                      >
                        <div>Crate Balance: {crateSummary.balanceCrate}</div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                          <span>= {crateSummary.balanceCrate}</span>
                          {totalQty > 0 && <span>Total Qty: {totalQty}</span>}
                        </div>
                      </td>
                      <td className="py-1.5 px-2 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap tabular-nums border-r border-black/35 align-top box-border overflow-hidden">
                        {ledger.totalDebit > 0 ? Number(ledger.totalDebit).toFixed(2) : ''}
                      </td>
                      <td className="py-1.5 px-2 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap tabular-nums border-r border-black/35 align-top box-border overflow-hidden">
                        {ledger.totalCredit > 0 ? Number(ledger.totalCredit).toFixed(2) : ''}
                      </td>
                      <td className="py-1.5 px-2 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap align-top box-border overflow-hidden">
                        &nbsp;
                      </td>
                    </tr>

                    {/* Closing Balance & Signature grouped inside tfoot so the entire closing section appears on the final page together */}
                    <tr className="ledger-closing-meta-row bg-white text-black">
                      <td colSpan={5} className="ledger-closing-meta-cell p-0 bg-white text-black">
                        <div className="pt-2 pb-1 px-2 flex flex-wrap justify-end items-baseline gap-x-4 gap-y-0.5 bg-white text-black">
                          <span className="sp-closing-label text-[14.5px] font-extrabold uppercase tracking-wide text-black whitespace-nowrap">
                            CLOSING BALANCE :
                          </span>
                          <span className="sp-closing-value text-[16px] font-black text-black whitespace-nowrap tabular-nums">
                            {Math.abs(ledger.closingBalance).toFixed(2)}{' '}
                            {ledger.closingBalance < 0
                              ? 'Dr'
                              : ledger.closingBalance > 0
                              ? 'Cr'
                              : ''}
                          </span>
                        </div>
                        <div className="px-2 pt-2 pb-1 flex justify-between items-end text-[10.5px] bg-white text-black">
                          <div className="text-[10.5px] font-medium text-black">
                            Software Developed By:{' '}
                            {renderWithHindiTextBoost(
                              currentProfile.softwareDevelopedBy ||
                                defaultProfile.softwareDevelopedBy ||
                                'Klyia Technology'
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-[10.5px] font-bold uppercase text-black">
                              {renderWithHindiTextBoost(formatCompanySignature(currentProfile))}
                            </div>
                            <div className="text-[9.5px] uppercase tracking-wider text-black mt-3">
                              AUTHORISED SIGNATURE
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {/* Dynamic Page Footer */}
            <div
              data-sp-page-footer="true"
              className="sp-page-footer mt-2 pt-1 border-t border-slate-300 flex justify-between items-center text-[10.5px] font-medium text-black bg-white"
            >
              <span>{renderWithHindiTextBoost(currentProfile.name || defaultProfile.name)}</span>
              <span data-sp-page-number="true"></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
