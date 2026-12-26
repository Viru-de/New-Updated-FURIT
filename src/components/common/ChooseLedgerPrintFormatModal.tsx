import React, { useEffect, useState } from 'react';
import {
  Download,
  FileText,
  Loader2,
  MessageCircle,
  Printer,
  X,
} from 'lucide-react';

export type LedgerStatementPrintFormat = 'a5' | 'a5-short' | 'a4' | 'a4-short';

export interface LedgerFormatSpec {
  key: LedgerStatementPrintFormat;
  label: string;
  paperSize: 'a5' | 'a4';
  dimensionsMm: string;
  description: string;
}

export const LEDGER_STATEMENT_FORMAT_OPTIONS: LedgerFormatSpec[] = [
  {
    key: 'a5',
    label: 'A5 Long ST',
    paperSize: 'a5',
    dimensionsMm: '148 × 210 mm',
    description: 'Detailed statement on A5 paper',
  },
  {
    key: 'a5-short',
    label: 'A5 Short ST',
    paperSize: 'a5',
    dimensionsMm: '148 × 210 mm',
    description: 'Compact summary statement on A5 paper',
  },
  {
    key: 'a4',
    label: 'A4 Long ST',
    paperSize: 'a4',
    dimensionsMm: '210 × 297 mm',
    description: 'Detailed statement on A4 paper',
  },
  {
    key: 'a4-short',
    label: 'A4 Short ST',
    paperSize: 'a4',
    dimensionsMm: '210 × 297 mm',
    description: 'Compact summary statement on A4 paper',
  },
];

export type LedgerFormatModalAction = 'download' | 'whatsapp' | 'preview';

export interface ChooseLedgerPrintFormatModalProps {
  isOpen: boolean;
  onClose: () => void;
  documentTitle: string;
  defaultFormat?: LedgerStatementPrintFormat;
  initialAction?: LedgerFormatModalAction;
  onConfirm: (format: LedgerStatementPrintFormat, action: 'download' | 'whatsapp' | 'preview') => void;
  isBusy?: boolean;
}

export const ChooseLedgerPrintFormatModal: React.FC<ChooseLedgerPrintFormatModalProps> = ({
  isOpen,
  onClose,
  documentTitle,
  defaultFormat = 'a4',
  initialAction = 'download',
  onConfirm,
  isBusy = false,
}) => {
  const [selectedFormat, setSelectedFormat] = useState<LedgerStatementPrintFormat>(defaultFormat);

  useEffect(() => {
    if (isOpen) {
      setSelectedFormat(defaultFormat);
    }
  }, [isOpen, defaultFormat]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/70 p-2 sm:p-4 backdrop-blur-xs overflow-hidden no-print print:hidden">
      <div
        className="flex flex-col w-full max-w-lg max-h-[90vh] max-h-[90dvh] rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 overflow-hidden animate-in fade-in zoom-in-95 duration-150 no-print print:hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="choose-ledger-print-format-title"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 sm:py-4 bg-slate-50 dark:bg-slate-850">
          <div className="flex items-center gap-2.5">
            <div className="rounded-lg bg-blue-100 p-2 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="choose-ledger-print-format-title"
                className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white"
              >
                Choose Statement Format
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                {documentTitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
            title="Close dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 p-5 space-y-3 overflow-y-auto">
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Select Paper Size / Statement Layout
          </label>

          <div className="grid grid-cols-1 gap-2.5">
            {LEDGER_STATEMENT_FORMAT_OPTIONS.map((opt) => {
              const isSelected = selectedFormat === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setSelectedFormat(opt.key)}
                  aria-pressed={isSelected}
                  className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-3 ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40 ring-2 ring-blue-500/20'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/80 dark:border-slate-700/80 dark:bg-slate-850 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-bold ${
                          isSelected
                            ? 'text-blue-900 dark:text-blue-200'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </span>
                      <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                        {opt.dimensionsMm}
                      </span>
                      <span className="rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 px-1.5 py-0.5 text-[10px] font-bold uppercase">
                        {opt.paperSize}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {opt.description}
                    </p>
                  </div>

                  <div className="pt-0.5 shrink-0">
                    <div
                      className={`h-4 w-4 rounded-full border flex items-center justify-center ${
                        isSelected
                          ? 'border-blue-600 bg-blue-600 dark:border-blue-500 dark:bg-blue-500'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {isSelected && <div className="h-1.5 w-1.5 rounded-full bg-white" />}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 px-5 py-3.5 sm:py-4 bg-slate-50 dark:bg-slate-850 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onConfirm(selectedFormat, 'preview')}
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-60"
            >
              <Printer className="h-4 w-4" />
              <span>Open Preview</span>
            </button>

            {initialAction === 'whatsapp' ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onConfirm(selectedFormat, 'whatsapp')}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 text-white px-4 py-2 text-xs sm:text-sm font-bold shadow-sm hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-60"
              >
                {isBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MessageCircle className="h-4 w-4" />
                )}
                <span>WhatsApp Share</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onConfirm(selectedFormat, 'download')}
                className="flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2 text-xs sm:text-sm font-bold shadow-sm hover:bg-slate-800 dark:hover:bg-white transition-colors cursor-pointer disabled:opacity-60"
              >
                {isBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>Download PDF</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
