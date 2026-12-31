import React, { useEffect, useState } from 'react';
import {
  CashSale,
  CompanyProfile,
  CreditSale,
  Customer,
  LedgerEntry,
  Receipt,
  SaleProceeds,
} from '../../types';
import { db } from '../../services/db';
import { Building2, Eye, EyeOff, Loader2, Printer, X } from 'lucide-react';
import { BillShareButtons } from '../common/BillShareButtons';
import { PrintBusinessHeader } from '../common/PrintBusinessHeader';
import { formatCompanySignature, formatDate } from '../../utils/formatters';
import {
  applyPrintPageSize,
  clearPrintPageSize,
  downloadPdfFromElement,
  shareToWhatsApp,
  triggerPrint,
} from '../../utils/pdfAndShareEngine';
import {
  formatCustomerLedgerShortParticulars,
  sanitizeOpeningBalanceLabel,
  stripLedgerCrateInOut,
} from '../../utils/shortPrintUtils';

export type CustomerLedgerPrintFormat = 'a5' | 'a5-short' | 'a4' | 'a4-short';

const LEDGER_FORMAT_OPTIONS: Array<{
  key: CustomerLedgerPrintFormat;
  label: string;
  paperSize: 'a5' | 'a4';
}> = [
  { key: 'a5', label: 'A5 Long ST', paperSize: 'a5' },
  { key: 'a5-short', label: 'A5 Short ST', paperSize: 'a5' },
  { key: 'a4', label: 'A4 Long ST', paperSize: 'a4' },
  { key: 'a4-short', label: 'A4 Short ST', paperSize: 'a4' },
];

export interface CustomerLedgerPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: Customer;
  selectedProfileId: string;
  onProfileChange?: (profileId: string) => void;
  ledger: {
    entries: LedgerEntry[];
    closingBalance: number;
    totalDebit: number;
    totalCredit: number;
  };
  printedDateLabel: string;
  crateBalance: number;
  totalQty: number;
  creditSalesMap: Map<string, CreditSale>;
  cashSalesMap: Map<string, CashSale>;
  saleProceedsMap: Map<string, SaleProceeds>;
  receiptsMap: Map<string, Receipt>;
  initialFormat?: CustomerLedgerPrintFormat;
  showNote?: boolean;
  onToggleShowNote?: () => void;
  autoAction?: { type: 'download' | 'whatsapp'; nonce: number } | null;
  onAutoActionComplete?: () => void;
}

const PREVIEW_CANVAS_CLASS: Record<CustomerLedgerPrintFormat, string> = {
  a5: 'cl-a5-ref-canvas max-w-[560px] w-full mx-auto pt-0.5 px-2.5 pb-1',
  'a5-short': 'sp-ledger-uniform-font max-w-[559px] w-full mx-auto pt-1 px-2.5 pb-1.5',
  a4: 'sp-ledger-uniform-font max-w-[760px] w-full mx-auto pt-1.5 print:pt-1 px-3 pb-2',
  'a4-short': 'sp-ledger-uniform-font max-w-[760px] w-full mx-auto pt-1.5 print:pt-1 px-3 pb-2',
};

export const CustomerLedgerPrintModal: React.FC<CustomerLedgerPrintModalProps> = ({
  isOpen,
  onClose,
  customer,
  selectedProfileId,
  onProfileChange,
  ledger,
  printedDateLabel,
  crateBalance,
  totalQty,
  creditSalesMap,
  cashSalesMap,
  saleProceedsMap,
  receiptsMap,
  initialFormat = 'a4',
  showNote = true,
  onToggleShowNote,
  autoAction = null,
  onAutoActionComplete,
}) => {
  const profiles = db.getCompanyProfiles();
  const defaultProfile = db.getDefaultProfile() || profiles[0];

  const [localProfileId, setLocalProfileId] = useState<string>(
    selectedProfileId || defaultProfile?.id || profiles[0]?.id || ''
  );
  // Default to A4 Long ST (or caller's selected format) when Print Preview opens
  const [selectedFormat, setSelectedFormat] = useState<CustomerLedgerPrintFormat>(initialFormat);
  const [localShowNote, setLocalShowNote] = useState<boolean>(showNote);
  const [isPrinting, setIsPrinting] = useState(false);
  const isPrintingRef = React.useRef(false);
  const handledAutoActionNonceRef = React.useRef<number | null>(null);

  useEffect(() => {
    setLocalShowNote(showNote);
  }, [showNote]);

  useEffect(() => {
    if (selectedProfileId) {
      setLocalProfileId(selectedProfileId);
    }
  }, [selectedProfileId]);

  useEffect(() => {
    if (isOpen) {
      setSelectedFormat(initialFormat);
      isPrintingRef.current = false;
      setIsPrinting(false);
    } else {
      handledAutoActionNonceRef.current = null;
    }
  }, [isOpen, initialFormat]);

  const activeProfileId =
    localProfileId || selectedProfileId || defaultProfile?.id || profiles[0]?.id || '';
  const currentProfile: CompanyProfile =
    profiles.find((p) => p.id === activeProfileId) || defaultProfile || profiles[0];

  const activeOption =
    LEDGER_FORMAT_OPTIONS.find((opt) => opt.key === selectedFormat) || LEDGER_FORMAT_OPTIONS[2];
  const paperSize: 'a5' | 'a4' = activeOption.paperSize;
  const isShortFormat = selectedFormat === 'a5-short' || selectedFormat === 'a4-short';
  const statementHeading = isShortFormat ? 'Short Statement' : 'Long Statement';
  const isA5FullFormat = selectedFormat === 'a5';
  const resolvedShowNote = onToggleShowNote ? showNote : localShowNote;
  const handleToggleNote = () => {
    if (onToggleShowNote) {
      onToggleShowNote();
    } else {
      setLocalShowNote((prev) => !prev);
    }
  };
  const customerAddressLine = [
    customer.address?.trim(),
    customer.city?.trim(),
    customer.state?.trim(),
  ]
    .filter(Boolean)
    .join(', ');
  const customerNoteText = (customer.notes || '').trim();
  const shouldDisplayCustomerNote = Boolean(resolvedShowNote && customerNoteText);
  const hasHeaderSecondaryLine = Boolean(customerAddressLine || shouldDisplayCustomerNote);

  useEffect(() => {
    if (!isOpen) return;

    applyPrintPageSize(paperSize, 'customer-ledger-preview-print-area', selectedFormat);

    const handleBeforePrint = () => {
      applyPrintPageSize(paperSize, 'customer-ledger-preview-print-area', selectedFormat);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (!isPrintingRef.current) {
          applyPrintPageSize(paperSize, 'customer-ledger-preview-print-area', selectedFormat);
          isPrintingRef.current = true;
          setIsPrinting(true);
          triggerPrint(paperSize, 'customer-ledger-preview-print-area')
            .catch((err) => console.error('Customer ledger print failed:', err))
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
      clearPrintPageSize('customer-ledger-preview-print-area');
      return;
    }
    return () => {
      clearPrintPageSize('customer-ledger-preview-print-area');
    };
  }, [isOpen]);

  // Execute autoAction (Download PDF / WhatsApp Share) triggered from the main ledger toolbar
  // directly against the live Print Preview element so PDF output is 100% identical.
  useEffect(() => {
    if (!isOpen || !autoAction || handledAutoActionNonceRef.current === autoAction.nonce) {
      return;
    }
    if (selectedFormat !== initialFormat) return;
    handledAutoActionNonceRef.current = autoAction.nonce;

    const currentOption =
      LEDGER_FORMAT_OPTIONS.find((opt) => opt.key === selectedFormat) || LEDGER_FORMAT_OPTIONS[2];
    const targetPaperSize = currentOption.paperSize;
    const targetFilename = `Customer_Ledger_${customer.name.replace(/\s+/g, '_')}_${printedDateLabel.replace(/[^a-zA-Z0-9-]+/g, '_')}_${selectedFormat.toUpperCase()}`;
    const targetTitle = `Customer Ledger - ${customer.name} (${currentOption.label})`;
    const targetSummary = `Customer: ${customer.name}\nDate: ${printedDateLabel}\nTotal Debit: ₹${ledger.totalDebit.toLocaleString('en-IN')}\nTotal Credit: ₹${ledger.totalCredit.toLocaleString('en-IN')}\nClosing Balance: ₹${ledger.closingBalance.toLocaleString('en-IN')} ${
      ledger.closingBalance > 0 ? '(Dr - Due)' : ledger.closingBalance < 0 ? '(Cr - Advance)' : '(Settled)'
    }`;

    let cancelled = false;
    const run = async () => {
      await new Promise<void>((resolve) => {
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
        } else {
          setTimeout(resolve, 40);
        }
      });
      if (cancelled) return;
      try {
        if (autoAction.type === 'download') {
          await downloadPdfFromElement(
            'customer-ledger-preview-print-area',
            targetFilename,
            targetPaperSize
          );
        } else {
          await shareToWhatsApp({
            elementId: 'customer-ledger-preview-print-area',
            filename: targetFilename,
            customerMobile: customer.mobile,
            title: targetTitle,
            summaryText: targetSummary,
            paperSize: targetPaperSize,
          });
        }
      } catch (err) {
        console.error('Customer ledger PDF action failed:', err);
      } finally {
        if (!cancelled) {
          onAutoActionComplete?.();
        }
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    autoAction,
    selectedFormat,
    initialFormat,
    customer,
    printedDateLabel,
    ledger,
    onAutoActionComplete,
  ]);

  if (!isOpen) return null;

  const handleProfileSelect = (nextId: string) => {
    setLocalProfileId(nextId);
    onProfileChange?.(nextId);
  };

  const handleFormatSelect = (formatKey: CustomerLedgerPrintFormat, nextPaperSize: 'a5' | 'a4') => {
    setSelectedFormat(formatKey);
    applyPrintPageSize(nextPaperSize, 'customer-ledger-preview-print-area', formatKey);
  };

  const handlePrint = async () => {
    if (isPrintingRef.current) return;
    try {
      isPrintingRef.current = true;
      setIsPrinting(true);
      applyPrintPageSize(paperSize, 'customer-ledger-preview-print-area', selectedFormat);
      await triggerPrint(paperSize, 'customer-ledger-preview-print-area');
    } catch (err) {
      console.error('Customer ledger print failed:', err);
    } finally {
      isPrintingRef.current = false;
      setIsPrinting(false);
    }
  };

  const safeFilename = `Customer_Ledger_${customer.name.replace(/\s+/g, '_')}_${printedDateLabel.replace(/[^a-zA-Z0-9-]+/g, '_')}_${selectedFormat.toUpperCase()}`;
  const documentTitle = `Customer Ledger - ${customer.name} (${activeOption.label})`;
  const summaryText = `Customer: ${customer.name}\nDate: ${printedDateLabel}\nTotal Debit: ₹${ledger.totalDebit.toLocaleString('en-IN')}\nTotal Credit: ₹${ledger.totalCredit.toLocaleString('en-IN')}\nClosing Balance: ₹${ledger.closingBalance.toLocaleString('en-IN')} ${
    ledger.closingBalance > 0 ? '(Dr - Due)' : ledger.closingBalance < 0 ? '(Cr - Advance)' : '(Settled)'
  }`;

  const itemChunkLimit = isA5FullFormat ? 18 : 24;
  const itemChunkSize = isA5FullFormat ? 16 : 22;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-2 sm:p-4 md:p-6 backdrop-blur-xs overflow-hidden no-print">
      <div className="flex flex-col w-full max-w-4xl max-h-[90vh] max-h-[90dvh] rounded-xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Controls Bar */}
        <div className="shrink-0 flex flex-wrap items-center justify-between border-b border-slate-200 px-4 sm:px-6 py-2.5 sm:py-3 no-print bg-slate-50 dark:border-slate-800 dark:bg-slate-800/80 gap-2 sm:gap-3 z-10">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
              Customer Ledger Print Preview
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
              aria-label="Customer Ledger Print Format"
            >
              {LEDGER_FORMAT_OPTIONS.map((opt) => {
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
            <button
              type="button"
              aria-pressed={resolvedShowNote}
              onClick={handleToggleNote}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] sm:text-xs font-semibold cursor-pointer transition-colors border ${
                resolvedShowNote
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
              title={
                resolvedShowNote
                  ? 'Hide customer note from statement print and PDF'
                  : 'Show customer note next to address in statement print and PDF'
              }
            >
              {resolvedShowNote ? (
                <EyeOff className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Eye className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{resolvedShowNote ? 'Hide Note' : 'Show Note'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <BillShareButtons
              elementId="customer-ledger-preview-print-area"
              filename={safeFilename}
              customerMobile={customer.mobile}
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

        {/* Scrollable Printable Customer Ledger Preview Canvas */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto p-3 sm:p-6 flex justify-center items-start bg-slate-100 dark:bg-slate-950">
          <div
            key={selectedFormat}
            id="customer-ledger-preview-print-area"
            data-theme-isolated="true"
            data-dynamic-page-numbers="true"
            data-paper-size={paperSize}
            data-ledger-format={selectedFormat}
            className={`bg-white text-black print-bill-canvas shadow-sm border border-slate-200 print:shadow-none print:border-0 ${PREVIEW_CANVAS_CLASS[selectedFormat]}`}
            style={{ fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif" }}
          >
            {/* Header Layout */}
            {isA5FullFormat ? (
              <div className="pb-1.5 mb-1">
                <PrintBusinessHeader
                  profile={currentProfile}
                  variant="ledger-centered"
                  paperSize="a5"
                  ledgerHeaderReadableSize
                />
                <div className="sp-statement-type-heading text-center text-[12.5px] font-extrabold tracking-wide text-black pt-0.5 pb-0.5 leading-tight">
                  {statementHeading}
                </div>
                <div className="flex justify-between items-end gap-3 pt-1 pb-0.5">
                  <div className="max-w-[62%] min-w-0">
                    <div className="cl-a5-party-name text-[12.5px] font-extrabold text-black tracking-tight leading-tight break-words">
                      M/S: {customer.name || 'Customer'}
                    </div>
                    {hasHeaderSecondaryLine && (
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9.5px] text-black leading-snug">
                        {customerAddressLine && (
                          <span className="font-semibold text-black break-words">
                            {customerAddressLine}
                          </span>
                        )}
                        {shouldDisplayCustomerNote && (
                          <span
                            data-customer-ledger-note="true"
                            className="inline-flex items-baseline gap-1 rounded-sm border border-black/60 px-1.5 py-0.5 bg-slate-50 print:bg-transparent font-semibold text-black break-words max-w-full"
                          >
                            <span className="font-extrabold uppercase tracking-wide shrink-0">
                              Note:
                            </span>
                            <span className="break-words">{customerNoteText}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="cl-a5-account-heading text-[13px] font-black uppercase tracking-wide text-black leading-tight">
                      ACCOUNT DETAILS
                    </div>
                    <div className="cl-a5-date-range text-[10.5px] font-bold text-black mt-0.5 tabular-nums">
                      <span>{printedDateLabel}</span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="pb-1.5 mb-1">
                <PrintBusinessHeader
                  profile={currentProfile}
                  variant="ledger-centered"
                  ledgerHeaderReadableSize
                  paperSize={paperSize}
                />
                <div className="sp-statement-type-heading text-center text-[13.5px] font-extrabold tracking-wide text-black pt-1 pb-0.5 leading-tight">
                  {statementHeading}
                </div>
                <div className="flex justify-between items-end gap-4 pt-1">
                  <div className="max-w-[65%] min-w-0">
                    <div
                      className={`sp-ledger-party-name ${
                        isShortFormat ? 'text-[16px]' : 'text-[17px]'
                      } font-extrabold text-black tracking-tight leading-tight break-words`}
                    >
                      {isShortFormat ? 'M/S:' : 'M/s:'} {customer.name || 'Customer'}
                    </div>
                    {hasHeaderSecondaryLine && (
                      <div
                        className={`mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 ${
                          selectedFormat === 'a5-short' ? 'text-[10px]' : 'text-[11.5px]'
                        } text-black leading-snug`}
                      >
                        {customerAddressLine && (
                          <span className="font-semibold text-black break-words">
                            {customerAddressLine}
                          </span>
                        )}
                        {shouldDisplayCustomerNote && (
                          <span
                            data-customer-ledger-note="true"
                            className="inline-flex items-baseline gap-1 rounded-sm border border-black/60 px-1.5 py-0.5 bg-slate-50 print:bg-transparent font-semibold text-black break-words max-w-full"
                          >
                            <span className="font-extrabold uppercase tracking-wide shrink-0">
                              Note:
                            </span>
                            <span className="break-words">{customerNoteText}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <div className="sp-ledger-account-heading text-[16px] font-black uppercase tracking-wider text-black leading-tight">
                      ACCOUNT DETAILS
                    </div>
                    <div className="sp-ledger-date-range text-[13px] font-bold text-black mt-0.5">
                      <span>{printedDateLabel}</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Ledger Table */}
            {isShortFormat ? (
              <div className="w-full overflow-visible">
                <table className="sp-short-table w-full table-fixed box-border text-left text-[13px] border-collapse bg-white text-black">
                  <colgroup>
                    <col style={{ width: selectedFormat === 'a5-short' ? '16%' : '13%' }} />
                    <col style={{ width: selectedFormat === 'a5-short' ? '41%' : '47%' }} />
                    <col style={{ width: selectedFormat === 'a5-short' ? '13.5%' : '13%' }} />
                    <col style={{ width: selectedFormat === 'a5-short' ? '13.5%' : '13%' }} />
                    <col style={{ width: selectedFormat === 'a5-short' ? '16%' : '14%' }} />
                  </colgroup>
                  <thead>
                    <tr className="sp-short-col-header border-t border-b border-black bg-white text-[13.5px] font-extrabold uppercase tracking-wider text-black">
                      <th className="py-2 px-1.5 text-left whitespace-nowrap box-border">DATE</th>
                      <th className="py-2 px-2 text-left box-border">PARTICULARS</th>
                      <th className="py-2 px-1.5 text-right whitespace-nowrap box-border">DEBIT</th>
                      <th className="py-2 px-1.5 text-right whitespace-nowrap box-border">CREDIT</th>
                      <th className="py-2 px-1.5 text-right whitespace-nowrap box-border">BALANCE</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white text-black">
                    {ledger.entries.length === 0 ? (
                      <tr className="bg-white">
                        <td colSpan={5} className="py-6 text-center text-[13px] font-bold text-black">
                          No transactions found for this customer in the selected period.
                        </td>
                      </tr>
                    ) : (
                      ledger.entries.map((entry, idx) => {
                        const isOb = entry.referenceType === 'Opening Balance';
                        const refKey = entry.referenceId || entry.id;
                        const shortInfo = formatCustomerLedgerShortParticulars(entry, {
                          csRecord: creditSalesMap.get(refKey),
                          cashRecord: cashSalesMap.get(refKey),
                          spRecord: saleProceedsMap.get(refKey),
                          receiptRecord: receiptsMap.get(refKey),
                        });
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
                            key={`prev-short-${entry.id}`}
                            className={`ledger-tx-row ${
                              isShaded ? 'sp-zebra-even bg-[#eaedf1]' : 'sp-zebra-odd bg-white'
                            }`}
                          >
                            <td className="py-1.5 px-1.5 text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {formatDate(entry.date)}
                            </td>
                            <td className="py-1.5 px-2 text-[13px] font-bold text-black align-top box-border overflow-hidden">
                              {isOb ? (
                                <span className="font-bold text-[13px] text-black break-words">
                                  {cleanPrimaryRef || 'Opening Balance'}
                                </span>
                              ) : (
                                <div className="cl-tx-header flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[13px] font-bold leading-snug text-black max-w-full min-w-0">
                                  <span className="cl-tx-ref font-bold text-black min-w-0 break-words">
                                    {cleanPrimaryRef}
                                  </span>
                                  {(cleanAccountRef || shortInfo.qty > 0) && (
                                    <div className="cl-tx-meta flex items-baseline gap-2 shrink-0 ml-auto font-bold text-black tabular-nums">
                                      {cleanAccountRef && (
                                        <span className="font-bold whitespace-nowrap">
                                          {cleanAccountRef}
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
                            <td className="py-1.5 px-1.5 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {debitVal}
                            </td>
                            <td className="py-1.5 px-1.5 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {creditVal}
                            </td>
                            <td className="py-1.5 px-1.5 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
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
                        <div>Crate Balance: {crateBalance}</div>
                      </td>
                      <td className="pt-1.5 pb-0.5 px-1.5 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap tabular-nums align-top box-border overflow-hidden">
                        {ledger.totalDebit > 0 ? Number(ledger.totalDebit).toFixed(2) : ''}
                      </td>
                      <td className="pt-1.5 pb-0.5 px-1.5 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap tabular-nums align-top box-border overflow-hidden">
                        {ledger.totalCredit > 0 ? Number(ledger.totalCredit).toFixed(2) : ''}
                      </td>
                      <td className="pt-1.5 pb-0.5 px-1.5 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap align-top box-border overflow-hidden">
                        &nbsp;
                      </td>
                    </tr>
                    <tr className="sp-short-closing-row bg-white text-black">
                      <td
                        colSpan={2}
                        className="py-1 px-2 text-left text-[13.5px] font-extrabold text-black align-top box-border"
                      >
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                          <span>= {crateBalance}</span>
                          {totalQty > 0 && <span>Total Qty: {totalQty}</span>}
                        </div>
                      </td>
                      <td
                        colSpan={3}
                        className="sp-short-closing-cell border-t border-black py-1.5 px-1.5 align-top box-border"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                          <span className="sp-closing-label text-[14.5px] font-extrabold uppercase tracking-wide text-black whitespace-nowrap">
                            CLOSING BALANCE :
                          </span>
                          <span className="sp-closing-value inline-flex items-baseline text-[16px] font-black text-black whitespace-nowrap ml-auto tabular-nums">
                            <span>{Math.abs(ledger.closingBalance).toFixed(2)}</span>
                            {ledger.closingBalance !== 0 && (
                              <span className="sp-closing-drcr ml-[0.38em]">
                                {ledger.closingBalance > 0 ? 'Dr' : 'Cr'}
                              </span>
                            )}
                          </span>
                        </div>
                      </td>
                    </tr>
                    <tr className="ledger-closing-meta-row bg-white text-black">
                      <td colSpan={5} className="ledger-closing-meta-cell px-2 pt-2 pb-1 bg-white text-black">
                        <div className="flex justify-end items-end text-[10.5px] bg-white text-black">
                          <div className="text-right shrink-0">
                            <div className="text-[10.5px] font-bold text-black">
                              {formatCompanySignature(currentProfile)}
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
                <table
                  className={
                    isA5FullFormat
                      ? 'cl-a5-table w-full table-fixed box-border text-left text-[10px] border-collapse bg-white text-black'
                      : 'ledger-ref-table w-full table-fixed box-border text-left text-[13px] border-collapse bg-white text-black'
                  }
                >
                  <colgroup>
                    <col style={{ width: isA5FullFormat ? '14.5%' : '12.5%' }} />
                    <col style={{ width: '47.5%' }} />
                    <col style={{ width: isA5FullFormat ? '12.5%' : '13%' }} />
                    <col style={{ width: isA5FullFormat ? '12%' : '13%' }} />
                    <col style={{ width: isA5FullFormat ? '13.5%' : '14%' }} />
                  </colgroup>
                  <thead>
                    <tr
                      className={
                        isA5FullFormat
                          ? 'bg-white text-[10.5px] font-extrabold uppercase tracking-wide text-black'
                          : 'border-t border-b border-black bg-white text-[13.5px] font-extrabold uppercase tracking-wider text-black'
                      }
                    >
                      <th
                        className={
                          isA5FullFormat
                            ? 'py-1.5 px-1.5 text-left whitespace-nowrap box-border'
                            : 'py-2 px-1.5 text-left border-r border-black/35 whitespace-nowrap box-border'
                        }
                      >
                        DATE
                      </th>
                      <th
                        className={
                          isA5FullFormat
                            ? 'py-1.5 px-1.5 text-left box-border'
                            : 'py-2 px-2 text-left border-r border-black/35 box-border'
                        }
                      >
                        PARTICULARS
                      </th>
                      <th
                        className={
                          isA5FullFormat
                            ? 'py-1.5 px-1.5 text-right whitespace-nowrap box-border'
                            : 'py-2 px-1.5 text-right border-r border-black/35 whitespace-nowrap box-border'
                        }
                      >
                        DEBIT
                      </th>
                      <th
                        className={
                          isA5FullFormat
                            ? 'py-1.5 px-1.5 text-right whitespace-nowrap box-border'
                            : 'py-2 px-1.5 text-right border-r border-black/35 whitespace-nowrap box-border'
                        }
                      >
                        CREDIT
                      </th>
                      <th
                        className={
                          isA5FullFormat
                            ? 'py-1.5 px-1.5 text-right whitespace-nowrap box-border'
                            : 'py-2 px-1.5 text-right whitespace-nowrap box-border'
                        }
                      >
                        BALANCE
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white text-black">
                    {ledger.entries.length === 0 ? (
                      <tr className={isA5FullFormat ? '' : 'border-b border-black/35'}>
                        <td
                          colSpan={5}
                          className={
                            isA5FullFormat
                              ? 'py-6 text-center text-[10px] font-bold text-black'
                              : 'py-8 text-center text-[13px] font-bold text-black'
                          }
                        >
                          No transactions found for this customer in the selected period.
                        </td>
                      </tr>
                    ) : (
                      ledger.entries.map((entry) => {
                        const isOb = entry.referenceType === 'Opening Balance';
                        const refKey = entry.referenceId || entry.id;
                        const csRecord =
                          entry.referenceType === 'Credit Sale' ||
                          entry.referenceType === 'Group Sale'
                            ? creditSalesMap.get(refKey)
                            : undefined;
                        const cashRecord =
                          entry.referenceType === 'Cash Sale'
                            ? cashSalesMap.get(refKey)
                            : undefined;
                        const spRecord =
                          entry.referenceType === 'Sale Proceeds'
                            ? saleProceedsMap.get(refKey)
                            : undefined;
                        const receiptRecord =
                          entry.referenceType === 'Receipt' ? receiptsMap.get(refKey) : undefined;

                        const shortInfo = formatCustomerLedgerShortParticulars(entry, {
                          csRecord,
                          cashRecord,
                          spRecord,
                          receiptRecord,
                        });

                        const rawItems: Array<{
                          name: string;
                          qty: number;
                          unit: string;
                          weight?: number;
                          rate: number;
                          amount: number;
                        }> = [];

                        if (csRecord?.items && csRecord.items.length > 0) {
                          for (const it of csRecord.items) {
                            rawItems.push({
                              name: it.fruitName,
                              qty: it.quantity,
                              unit: it.unit,
                              weight: it.kg,
                              rate: it.rate,
                              amount: it.amount,
                            });
                          }
                        } else if (cashRecord?.items && cashRecord.items.length > 0) {
                          for (const it of cashRecord.items) {
                            rawItems.push({
                              name: it.fruitName,
                              qty: it.quantity,
                              unit: it.unit,
                              weight: it.kg,
                              rate: it.rate,
                              amount: it.amount,
                            });
                          }
                        } else if (spRecord?.items && spRecord.items.length > 0) {
                          for (const it of spRecord.items) {
                            rawItems.push({
                              name: it.fruitName,
                              qty: it.quantity,
                              unit: it.unit,
                              weight: it.weight ?? it.kg,
                              rate: it.rate,
                              amount: it.amount,
                            });
                          }
                        } else if (entry.subDetails?.items && entry.subDetails.items.length > 0) {
                          for (const it of entry.subDetails.items) {
                            rawItems.push({
                              name: it.name,
                              qty: it.qty,
                              unit: it.unit,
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
                            : spRecord
                            ? spRecord.quantity
                            : entry.subDetails?.qty || 0;

                        const txExpenses = csRecord?.expenses?.length
                          ? csRecord.expenses
                          : cashRecord?.expenses?.length
                          ? cashRecord.expenses
                          : spRecord?.expenses?.length
                          ? spRecord.expenses
                          : entry.subDetails?.expenses || [];

                        const totalExpenseSum =
                          csRecord?.expenseTotal ??
                          cashRecord?.expenseTotal ??
                          spRecord?.totalExpense ??
                          txExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);

                        const crateMovements = csRecord?.crateMovements?.length
                          ? csRecord.crateMovements
                          : cashRecord?.crateMovements?.length
                          ? cashRecord.crateMovements
                          : undefined;
                        const crateOutVal =
                          csRecord?.crateOut ??
                          cashRecord?.crateOut ??
                          entry.subDetails?.crateOut ??
                          0;
                        const crateInVal =
                          csRecord?.crateIn ??
                          cashRecord?.crateIn ??
                          entry.subDetails?.crateIn ??
                          0;
                        const crateNameVal =
                          csRecord?.crateName ||
                          cashRecord?.crateName ||
                          spRecord?.crateName ||
                          '';

                        let crateLeft = '';
                        const crateParts: string[] = [];
                        if (crateMovements && crateMovements.length > 0) {
                          for (const m of crateMovements) {
                            if ((m.outQuantity || 0) > 0 || (m.inQuantity || 0) > 0) {
                              const sub: string[] = [];
                              if (m.outQuantity > 0) sub.push(`${m.outQuantity}`);
                              if (m.inQuantity > 0) sub.push(`${m.inQuantity}`);
                              const cleanCrateName =
                                stripLedgerCrateInOut(m.crateName) || m.crateName;
                              crateParts.push(`${cleanCrateName}: ${sub.join(', ')}`);
                            }
                          }
                          if (crateParts.length > 0) {
                            crateLeft = 'Crates';
                          }
                        } else if (crateOutVal > 0 || crateInVal > 0) {
                          const sub: string[] = [];
                          if (crateOutVal > 0) sub.push(`${crateOutVal}`);
                          if (crateInVal > 0) sub.push(`${crateInVal}`);
                          const cleanCrateName =
                            stripLedgerCrateInOut(crateNameVal) || crateNameVal;
                          crateLeft = `Crates${cleanCrateName ? ` (${cleanCrateName})` : ''}`;
                          crateParts.push(sub.join(', '));
                        }

                        const cleanPrimaryRef = stripLedgerCrateInOut(shortInfo.primaryRef);
                        const cleanAccountRef = stripLedgerCrateInOut(shortInfo.accountRef);
                        const cleanObLabel =
                          stripLedgerCrateInOut(sanitizeOpeningBalanceLabel(entry.particulars)) ||
                          'Opening Balance';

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

                        const itemChunks: typeof rawItems[] =
                          rawItems.length > itemChunkLimit
                            ? Array.from(
                                { length: Math.ceil(rawItems.length / itemChunkSize) },
                                (_, cIdx) =>
                                  rawItems.slice(
                                    cIdx * itemChunkSize,
                                    (cIdx + 1) * itemChunkSize
                                  )
                              )
                            : [rawItems];

                        return (
                          <React.Fragment key={`cl-prev-grp-${entry.id}`}>
                            {itemChunks.map((chunkItems, chunkIdx) => {
                              const isFirstChunk = chunkIdx === 0;
                              const isLastChunk = chunkIdx === itemChunks.length - 1;
                              return (
                                <tr
                                  key={`cl-prev-${entry.id}${itemChunks.length > 1 ? `-c${chunkIdx}` : ''}`}
                                  className={
                                    isA5FullFormat
                                      ? 'ledger-tx-row'
                                      : 'ledger-tx-row border-b border-black/35'
                                  }
                                >
                                  <td
                                    className={
                                      isA5FullFormat
                                        ? 'py-1.5 px-1.5 text-[10px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden'
                                        : 'py-1.5 px-1.5 text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums border-r border-black/35 box-border overflow-hidden'
                                    }
                                  >
                                    {isFirstChunk ? formatDate(entry.date) : ''}
                                  </td>

                                  <td
                                    className={
                                      isA5FullFormat
                                        ? 'py-1.5 px-1.5 text-[10px] font-bold text-black align-top box-border overflow-hidden'
                                        : 'py-1.5 px-2 text-[13px] font-bold text-black align-top border-r border-black/35 box-border overflow-hidden'
                                    }
                                  >
                                    {isOb ? (
                                      <div
                                        className={`ledger-tx-block font-bold ${
                                          isA5FullFormat ? 'text-[10px]' : 'text-[13px]'
                                        } text-black break-words`}
                                      >
                                        {cleanObLabel}
                                      </div>
                                    ) : (
                                      <div className="ledger-tx-block space-y-0.5 max-w-full min-w-0">
                                        <div
                                          className={`cl-tx-header flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 ${
                                            isA5FullFormat ? 'text-[10px]' : 'text-[13px]'
                                          } font-bold leading-snug text-black max-w-full min-w-0`}
                                        >
                                          <span className="cl-tx-ref font-bold text-black min-w-0 break-words">
                                            {cleanPrimaryRef}
                                            {!isFirstChunk ? ' (contd.)' : ''}
                                          </span>
                                          {(cleanAccountRef || (isFirstChunk && txQty > 0)) && (
                                            <div className="cl-tx-meta flex items-baseline gap-2 shrink-0 ml-auto font-bold text-black tabular-nums">
                                              {cleanAccountRef && (
                                                <span className="font-bold whitespace-nowrap">
                                                  {cleanAccountRef}
                                                </span>
                                              )}
                                              {isFirstChunk && txQty > 0 && (
                                                <span className="font-bold whitespace-nowrap">
                                                  Qty:{txQty}
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </div>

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
                                                  className={`sp-detail-line flex flex-wrap items-baseline justify-between ${
                                                    isA5FullFormat
                                                      ? 'gap-x-1.5 text-[10px]'
                                                      : 'gap-x-2 text-[13px]'
                                                  } gap-y-0.5 font-bold leading-snug text-black max-w-full min-w-0`}
                                                >
                                                  <span
                                                    className={
                                                      isA5FullFormat
                                                        ? 'font-bold text-black flex-1 min-w-[70px] break-words'
                                                        : 'font-bold text-black min-w-0 break-words'
                                                    }
                                                  >
                                                    {it.name}
                                                  </span>
                                                  <span className="font-bold text-black text-right ml-auto max-w-full whitespace-normal tabular-nums">
                                                    <span className="whitespace-nowrap sp-qty-nowrap">
                                                      {it.qty} {it.unit}
                                                    </span>
                                                    {it.weight && Number(it.weight) > 0 ? (
                                                      <span className="whitespace-nowrap">{` ${it.weight}kg`}</span>
                                                    ) : null}
                                                    <span className="whitespace-nowrap">{` / ₹${Number(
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
                                          spRecord &&
                                          (spRecord.quantity > 0 || spRecord.rate > 0) ? (
                                          <div
                                            className={`sp-detail-line flex flex-wrap items-baseline justify-between ${
                                              isA5FullFormat
                                                ? 'gap-x-1.5 text-[10px]'
                                                : 'gap-x-2 text-[13px]'
                                            } gap-y-0.5 font-bold text-black max-w-full min-w-0 tabular-nums`}
                                          >
                                            <span>&nbsp;</span>
                                            <span className="text-right ml-auto max-w-full whitespace-normal">
                                              <span className="whitespace-nowrap sp-qty-nowrap">
                                                {spRecord.quantity} {spRecord.unit || ''}
                                              </span>
                                              {spRecord.weight ?? spRecord.kg ? (
                                                <span className="whitespace-nowrap">{` ${
                                                  spRecord.weight ?? spRecord.kg
                                                }kg`}</span>
                                              ) : null}
                                              {spRecord.rate ? (
                                                <span className="whitespace-nowrap">{` / ₹${spRecord.rate}`}</span>
                                              ) : null}
                                              {spRecord.amount ? (
                                                <span className="whitespace-nowrap">{` = ${Number(
                                                  Number(spRecord.amount).toFixed(2)
                                                )}`}</span>
                                              ) : null}
                                            </span>
                                          </div>
                                        ) : null}

                                        {isLastChunk && txExpenses.length > 0 && (
                                          <div
                                            className={`sp-expense-line flex items-start justify-between gap-x-2 ${
                                              isA5FullFormat ? 'text-[10px]' : 'text-[13px]'
                                            } font-bold leading-snug text-black max-w-full min-w-0`}
                                          >
                                            <div className="flex flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                                              {txExpenses.map((e, eIdx) => (
                                                <span key={eIdx} className="whitespace-nowrap">
                                                  {e.name} {Number(Number(e.amount).toFixed(2))}
                                                  {!isA5FullFormat && eIdx < txExpenses.length - 1
                                                    ? ','
                                                    : ''}
                                                </span>
                                              ))}
                                            </div>
                                            {totalExpenseSum > 0 && (
                                              <span className="font-bold shrink-0 whitespace-nowrap ml-auto tabular-nums">
                                                {Number(totalExpenseSum.toFixed(2))}
                                              </span>
                                            )}
                                          </div>
                                        )}

                                        {isLastChunk && crateLeft && (
                                          <div
                                            className={`sp-crate-line flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 ${
                                              isA5FullFormat ? 'text-[10px]' : 'text-[13px]'
                                            } font-bold leading-snug text-black max-w-full min-w-0 tabular-nums`}
                                          >
                                            <span className="min-w-0 break-words">{crateLeft}</span>
                                            <div className="flex flex-wrap items-baseline justify-end gap-x-2 gap-y-0.5 min-w-0 ml-auto text-right">
                                              {crateParts.map((part, pIdx) => (
                                                <span key={pIdx} className="whitespace-nowrap">
                                                  {part}
                                                  {pIdx < crateParts.length - 1 ? ' |' : ''}
                                                </span>
                                              ))}
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </td>

                                  <td
                                    className={
                                      isA5FullFormat
                                        ? 'py-1.5 px-1.5 text-right text-[10px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden'
                                        : 'py-1.5 px-1.5 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums border-r border-black/35 box-border overflow-hidden'
                                    }
                                  >
                                    {isLastChunk ? debitVal : ''}
                                  </td>

                                  <td
                                    className={
                                      isA5FullFormat
                                        ? 'py-1.5 px-1.5 text-right text-[10px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden'
                                        : 'py-1.5 px-1.5 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums border-r border-black/35 box-border overflow-hidden'
                                    }
                                  >
                                    {isLastChunk ? creditVal : ''}
                                  </td>

                                  <td
                                    className={
                                      isA5FullFormat
                                        ? 'py-1.5 px-1.5 text-right text-[10px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden'
                                        : 'py-1.5 px-1.5 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden'
                                    }
                                  >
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
                    {isA5FullFormat ? (
                      <>
                        <tr className="cl-a5-total-row text-[10px] bg-white text-black">
                          <td
                            colSpan={2}
                            className="py-1.5 px-1.5 text-left text-[10px] font-extrabold text-black align-top box-border"
                          >
                            <div>Crate Balance: {crateBalance}</div>
                            <div className="flex items-center gap-3">
                              <span>= {crateBalance}</span>
                              {totalQty > 0 && <span>Total Qty: {totalQty}</span>}
                            </div>
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[10px] font-extrabold text-black whitespace-nowrap tabular-nums align-top box-border overflow-hidden">
                            {ledger.totalDebit > 0 ? Number(ledger.totalDebit).toFixed(2) : ''}
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[10px] font-extrabold text-black whitespace-nowrap tabular-nums align-top box-border overflow-hidden">
                            {ledger.totalCredit > 0 ? Number(ledger.totalCredit).toFixed(2) : ''}
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[10px] font-extrabold text-black whitespace-nowrap align-top box-border overflow-hidden">
                            &nbsp;
                          </td>
                        </tr>

                        <tr className="ledger-closing-meta-row bg-white text-black">
                          <td colSpan={5} className="ledger-closing-meta-cell p-0 bg-white text-black">
                            <div className="pt-1.5 pb-1 px-1 flex flex-wrap justify-end items-baseline gap-x-3 gap-y-0.5 bg-white text-black">
                              <span className="cl-a5-closing-label text-[11px] font-extrabold uppercase tracking-wide text-black whitespace-nowrap">
                                CLOSING BALANCE :
                              </span>
                              <span className="cl-a5-closing-value inline-flex items-baseline text-[12px] font-black text-black whitespace-nowrap tabular-nums">
                                <span>{Math.abs(ledger.closingBalance).toFixed(2)}</span>
                                {ledger.closingBalance !== 0 && (
                                  <span className="sp-closing-drcr ml-[0.38em]">
                                    {ledger.closingBalance > 0 ? 'Dr' : 'Cr'}
                                  </span>
                                )}
                              </span>
                            </div>
                            <div className="px-1 pt-1.5 pb-1 flex justify-end items-end text-[8.5px] bg-white text-black">
                              <div className="text-right shrink-0">
                                <div className="text-[8.5px] font-bold text-black">
                                  {formatCompanySignature(currentProfile)}
                                </div>
                                <div className="text-[8px] uppercase tracking-wider text-black mt-2.5">
                                  AUTHORISED SIGNATURE
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      </>
                    ) : (
                      <>
                        <tr className="border-t border-b border-black text-[13.5px] bg-white text-black">
                          <td
                            colSpan={2}
                            className="py-1.5 px-2 text-left text-[13.5px] font-extrabold text-black border-r border-black/35 align-top box-border"
                          >
                            <div>Crate Balance: {crateBalance}</div>
                            <div className="flex items-center gap-4">
                              <span>= {crateBalance}</span>
                              {totalQty > 0 && <span>Total Qty: {totalQty}</span>}
                            </div>
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap tabular-nums border-r border-black/35 align-top box-border overflow-hidden">
                            {ledger.totalDebit > 0 ? Number(ledger.totalDebit).toFixed(2) : ''}
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap tabular-nums border-r border-black/35 align-top box-border overflow-hidden">
                            {ledger.totalCredit > 0 ? Number(ledger.totalCredit).toFixed(2) : ''}
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[13.5px] font-extrabold text-black whitespace-nowrap align-top box-border overflow-hidden">
                            &nbsp;
                          </td>
                        </tr>

                        <tr className="ledger-closing-meta-row bg-white text-black">
                          <td colSpan={5} className="ledger-closing-meta-cell p-0 bg-white text-black">
                            <div className="pt-2 pb-1 px-2 flex flex-wrap justify-end items-baseline gap-x-4 gap-y-0.5 bg-white text-black">
                              <span className="sp-closing-label text-[14.5px] font-extrabold uppercase tracking-wide text-black whitespace-nowrap">
                                CLOSING BALANCE :
                              </span>
                              <span className="sp-closing-value inline-flex items-baseline text-[16px] font-black text-black whitespace-nowrap tabular-nums">
                                <span>{Math.abs(ledger.closingBalance).toFixed(2)}</span>
                                {ledger.closingBalance !== 0 && (
                                  <span className="sp-closing-drcr ml-[0.38em]">
                                    {ledger.closingBalance > 0 ? 'Dr' : 'Cr'}
                                  </span>
                                )}
                              </span>
                            </div>
                            <div className="px-2 pt-2 pb-1 flex justify-end items-end text-[10.5px] bg-white text-black">
                              <div className="text-right shrink-0">
                                <div className="text-[10.5px] font-bold text-black">
                                  {formatCompanySignature(currentProfile)}
                                </div>
                                <div className="text-[9.5px] uppercase tracking-wider text-black mt-3">
                                  AUTHORISED SIGNATURE
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      </>
                    )}
                  </tfoot>
                </table>
              </div>
            )}

            {/* Dynamic Page Footer */}
            <div
              data-sp-page-footer="true"
              className={
                isA5FullFormat
                  ? 'sp-page-footer mt-1.5 flex flex-col gap-0.5 text-[8.5px] font-semibold text-black bg-white'
                  : isShortFormat
                  ? 'sp-page-footer mt-2 flex flex-col gap-0.5 text-[10px] font-medium text-black bg-white'
                  : 'sp-page-footer mt-2 flex flex-col gap-0.5 text-[10.5px] font-medium text-black bg-white'
              }
            >
              <div className="w-full flex justify-between items-baseline gap-2 leading-tight pb-0.5 border-b border-dotted border-black">
                <span className="font-bold text-black text-left" data-sp-footer-company="true">
                  {currentProfile.name || defaultProfile.name || 'HARIKRIPA FRUIT COMPANY'}
                </span>
                <span className="font-bold text-black text-right whitespace-nowrap shrink-0" data-sp-page-number="true"></span>
              </div>
              <div className="w-full flex justify-start text-left leading-tight pt-0.5">
                <span data-sp-footer-dev="true">
                  Software Developed By:{' '}
                  {currentProfile.softwareDevelopedBy ||
                    defaultProfile.softwareDevelopedBy ||
                    'Klyia Technology'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
