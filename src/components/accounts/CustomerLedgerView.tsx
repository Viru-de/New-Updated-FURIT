import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../../services/db';
import { getCustomerLedger, getCustomerCrateStatement } from '../../services/accounting';
import { formatCurrency, formatDate, parseStrictIsoDate, toIsoDate, getTodayIso, formatCompanySignature } from '../../utils/formatters';
import { DatePickerInput } from '../common/DatePickerInput';
import { DateRangeFilterControls } from '../common/DateRangeFilterControls';
import { CreditSaleModal } from './CreditSaleModal';
import { ReceiptModal } from './ReceiptModal';
import { SaleProceedsModal } from './SaleProceedsModal';
import { CreditSale, Customer, LedgerEntry, Receipt, SaleProceeds } from '../../types';
import { Download, Printer, Plus, Phone, MapPin, CreditCard, ShoppingBag, Edit2, Building2, Box, User, ArrowLeft, Search, X, MessageCircle, Loader2, Eye, EyeOff, StickyNote } from 'lucide-react';
import { CustomerAvatar, getCustomerInitials } from '../common/CustomerAvatar';
import { CustomerAutocomplete } from '../common/CustomerAutocomplete';
import { SearchCustomerModal } from '../modals/SearchCustomerModal';
import { exportCustomerLedger } from '../../utils/excelEngine';
import {
  ChooseLedgerPrintFormatModal,
  LedgerStatementPrintFormat,
} from '../common/ChooseLedgerPrintFormatModal';
import { PrintBusinessHeader } from '../common/PrintBusinessHeader';
import { CustomerLedgerPrintModal } from '../print/CustomerLedgerPrintModal';
import { QuantityInput } from '../common/QuantityInput';
import {
  formatCustomerLedgerShortParticulars,
  normalizeCustomerLedgerSaleHeading,
  sanitizeOpeningBalanceLabel,
  stripLedgerCrateInOut,
} from '../../utils/shortPrintUtils';
import { customerHasType } from '../../utils/customerTypeUtils';
import { normalizeAccountNo1 } from '../../utils/customerAccountUtils';
import { sortLedgerEntriesNewestFirst } from '../../utils/transactionSort';

interface CustomerLedgerViewProps {
  initialCustomerId?: string;
  onNavigateToCrate?: (customerId: string) => void;
  onBackToReports?: () => void;
}

function getCustomerLedgerParticularsHeading(entry: LedgerEntry, csRecord?: CreditSale): string {
  if (
    entry.referenceType === 'Credit Sale' ||
    entry.referenceType === 'Group Sale' ||
    /^(?:Group|Credit)\s+Sale\b/i.test((entry.particulars || '').trim())
  ) {
    return normalizeCustomerLedgerSaleHeading(
      csRecord?.creditSaleNo || entry.referenceNo,
      entry.particulars
    );
  }
  return entry.particulars;
}

function getCustomerLedgerDisplayNote(notes?: string): string {
  const trimmed = (notes || '').trim();
  if (!trimmed) return '';
  if (
    /^Group\s+Sale(?:\s+on\s+(?:\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}|\d{4}[-\/]\d{1,2}[-\/]\d{1,2})|\s*\((?:\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}|\d{4}[-\/]\d{1,2}[-\/]\d{1,2})\))?$/i.test(
      trimmed
    )
  ) {
    return '';
  }
  return notes || '';
}

export const CustomerLedgerView: React.FC<CustomerLedgerViewProps> = ({
  initialCustomerId,
  onNavigateToCrate,
  onBackToReports,
}) => {
  const [refreshKey, setRefreshKey] = useState(0);
  const customers = db.getActiveCustomers();
  const creditSaleCustomers = useMemo(
    () => customers.filter((c) => customerHasType(c, 'credit_sale')),
    [customers]
  );
  const [selectedCustomerId, setSelectedCustomerId] = useState(
    initialCustomerId || ''
  );
  const [isSearchCustomerOpen, setIsSearchCustomerOpen] = useState(false);

  useEffect(() => {
    const unsub = db.subscribe(() => {
      setRefreshKey((k) => k + 1);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (initialCustomerId) {
      setSelectedCustomerId(initialCustomerId);
    }
  }, [initialCustomerId]);

  const [filterStartDate, setFilterStartDate] = useState('');
  const [filterEndDate, setFilterEndDate] = useState('');

  // Modals from ledger
  const [isCreditSaleOpen, setIsCreditSaleOpen] = useState(false);
  const [editingCreditSale, setEditingCreditSale] = useState<CreditSale | null>(null);

  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [editingReceipt, setEditingReceipt] = useState<Receipt | null>(null);

  const [isSaleProceedsOpen, setIsSaleProceedsOpen] = useState(false);
  const [editingSaleProceeds, setEditingSaleProceeds] = useState<SaleProceeds | null>(null);

  const [isEditCustomerObOpen, setIsEditCustomerObOpen] = useState(false);
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState(false);
  const [previewInitialFormat, setPreviewInitialFormat] =
    useState<LedgerStatementPrintFormat>('a4');
  const [previewAutoAction, setPreviewAutoAction] = useState<{
    type: 'download' | 'whatsapp';
    nonce: number;
  } | null>(null);
  const [isFormatChooserOpen, setIsFormatChooserOpen] = useState(false);
  const [formatChooserAction, setFormatChooserAction] = useState<'download' | 'whatsapp'>('download');
  const [custObDate, setCustObDate] = useState('');
  const [custObAmount, setCustObAmount] = useState<number | ''>('');
  const [custObType, setCustObType] = useState<'debit' | 'credit'>('debit');

  const activeCustomer = selectedCustomerId
    ? customers.find((c) => c.id === selectedCustomerId) || db.getCustomerById(selectedCustomerId) || null
    : null;
  const [showCustomerNote, setShowCustomerNote] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('erp_ledger_show_customer_note');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const handleToggleShowCustomerNote = () => {
    setShowCustomerNote((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('erp_ledger_show_customer_note', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const activeCustomerAddressLine = activeCustomer
    ? [activeCustomer.address?.trim(), activeCustomer.city?.trim(), activeCustomer.state?.trim()]
        .filter(Boolean)
        .join(', ')
    : '';
  const activeCustomerNote = (activeCustomer?.notes || '').trim();
  const shouldShowActiveCustomerNote = Boolean(showCustomerNote && activeCustomerNote);
  const profiles = db.getCompanyProfiles();
  const defaultProfile = db.getDefaultProfile() || profiles[0];
  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    defaultProfile?.id || profiles[0]?.id || ''
  );
  const currentProfile = profiles.find((p) => p.id === selectedProfileId) || defaultProfile || profiles[0];

  const startIso = parseStrictIsoDate(filterStartDate);
  const endIso = parseStrictIsoDate(filterEndDate);

  const ledger = activeCustomer
    ? getCustomerLedger(activeCustomer.id, {
        startDate: startIso || undefined,
        endDate: endIso || undefined,
      })
    : { customer: undefined, entries: [], closingBalance: 0, totalDebit: 0, totalCredit: 0 };
  const displayEntries = useMemo(
    () => sortLedgerEntriesNewestFirst(ledger.entries),
    [ledger.entries]
  );

  const isSameSingleDay = Boolean(startIso && endIso && startIso === endIso);
  const allEntryDates = ledger.entries
    .map((e) => toIsoDate(e.date))
    .filter(Boolean)
    .sort();
  const firstAllTimeDate = allEntryDates[0];
  const lastAllTimeDate = allEntryDates[allEntryDates.length - 1];
  const printedDateLabel = isSameSingleDay
    ? formatDate(startIso)
    : startIso && endIso
    ? `${formatDate(startIso)} To ${formatDate(endIso)}`
    : startIso
    ? `From ${formatDate(startIso)}`
    : endIso
    ? `Up to ${formatDate(endIso)}`
    : firstAllTimeDate && lastAllTimeDate
    ? firstAllTimeDate === lastAllTimeDate
      ? formatDate(firstAllTimeDate)
      : `${formatDate(firstAllTimeDate)} To ${formatDate(lastAllTimeDate)}`
    : 'All Transactions';

  const crateStatement = activeCustomer
    ? getCustomerCrateStatement(activeCustomer.id, {
        startDate: startIso || undefined,
        endDate: endIso || undefined,
      })
    : null;
  const crateBalance = crateStatement ? crateStatement.closingCrates : 0;

  const creditSalesMap = useMemo(() => {
    const map = new Map<string, CreditSale>();
    for (const cs of db.getCreditSales()) {
      map.set(cs.id, cs);
    }
    return map;
  }, [refreshKey]);

  const cashSalesMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof db.getCashSales>[number]>();
    for (const cs of db.getCashSales()) {
      map.set(cs.id, cs);
    }
    return map;
  }, [refreshKey]);

  const saleProceedsMap = useMemo(() => {
    const map = new Map<string, SaleProceeds>();
    for (const sp of db.getSaleProceeds()) {
      map.set(sp.id, sp);
    }
    return map;
  }, [refreshKey]);

  const receiptsMap = useMemo(() => {
    const map = new Map<string, Receipt>();
    for (const r of db.getReceipts()) {
      map.set(r.id, r);
    }
    return map;
  }, [refreshKey]);

  const totalQty = useMemo(() => {
    return Math.round(
      ledger.entries.reduce((sum, entry) => {
        if (entry.referenceType === 'Opening Balance' || entry.referenceType === 'Receipt') return sum;
        if (entry.subDetails?.items && entry.subDetails.items.length > 0) {
          return sum + entry.subDetails.items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
        }
        return sum + (Number(entry.subDetails?.qty) || 0);
      }, 0) * 1000
    ) / 1000;
  }, [ledger.entries]);

  const handleEditEntry = (entry: LedgerEntry) => {
    if (entry.referenceType === 'Opening Balance') {
      if (!activeCustomer) return;
      setCustObDate(activeCustomer.createdAt ? activeCustomer.createdAt.split('T')[0] : getTodayIso());
      setCustObAmount(activeCustomer.openingBalance);
      setCustObType(activeCustomer.openingBalanceType || 'debit');
      setIsEditCustomerObOpen(true);
      return;
    }

    if (entry.referenceType === 'Credit Sale' || entry.referenceType === 'Group Sale') {
      const cs = db.getCreditSales().find((s) => s.id === entry.referenceId || s.id === entry.id);
      if (cs) {
        setEditingCreditSale(cs);
        setIsCreditSaleOpen(true);
      }
      return;
    }

    if (entry.referenceType === 'Receipt') {
      const r = db.getReceipts().find((rec) => rec.id === entry.referenceId || rec.id === entry.id);
      if (r) {
        setEditingReceipt(r);
        setIsReceiptOpen(true);
      }
      return;
    }

    if (entry.referenceType === 'Sale Proceeds') {
      const sp = db.getSaleProceeds().find((s) => s.id === entry.referenceId || s.id === entry.id);
      if (sp) {
        setEditingSaleProceeds(sp);
        setIsSaleProceedsOpen(true);
      }
      return;
    }
  };

  const handleSaveCustomerOb = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCustomer) return;
    const updated: Customer = {
      ...activeCustomer,
      openingBalance: Number(custObAmount) || 0,
      openingBalanceType: custObType,
      createdAt: custObDate ? `${custObDate}T00:00:00.000Z` : activeCustomer.createdAt,
    };
    db.saveCustomer(updated);
    setIsEditCustomerObOpen(false);
    setRefreshKey((k) => k + 1);
  };

  const handleExportCsv = () => {
    if (!activeCustomer) return;
    const headers = ['Date', 'Particulars', 'Debit (₹)', 'Credit (₹)', 'Balance (₹)'];
    const rows = ledger.entries.map((e) => [
      formatDate(e.date),
      `"${e.particulars}"`,
      e.debit !== null ? e.debit.toFixed(2) : '',
      e.credit !== null ? e.credit.toFixed(2) : '',
      e.balance.toFixed(2),
    ]);
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Customer_Ledger_${activeCustomer.name}_${getTodayIso()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Header and Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div className="flex flex-wrap items-center gap-3">
          {onBackToReports && (
            <button
              type="button"
              onClick={onBackToReports}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Accounting Reports</span>
            </button>
          )}
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Customer Ledger Statement
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() => setIsCreditSaleOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            <ShoppingBag className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" /> + Credit Sale
          </button>
          <button
            type="button"
            onClick={() => setIsReceiptOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            <CreditCard className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> + Receipt
          </button>
          <button
            type="button"
            disabled={!activeCustomer}
            onClick={() => activeCustomer && exportCustomerLedger(activeCustomer.id)}
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold transition-colors ${
              !activeCustomer
                ? 'opacity-40 cursor-not-allowed bg-slate-100 text-slate-400 dark:bg-slate-800/40 dark:border-slate-800 dark:text-slate-500'
                : 'bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer shadow-2xs'
            }`}
          >
            <Download className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> Export Excel
          </button>
          <button
            type="button"
            disabled={!activeCustomer}
            onClick={handleExportCsv}
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold transition-colors ${
              !activeCustomer
                ? 'opacity-40 cursor-not-allowed bg-slate-100 text-slate-400 dark:bg-slate-800/40 dark:border-slate-800 dark:text-slate-500'
                : 'bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer'
            }`}
          >
            <Download className="h-3.5 w-3.5 shrink-0" /> CSV
          </button>
          <div className="flex items-center gap-1.5 shrink-0 no-print">
            <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <select
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Select Billing Profile for Statement Header"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.hindiName ? `(${p.hindiName})` : ''}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={!activeCustomer}
            aria-pressed={showCustomerNote}
            onClick={handleToggleShowCustomerNote}
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              !activeCustomer
                ? 'opacity-40 cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-500'
                : showCustomerNote
                ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200 dark:hover:bg-amber-950/70 cursor-pointer shadow-2xs'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer shadow-2xs'
            }`}
            title={
              showCustomerNote
                ? 'Hide customer note from statement and print'
                : 'Show customer note next to address in statement and print'
            }
          >
            {showCustomerNote ? (
              <EyeOff className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Eye className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>{showCustomerNote ? 'Hide Note' : 'Show Note'}</span>
          </button>
          {activeCustomer && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={Boolean(previewAutoAction)}
                onClick={() => {
                  setFormatChooserAction('whatsapp');
                  setIsFormatChooserOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60 transition-colors cursor-pointer"
                title="Choose statement format and share PDF on WhatsApp"
              >
                {previewAutoAction?.type === 'whatsapp' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{previewAutoAction?.type === 'whatsapp' ? 'Sharing...' : 'WhatsApp Share'}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(previewAutoAction)}
                onClick={() => {
                  setFormatChooserAction('download');
                  setIsFormatChooserOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-2xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors cursor-pointer"
                title="Choose statement format and download PDF"
              >
                {previewAutoAction?.type === 'download' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
                ) : (
                  <Download className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                )}
                <span>{previewAutoAction?.type === 'download' ? 'Downloading...' : 'Download PDF'}</span>
              </button>
            </div>
          )}
          <button
            type="button"
            disabled={!activeCustomer}
            onClick={() => {
              setPreviewInitialFormat('a4');
              setPreviewAutoAction(null);
              setIsPrintPreviewOpen(true);
            }}
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold shadow-2xs transition-colors ${
              !activeCustomer
                ? 'opacity-40 cursor-not-allowed border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-600'
                : 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700 dark:border-indigo-500 dark:bg-indigo-600 dark:hover:bg-indigo-500 cursor-pointer'
            }`}
            title="Open Print Preview (A5 Long ST, A5 Short ST, A4 Long ST, A4 Short ST), WhatsApp Share, PDF, and Print"
          >
            <Printer className="h-3.5 w-3.5 shrink-0" /> Print Preview
          </button>
        </div>
      </div>

      {/* 1. Customer Selection Bar & Date Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900 no-print">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-72">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Select Customer
            </label>
            <CustomerAutocomplete
              valueCustomerId={selectedCustomerId}
              onChange={(c) => {
                setSelectedCustomerId(c ? c.id : '');
              }}
              customerType="credit_sale"
              searchMode="name_and_account"
              placeholder="Search by Customer Name or Account No..."
            />
          </div>

          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setIsSearchCustomerOpen(true)}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] rounded-lg bg-emerald-600 px-4 sm:px-5 py-2 text-xs sm:text-[13px] font-bold text-white shadow-xs hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500 cursor-pointer transition-all whitespace-nowrap shrink-0"
            >
              <Search className="h-4 w-4 shrink-0" />
              <span>Search Customer</span>
            </button>
          </div>

          {selectedCustomerId && (
            <button
              type="button"
              onClick={() => setSelectedCustomerId('')}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer shadow-2xs transition-colors whitespace-nowrap shrink-0"
              title="Clear selected customer"
            >
              <X className="h-3.5 w-3.5 text-rose-500 shrink-0" />
              <span>Clear</span>
            </button>
          )}

          <div className="flex flex-wrap items-end gap-2.5 flex-1">
            <DateRangeFilterControls
              dateFrom={filterStartDate}
              dateTo={filterEndDate}
              onDateFromChange={setFilterStartDate}
              onDateToChange={setFilterEndDate}
              onSelectToday={() => {
                const today = getTodayIso();
                setFilterStartDate(today);
                setFilterEndDate(today);
              }}
              onResetAllTime={() => {
                setFilterStartDate('');
                setFilterEndDate('');
              }}
            />

            {onNavigateToCrate && activeCustomer && (
              <button
                type="button"
                onClick={() => onNavigateToCrate(activeCustomer.id)}
                className="ml-auto flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300 cursor-pointer"
              >
                <Box className="h-3.5 w-3.5" />
                <span>Crate Statement →</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2. Customer Ledger Statement — Customer Profile or Selection Prompt */}
      {activeCustomer ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs relative overflow-hidden transition-all no-print">
          {/* Top border accent line */}
          <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-emerald-500 via-teal-500 to-blue-600" />

          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-5 sm:gap-6 pt-1">
            {/* Left Section: Large Photo + Comprehensive Non-Empty Details */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5 sm:gap-6 min-w-0 flex-1">
              {/* Prominent Large Customer Photo */}
              <div className="relative shrink-0">
                <div className="w-24 h-24 sm:w-28 sm:h-28 md:w-32 md:h-32 rounded-2xl border-2 border-emerald-500/40 dark:border-emerald-500/30 shadow-md overflow-hidden bg-slate-100 dark:bg-slate-800 flex items-center justify-center select-none ring-4 ring-emerald-50 dark:ring-emerald-950/40">
                  {activeCustomer.photo ? (
                    <img
                      src={activeCustomer.photo}
                      alt={activeCustomer.name}
                      className="w-full h-full object-cover"
                      loading="eager"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-emerald-50 to-teal-100/70 dark:from-slate-800 dark:to-emerald-950/50 text-emerald-800 dark:text-emerald-200">
                      <span className="font-mono-numbers text-3xl sm:text-4xl font-extrabold tracking-tight">
                        {getCustomerInitials(activeCustomer.name)}
                      </span>
                      <span className="text-[10px] font-semibold text-emerald-700/80 dark:text-emerald-300/80 uppercase tracking-wider mt-1">
                        No Photo
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Customer Details Content */}
              <div className="min-w-0 space-y-2.5 flex-1">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight leading-tight">
                      {activeCustomer.name}
                    </h3>
                  </div>

                  {/* Description (only if non-empty; saved customer note is shown next to address) */}
                  {activeCustomer.description?.trim() && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 italic">
                      "{activeCustomer.description.trim()}"
                    </p>
                  )}

                  {/* Contact Person (only if non-empty) */}
                  {activeCustomer.contactPerson && activeCustomer.contactPerson.trim() && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 font-medium">
                      <span className="text-slate-400">Contact:</span> {activeCustomer.contactPerson.trim()}
                    </p>
                  )}
                </div>

                {/* Details Badges / Info Grid (Only non-empty fields displayed) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-300">
                  {/* Phone / Mobile (only if non-empty) */}
                  {activeCustomer.mobile && activeCustomer.mobile.trim() ? (
                    <div className="flex items-center gap-2.5">
                      <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 shrink-0">
                        <Phone className="h-4 w-4" />
                      </span>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block leading-3">Phone / Mobile</span>
                        <span className="font-semibold text-slate-900 dark:text-white font-mono-numbers text-xs sm:text-sm">
                          <a href={`tel:${activeCustomer.mobile.trim()}`} className="hover:underline">
                            {activeCustomer.mobile.trim()}
                          </a>
                        </span>
                        {activeCustomer.altMobile && activeCustomer.altMobile.trim() && (
                          <span className="font-semibold text-slate-900 dark:text-white font-mono-numbers text-xs sm:text-sm ml-1">
                            / <a href={`tel:${activeCustomer.altMobile.trim()}`} className="hover:underline">{activeCustomer.altMobile.trim()}</a>
                          </span>
                        )}
                      </div>
                    </div>
                  ) : activeCustomer.altMobile && activeCustomer.altMobile.trim() ? (
                    <div className="flex items-center gap-2.5">
                      <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 shrink-0">
                        <Phone className="h-4 w-4" />
                      </span>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block leading-3">Alternate Mobile</span>
                        <span className="font-semibold text-slate-900 dark:text-white font-mono-numbers text-xs sm:text-sm">
                          <a href={`tel:${activeCustomer.altMobile.trim()}`} className="hover:underline">
                            {activeCustomer.altMobile.trim()}
                          </a>
                        </span>
                      </div>
                    </div>
                  ) : null}

                  {/* Account No. (only if non-empty, displayed beside/below phone number) */}
                  {normalizeAccountNo1(activeCustomer.accountNo1) ? (
                    <div className="flex items-center gap-2.5">
                      <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-600 shrink-0">
                        <CreditCard className="h-4 w-4" />
                      </span>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block leading-3">
                          Account No.
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white font-mono-numbers text-xs sm:text-sm">
                          {normalizeAccountNo1(activeCustomer.accountNo1)}
                        </span>
                      </div>
                    </div>
                  ) : null}

                  {/* Address & City + Customer Note (visually separated, side by side) */}
                  {Boolean(activeCustomerAddressLine || shouldShowActiveCustomerNote) && (
                    <div
                      className={`flex flex-wrap items-center gap-3 ${
                        activeCustomerAddressLine && shouldShowActiveCustomerNote ? 'sm:col-span-2' : ''
                      }`}
                    >
                      {activeCustomerAddressLine && (
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 shrink-0">
                            <MapPin className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <span className="text-[10px] uppercase font-bold text-slate-400 block leading-3">Address & City</span>
                            <span className="font-semibold text-slate-900 dark:text-white break-words block text-xs sm:text-sm">
                              {activeCustomerAddressLine}
                            </span>
                          </div>
                        </div>
                      )}
                      {shouldShowActiveCustomerNote && (
                        <div
                          data-customer-ledger-note="true"
                          className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 min-w-0 max-w-full dark:border-amber-800/70 dark:bg-amber-950/35"
                        >
                          <StickyNote className="h-3.5 w-3.5 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          <div className="min-w-0">
                            <span className="text-[10px] uppercase font-bold text-amber-700 dark:text-amber-400 block leading-3">
                              Note
                            </span>
                            <span className="text-xs sm:text-[13px] font-semibold text-amber-950 dark:text-amber-100 break-words block leading-snug">
                              {activeCustomerNote}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Aadhaar Number (only if non-empty, NO GSTIN) */}
                  {activeCustomer.aadhaarNo && activeCustomer.aadhaarNo.trim() && (
                    <div className="flex items-center gap-2.5">
                      <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-purple-50 dark:bg-purple-950/50 text-purple-600 shrink-0">
                        <CreditCard className="h-4 w-4" />
                      </span>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block leading-3">
                          Aadhaar Number
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200 font-mono-numbers text-xs">
                          {activeCustomer.aadhaarNo.trim()}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Opening Crates (only if non-empty and non-zero) */}
                  {Boolean(activeCustomer.openingCrateBalance) && (
                    <div className="flex items-center gap-2.5">
                      <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-600 shrink-0">
                        <Box className="h-4 w-4" />
                      </span>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block leading-3">Opening Crate Balance</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200 font-mono-numbers text-xs">
                          {activeCustomer.openingCrateBalance} Crates
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Prominent Current Balance in Top-Right Corner */}
            <div className="w-full lg:w-72 shrink-0 flex flex-col justify-between bg-slate-50 erp-dark-panel p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-700/60 shadow-2xs">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-200">
                    {(filterStartDate || filterEndDate) ? 'Balance' : 'Current Balance'}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      ledger.closingBalance > 0
                        ? 'bg-rose-100 text-rose-800 dark:bg-[#131d31] dark:text-rose-300 dark:border dark:border-rose-400/50'
                        : ledger.closingBalance < 0
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-[#131d31] dark:text-emerald-300 dark:border dark:border-emerald-400/50'
                        : 'bg-slate-200 text-slate-700 dark:bg-[#131d31] dark:text-slate-200 dark:border dark:border-slate-500'
                    }`}
                  >
                    {ledger.closingBalance > 0 ? 'Dr · Due' : ledger.closingBalance < 0 ? 'Cr · Advance' : 'Settled'}
                  </span>
                </div>

                <div
                  className={`mt-1 font-mono-numbers text-2xl sm:text-3xl font-black tracking-tight ${
                    ledger.closingBalance > 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : ledger.closingBalance < 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {formatCurrency(ledger.closingBalance)}
                </div>
              </div>

              {/* Summary totals inside balance box */}
              <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700 text-[11px] space-y-1.5 text-slate-500 font-mono-numbers">
                {(filterStartDate || filterEndDate) && ledger.periodOpeningBalance !== undefined && (
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="uppercase tracking-wider text-slate-400">Opening (b/f)</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {formatCurrency(ledger.periodOpeningBalance)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <span className="block text-[9px] uppercase tracking-wider text-slate-400">Total Debit</span>
                    <span className="font-bold text-rose-600 dark:text-rose-400">{formatCurrency(ledger.totalDebit)}</span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[9px] uppercase tracking-wider text-slate-400">Total Credit</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(ledger.totalCredit)}</span>
                  </div>
                </div>
                {(filterStartDate || filterEndDate) && ledger.overallClosingBalance !== undefined && (
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/60 dark:border-slate-700/60 text-[10px]">
                    <span className="uppercase tracking-wider text-slate-400">All-Time Due</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {formatCurrency(ledger.overallClosingBalance)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 p-8 sm:p-12 text-center bg-white dark:bg-slate-900 shadow-2xs no-print">
          <div className="w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center mb-3">
            <User className="h-7 w-7" />
          </div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Please Select a Customer
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto mt-1 mb-4">
            Type or search by Customer Name or Account No. above to view their customer profile, balance, and complete transaction ledger.
          </p>
          {creditSaleCustomers.length > 0 && (
            <div className="flex flex-wrap justify-center gap-2">
              {creditSaleCustomers.slice(0, 6).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCustomerId(c.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                >
                  <CustomerAvatar photo={c.photo} name={c.name} size="xs" />
                  <span>{c.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Ledger Table Container (Used for on-screen viewing, PDF generation, and printing) */}
      <div
        id="ledger-print-area"
        className="rounded-xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900 overflow-hidden"
      >
        {/* Printable Traditional Mandi Statement Header (matches company profile) */}
        <div className="hidden print:block px-3 pt-1 pb-1.5 text-center mb-1">
          <PrintBusinessHeader profile={currentProfile} variant="ledger-centered" ledgerHeaderReadableSize />
          <div className="my-1 text-xs font-bold uppercase tracking-widest border-b border-t border-black py-0.5 inline-block">
            CUSTOMER LEDGER STATEMENT
          </div>
          <div className="flex justify-between items-start text-xs mt-1.5 text-left pt-1">
            <div className="max-w-[65%] min-w-0">
              <div className="font-bold text-sm">M/s: {activeCustomer?.name || 'Customer'}</div>
              {(activeCustomerAddressLine || shouldShowActiveCustomerNote) && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-black leading-snug">
                  {activeCustomerAddressLine && (
                    <span className="font-semibold break-words">{activeCustomerAddressLine}</span>
                  )}
                  {shouldShowActiveCustomerNote && (
                    <span
                      data-customer-ledger-note="true"
                      className="inline-flex items-baseline gap-1 rounded-sm border border-black/60 px-1.5 py-0.5 font-semibold text-black break-words max-w-full"
                    >
                      <span className="font-extrabold uppercase tracking-wide shrink-0">Note:</span>
                      <span className="break-words">{activeCustomerNote}</span>
                    </span>
                  )}
                </div>
              )}
            </div>
            <div className="text-right">
              <div>DATE: <strong>{printedDateLabel}</strong></div>
              {(startIso || endIso) ? (
                <div className="text-[11px]">Period: {printedDateLabel}</div>
              ) : (
                <div className="text-[11px]">Period: Complete Statement (All Transactions)</div>
              )}
              <div className="mt-1 font-bold">
                Closing Balance: <strong>{formatCurrency(ledger.closingBalance)}</strong>
              </div>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full print:table-fixed text-left text-sm border-collapse bg-white dark:bg-slate-900">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100 text-[11px] print:text-[13.5px] font-bold print:font-extrabold uppercase tracking-wider text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                <th className="px-3 py-3 print:px-2 print:py-2 w-24 print:w-[94px] text-slate-800 dark:text-slate-100 font-bold print:font-extrabold whitespace-nowrap">Date</th>
                <th className="px-3.5 py-3 print:px-2.5 print:py-2 min-w-[260px] print:min-w-0 text-slate-800 dark:text-slate-100 font-bold print:font-extrabold">Particulars / Transaction</th>
                <th className="px-3 py-3 print:px-2 print:py-2 text-right w-24 print:w-[104px] text-slate-800 dark:text-slate-100 font-bold print:font-extrabold whitespace-nowrap">Debit (Dr)</th>
                <th className="px-3 py-3 print:px-2 print:py-2 text-right w-24 print:w-[104px] text-slate-800 dark:text-slate-100 font-bold print:font-extrabold whitespace-nowrap">Credit (Cr)</th>
                <th className="px-3 py-3 print:px-2 print:py-2 text-right w-28 print:w-[116px] text-slate-800 dark:text-slate-100 font-bold print:font-extrabold whitespace-nowrap">Balance (₹)</th>
                <th className="px-3 py-3 text-center w-20 text-slate-800 dark:text-slate-100 font-bold no-print whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
              {displayEntries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs print:text-[13px] print:font-bold text-slate-500 dark:text-slate-400">
                    {activeCustomer
                      ? 'No transactions found for this customer.'
                      : 'Please search and select a customer above to view their transaction ledger.'}
                  </td>
                </tr>
              ) : (
                displayEntries.map((entry) => {
                  const isOb = entry.referenceType === 'Opening Balance';
                  const isCreditOrGroupSale =
                    entry.referenceType === 'Credit Sale' || entry.referenceType === 'Group Sale';
                  const csRecord = isCreditOrGroupSale
                    ? creditSalesMap.get(entry.referenceId || entry.id)
                    : undefined;
                  const displayParticulars = getCustomerLedgerParticularsHeading(entry, csRecord);
                  const displayNotes = getCustomerLedgerDisplayNote(entry.notes);
                  const cleanPrintParticulars = stripLedgerCrateInOut(displayParticulars) || displayParticulars;
                  const cleanPrintNotes = displayNotes ? stripLedgerCrateInOut(displayNotes) : '';
                  return (
                    <tr
                      key={entry.id}
                      className={`hover:bg-slate-50/60 transition-colors dark:hover:bg-slate-800/50 ${
                        isOb ? 'bg-amber-50/40 font-medium print:font-bold dark:bg-amber-950/30' : ''
                      }`}
                    >
                      <td className="px-3 py-3 print:px-2 print:py-2 font-mono-numbers text-xs print:text-[13px] print:font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap align-top tabular-nums">
                        {formatDate(entry.date)}
                      </td>
                      <td className="px-3.5 py-3 print:px-2.5 print:py-2 text-slate-900 dark:text-slate-100 align-top min-w-[260px] print:min-w-0">
                        <div
                          className={`font-bold text-sm sm:text-[15px] print:text-[13px] tracking-tight leading-snug ${
                            !isOb && displayParticulars.length <= 32 ? 'whitespace-nowrap' : ''
                          } ${isOb ? 'text-amber-900 dark:text-amber-200 font-bold' : 'text-slate-950 dark:text-slate-100'}`}
                        >
                          <span className="print:hidden">{displayParticulars}</span>
                          <span className="hidden print:inline">{cleanPrintParticulars}</span>
                        </div>
                        {entry.subDetails?.items && entry.subDetails.items.length > 0 && (
                          <div className="mt-1 space-y-0.5 print:space-y-0.5">
                            {entry.subDetails.items.map((it, itemIdx) => (
                              <div
                                key={itemIdx}
                                className="text-xs sm:text-[13px] print:text-[13px] font-medium print:font-bold text-slate-800 dark:text-slate-200 leading-snug break-words"
                              >
                                <span className="font-semibold print:font-bold text-slate-900 dark:text-slate-100">{it.name}</span>{' '}
                                <span className="whitespace-nowrap">
                                  <span className="text-slate-400 dark:text-slate-500 mr-1">—</span>
                                  <span className="font-mono-numbers print:font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                                    <span className="print:hidden">{it.qty} {it.unit} / ₹{it.rate}</span>
                                    <span className="hidden print:inline">{it.qty} {it.unit} / ₹{it.rate}</span>
                                  </span>
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                        {entry.subDetails?.expenses && entry.subDetails.expenses.length > 0 && (
                          <div className="mt-1 text-xs sm:text-[12.5px] print:text-[13px] font-medium print:font-bold text-slate-700 dark:text-slate-300 leading-snug">
                            <span className="font-semibold print:font-bold text-rose-700 dark:text-rose-400">Expenses:</span>{' '}
                            {entry.subDetails.expenses.map((e) => `${e.name} ₹${e.amount}`).join(' · ')}
                          </div>
                        )}
                        {displayNotes && (
                          <div className="mt-1 text-xs print:text-[13px] print:font-bold text-slate-600 dark:text-slate-400 italic">
                            <span className="print:hidden">Note: {displayNotes}</span>
                            {cleanPrintNotes && <span className="hidden print:inline">Note: {cleanPrintNotes}</span>}
                          </div>
                        )}
                      </td>
                      {/* Debit cell */}
                      <td className="px-3 py-3 print:px-2 print:py-2 text-right font-mono-numbers text-xs sm:text-sm print:text-[13px] font-semibold print:font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap align-top">
                        {entry.debit !== null ? formatCurrency(entry.debit) : ''}
                      </td>
                      {/* Credit cell */}
                      <td className="px-3 py-3 print:px-2 print:py-2 text-right font-mono-numbers text-xs sm:text-sm print:text-[13px] font-semibold print:font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap align-top">
                        {entry.credit !== null ? formatCurrency(entry.credit) : ''}
                      </td>
                      {/* Balance cell */}
                      <td className="px-3 py-3 print:px-2 print:py-2 text-right font-mono-numbers text-xs sm:text-sm print:text-[13px] font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap align-top">
                        {formatCurrency(entry.balance)}
                      </td>
                      <td className="px-3 py-3 text-center no-print whitespace-nowrap align-top">
                        <button
                          type="button"
                          onClick={() => handleEditEntry(entry)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-emerald-500 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-emerald-500 dark:hover:text-emerald-400 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                          title="Edit Transaction"
                        >
                          <Edit2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>Edit</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-100 font-bold print:font-extrabold dark:border-slate-700 dark:bg-slate-800/90">
                <td colSpan={2} className="px-3.5 py-3 print:px-2 print:py-2 text-xs print:text-[13.5px] uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  Total Debits & Credits
                </td>
                <td className="px-3 py-3 print:px-2 print:py-2 text-right font-mono-numbers text-sm print:text-[13.5px] text-rose-600 dark:text-rose-400 whitespace-nowrap tabular-nums">
                  {ledger.totalDebit > 0 ? formatCurrency(ledger.totalDebit) : ''}
                </td>
                <td className="px-3 py-3 print:px-2 print:py-2 text-right font-mono-numbers text-sm print:text-[13.5px] text-emerald-600 dark:text-emerald-400 whitespace-nowrap tabular-nums">
                  {ledger.totalCredit > 0 ? formatCurrency(ledger.totalCredit) : ''}
                </td>
                <td className="px-3 py-3 print:px-2 print:py-2 text-right font-mono-numbers text-base print:text-[15px] text-slate-900 dark:text-slate-100 font-extrabold print:font-black whitespace-nowrap tabular-nums">
                  {formatCurrency(ledger.closingBalance)}
                </td>
                <td className="no-print"></td>
              </tr>
              <tr className="hidden print:table-row ledger-closing-meta-row bg-white text-black">
                <td colSpan={5} className="ledger-closing-meta-cell px-2 pt-2 pb-1 bg-white text-black">
                  <div className="flex justify-end items-baseline gap-6 pb-1.5">
                    <span className="sp-closing-label text-[14.5px] font-extrabold uppercase tracking-wide text-black">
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
                  <div className="flex justify-end items-end text-[10.5px] pt-1.5">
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

        {/* Bottom Banner (On-screen) */}
        <div className="no-print flex flex-col sm:flex-row items-center justify-between border-t border-slate-200 bg-slate-50 erp-dark-panel px-6 py-4">
          <div className="text-xs text-slate-600 dark:text-slate-400">
            {startIso || endIso
              ? 'Balance reflects transactions for the selected date range (including opening balance brought forward).'
              : 'Net balance is calculated dynamically from all historical transactions.'}
          </div>
          <div className="flex items-center gap-3 mt-2 sm:mt-0">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Customer Outstanding:
            </span>
            <span
              className={`font-mono-numbers text-lg font-extrabold ${
                ledger.closingBalance > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : ledger.closingBalance < 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {formatCurrency(ledger.closingBalance)}
            </span>
          </div>
        </div>

        {/* Software attribution (On-screen) */}
        <div className="no-print p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center text-xs">
          <div className="text-[8px] sm:text-[8.5px] text-left text-slate-500 dark:text-slate-400 font-mono">
            Software Developed by: {defaultProfile.softwareDevelopedBy || 'Klyia Technology'}
          </div>
        </div>
      </div>

      {/* Detailed Print Layout for Customer Ledger (Matches Sale Proceed Ledger & reference ledger print format) */}
      <div
        id="customer-ledger-detailed-print-area"
        data-theme-isolated="true"
        data-dynamic-page-numbers="true"
        className="hidden bg-white text-black print-bill-canvas sp-ledger-uniform-font max-w-[760px] w-full mx-auto pt-1.5 print:pt-1 px-3 pb-2"
        style={{ fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif" }}
      >
        {/* Header Layout: Centered Company Header, then Customer on Left & ACCOUNT DETAILS on Right */}
        <div className="pb-1.5 mb-1">
          <PrintBusinessHeader profile={currentProfile} variant="ledger-centered" ledgerHeaderReadableSize />
          <div className="flex justify-between items-end gap-4 pt-1">
            {/* Top-Left: M/s: Customer Name only */}
            <div className="max-w-[65%] min-w-0">
              <div className="sp-ledger-party-name text-[17px] font-extrabold text-black tracking-tight leading-tight">
                M/s: {activeCustomer?.name || 'Customer'}
              </div>
              {(activeCustomerAddressLine || shouldShowActiveCustomerNote) && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-black leading-snug">
                  {activeCustomerAddressLine && (
                    <span className="font-semibold text-black break-words">{activeCustomerAddressLine}</span>
                  )}
                  {shouldShowActiveCustomerNote && (
                    <span
                      data-customer-ledger-note="true"
                      className="inline-flex items-baseline gap-1 rounded-sm border border-black/60 px-1.5 py-0.5 bg-slate-50 print:bg-transparent font-semibold text-black break-words max-w-full"
                    >
                      <span className="font-extrabold uppercase tracking-wide shrink-0">Note:</span>
                      <span className="break-words">{activeCustomerNote}</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Top-Right: ACCOUNT DETAILS & Date Range */}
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

        {/* Ledger Table: DATE | PARTICULARS | DEBIT | CREDIT | BALANCE */}
        <div className="w-full overflow-visible">
          <table className="ledger-ref-table w-full table-fixed box-border text-left text-[13px] border-collapse bg-white text-black">
            <colgroup>
              <col style={{ width: '12.5%' }} />
              <col style={{ width: '47.5%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '14%' }} />
            </colgroup>
            <thead>
              <tr className="border-t border-b border-black bg-white text-[13.5px] font-extrabold uppercase tracking-wider text-black">
                <th className="py-2 px-1.5 text-left border-r border-black/35 whitespace-nowrap box-border">DATE</th>
                <th className="py-2 px-2 text-left border-r border-black/35 box-border">PARTICULARS</th>
                <th className="py-2 px-1.5 text-right border-r border-black/35 whitespace-nowrap box-border">DEBIT</th>
                <th className="py-2 px-1.5 text-right border-r border-black/35 whitespace-nowrap box-border">CREDIT</th>
                <th className="py-2 px-1.5 text-right whitespace-nowrap box-border">BALANCE</th>
              </tr>
            </thead>
            <tbody className="bg-white text-black">
              {ledger.entries.length === 0 ? (
                <tr className="border-b border-black/35">
                  <td colSpan={5} className="py-8 text-center text-[13px] font-bold text-black">
                    {activeCustomer
                      ? 'No transactions found for this customer in the selected period.'
                      : 'Please select a customer to view their detailed ledger statement.'}
                  </td>
                </tr>
              ) : (
                ledger.entries.map((entry) => {
                  const isOb = entry.referenceType === 'Opening Balance';
                  const refKey = entry.referenceId || entry.id;
                  const csRecord =
                    entry.referenceType === 'Credit Sale' || entry.referenceType === 'Group Sale'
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
                    entry.referenceType === 'Receipt'
                      ? receiptsMap.get(refKey)
                      : undefined;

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
                      ? Math.round(rawItems.reduce((s, it) => s + (Number(it.qty) || 0), 0) * 1000) / 1000
                      : spRecord
                      ? spRecord.quantity
                      : entry.subDetails?.qty || 0;

                  const txExpenses =
                    csRecord?.expenses?.length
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
                  const crateOutVal = csRecord?.crateOut ?? cashRecord?.crateOut ?? entry.subDetails?.crateOut ?? 0;
                  const crateInVal = csRecord?.crateIn ?? cashRecord?.crateIn ?? entry.subDetails?.crateIn ?? 0;
                  const crateNameVal = csRecord?.crateName || cashRecord?.crateName || spRecord?.crateName || '';

                  let crateLeft = '';
                  const crateParts: string[] = [];
                  if (crateMovements && crateMovements.length > 0) {
                    for (const m of crateMovements) {
                      if ((m.outQuantity || 0) > 0 || (m.inQuantity || 0) > 0) {
                        const sub: string[] = [];
                        if (m.outQuantity > 0) sub.push(`${m.outQuantity}`);
                        if (m.inQuantity > 0) sub.push(`${m.inQuantity}`);
                        const cleanCrateName = stripLedgerCrateInOut(m.crateName) || m.crateName;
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
                    const cleanCrateName = stripLedgerCrateInOut(crateNameVal) || crateNameVal;
                    crateLeft = `Crates${cleanCrateName ? ` (${cleanCrateName})` : ''}`;
                    crateParts.push(sub.join(', '));
                  }

                  const cleanPrimaryRef = stripLedgerCrateInOut(shortInfo.primaryRef);
                  const cleanAccountRef = stripLedgerCrateInOut(shortInfo.accountRef);
                  const cleanObLabel = stripLedgerCrateInOut(sanitizeOpeningBalanceLabel(entry.particulars)) || 'Opening Balance';

                  const debitVal = entry.debit !== null && entry.debit !== undefined && entry.debit > 0 ? Number(entry.debit).toFixed(2) : '';
                  const creditVal = entry.credit !== null && entry.credit !== undefined && entry.credit > 0 ? Number(entry.credit).toFixed(2) : '';
                  const balanceVal = entry.balance < 0 ? `(${Math.abs(entry.balance).toFixed(2)})` : Number(entry.balance).toFixed(2);

                  // Keep every normal transaction together as a single unbroken block.
                  // Only if a single transaction has > 24 items (exceeds one full A4 page) split it cleanly into 22-item chunks with repeated heading.
                  const ITEM_CHUNK_LIMIT = 24;
                  const ITEM_CHUNK_SIZE = 22;
                  const itemChunks: typeof rawItems[] =
                    rawItems.length > ITEM_CHUNK_LIMIT
                      ? Array.from(
                          { length: Math.ceil(rawItems.length / ITEM_CHUNK_SIZE) },
                          (_, cIdx) => rawItems.slice(cIdx * ITEM_CHUNK_SIZE, (cIdx + 1) * ITEM_CHUNK_SIZE)
                        )
                      : [rawItems];

                  return (
                    <React.Fragment key={`cl-det-grp-${entry.id}`}>
                      {itemChunks.map((chunkItems, chunkIdx) => {
                        const isFirstChunk = chunkIdx === 0;
                        const isLastChunk = chunkIdx === itemChunks.length - 1;
                        return (
                          <tr
                            key={`cl-det-${entry.id}${itemChunks.length > 1 ? `-c${chunkIdx}` : ''}`}
                            className="ledger-tx-row border-b border-black/35"
                          >
                            {/* DATE */}
                            <td className="py-1.5 px-1.5 text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums border-r border-black/35 box-border overflow-hidden">
                              {isFirstChunk ? formatDate(entry.date) : ''}
                            </td>

                            {/* PARTICULARS */}
                            <td className="py-1.5 px-2 text-[13px] font-bold text-black align-top border-r border-black/35 box-border overflow-hidden">
                              {isOb ? (
                                <div className="ledger-tx-block font-bold text-[13px] text-black break-words">
                                  {cleanObLabel}
                                </div>
                              ) : (
                                <div className="ledger-tx-block space-y-0.5 max-w-full min-w-0">
                                  {/* Line 1: Transaction heading on Left, Account Ref / Qty on Right */}
                                  <div className="cl-tx-header flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[13px] font-bold leading-snug text-black max-w-full min-w-0">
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

                                  {/* Item details: Name on Left, Qty Unit [Weight] / Rate = Amount on Right */}
                                  {chunkItems.length > 0 ? (
                                    <div className="space-y-0.5 text-black max-w-full min-w-0">
                                      {chunkItems.map((it, iIdx) => {
                                        const itRate = Number(it.rate ?? 0);
                                        const itAmount = Number(it.amount ?? (it.qty * itRate));

                                        return (
                                          <div
                                            key={iIdx}
                                            className="sp-detail-line flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[13px] font-bold leading-snug text-black max-w-full min-w-0"
                                          >
                                            <span className="font-bold text-black min-w-0 break-words">
                                              {it.name}
                                            </span>
                                            <span className="font-bold text-black text-right ml-auto max-w-full whitespace-normal tabular-nums">
                                              <span className="whitespace-nowrap sp-qty-nowrap">
                                                {it.qty} {it.unit}
                                              </span>
                                              {it.weight && Number(it.weight) > 0 ? (
                                                <span className="whitespace-nowrap">{` ${it.weight}kg`}</span>
                                              ) : null}
                                              <span className="whitespace-nowrap">{` / ₹${Number(itRate.toFixed(2))}`}</span>
                                              {itAmount > 0 ? (
                                                <span className="whitespace-nowrap">{` = ${Number(itAmount.toFixed(2))}`}</span>
                                              ) : null}
                                            </span>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  ) : isFirstChunk && spRecord && (spRecord.quantity > 0 || spRecord.rate > 0) ? (
                                    <div className="sp-detail-line flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[13px] font-bold text-black max-w-full min-w-0 tabular-nums">
                                      <span>&nbsp;</span>
                                      <span className="text-right ml-auto max-w-full whitespace-normal">
                                        <span className="whitespace-nowrap sp-qty-nowrap">
                                          {spRecord.quantity} {spRecord.unit || ''}
                                        </span>
                                        {(spRecord.weight ?? spRecord.kg) ? (
                                          <span className="whitespace-nowrap">{` ${spRecord.weight ?? spRecord.kg}kg`}</span>
                                        ) : null}
                                        {spRecord.rate ? (
                                          <span className="whitespace-nowrap">{` / ₹${spRecord.rate}`}</span>
                                        ) : null}
                                        {spRecord.amount ? (
                                          <span className="whitespace-nowrap">{` = ${Number(Number(spRecord.amount).toFixed(2))}`}</span>
                                        ) : null}
                                      </span>
                                    </div>
                                  ) : null}

                                  {/* Expenses Breakdown: attached to the transaction's final chunk */}
                                  {isLastChunk && txExpenses.length > 0 && (
                                    <div className="sp-expense-line flex items-start justify-between gap-x-2 text-[13px] font-bold leading-snug text-black max-w-full min-w-0">
                                      <div className="flex flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                                        {txExpenses.map((e, eIdx) => (
                                          <span key={eIdx} className="whitespace-nowrap">
                                            {e.name} {Number(Number(e.amount).toFixed(2))}
                                            {eIdx < txExpenses.length - 1 ? ',' : ''}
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

                                  {/* Crate Movement if present: attached to the transaction's final chunk */}
                                  {isLastChunk && crateLeft && (
                                    <div className="sp-crate-line flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[13px] font-bold leading-snug text-black max-w-full min-w-0 tabular-nums">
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

                            {/* DEBIT */}
                            <td className="py-1.5 px-1.5 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums border-r border-black/35 box-border overflow-hidden">
                              {isLastChunk ? debitVal : ''}
                            </td>

                            {/* CREDIT */}
                            <td className="py-1.5 px-1.5 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums border-r border-black/35 box-border overflow-hidden">
                              {isLastChunk ? creditVal : ''}
                            </td>

                            {/* BALANCE */}
                            <td className="py-1.5 px-1.5 text-right text-[13px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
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
                <td colSpan={2} className="py-1.5 px-2 text-left text-[13.5px] font-extrabold text-black border-r border-black/35 align-top box-border">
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

              {/* Closing Balance & Signature grouped inside tfoot so the entire closing section appears on the final page together */}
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
            </tfoot>
          </table>
        </div>

        {/* Dynamic Page Footer */}
        <div
          data-sp-page-footer="true"
          className="sp-page-footer mt-2 flex flex-col gap-0.5 text-[10.5px] font-medium text-black bg-white"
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
              {currentProfile.softwareDevelopedBy || defaultProfile.softwareDevelopedBy || 'Klyia Technology'}
            </span>
          </div>
        </div>
      </div>

      {/* Short Print Layout for Customer Ledger Statement (Matches Sale Proceed Ledger Short Print & reference ledger print format) */}
      <div
        id="customer-ledger-short-print-area"
        data-theme-isolated="true"
        data-dynamic-page-numbers="true"
        className="hidden bg-white text-black print-bill-canvas sp-ledger-uniform-font max-w-[760px] w-full mx-auto pt-1.5 print:pt-1 px-3 pb-2"
        style={{ fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif" }}
      >
        {/* Header Layout: Centered Company Header, then Customer on Left & ACCOUNT DETAILS on Right */}
        <div className="pb-1.5 mb-1">
          <PrintBusinessHeader profile={currentProfile} variant="ledger-centered" ledgerHeaderReadableSize />
          <div className="flex justify-between items-end gap-4 pt-1">
            {/* Top-Left: M/S: Customer Name only */}
            <div className="max-w-[65%] min-w-0">
              <div className="sp-ledger-party-name text-[16px] font-extrabold text-black tracking-tight leading-tight break-words">
                M/S: {activeCustomer?.name || 'Customer'}
              </div>
              {(activeCustomerAddressLine || shouldShowActiveCustomerNote) && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-black leading-snug">
                  {activeCustomerAddressLine && (
                    <span className="font-semibold text-black break-words">{activeCustomerAddressLine}</span>
                  )}
                  {shouldShowActiveCustomerNote && (
                    <span
                      data-customer-ledger-note="true"
                      className="inline-flex items-baseline gap-1 rounded-sm border border-black/60 px-1.5 py-0.5 bg-slate-50 print:bg-transparent font-semibold text-black break-words max-w-full"
                    >
                      <span className="font-extrabold uppercase tracking-wide shrink-0">Note:</span>
                      <span className="break-words">{activeCustomerNote}</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Top-Right: ACCOUNT DETAILS & Date Range */}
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

        {/* Short Ledger Table: DATE | PARTICULARS | DEBIT | CREDIT | BALANCE */}
        <div className="w-full overflow-visible">
          <table className="sp-short-table w-full table-fixed box-border text-left text-[13px] border-collapse bg-white text-black">
            <colgroup>
              <col style={{ width: '13%' }} />
              <col style={{ width: '47%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '14%' }} />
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
                    {activeCustomer
                      ? 'No transactions found for this customer.'
                      : 'Please select a customer to view statement.'}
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

                  const debitVal = entry.debit !== null && entry.debit !== undefined && entry.debit > 0 ? Number(entry.debit).toFixed(2) : '';
                  const creditVal = entry.credit !== null && entry.credit !== undefined && entry.credit > 0 ? Number(entry.credit).toFixed(2) : '';
                  const balanceVal = entry.balance < 0 ? `(${Math.abs(entry.balance).toFixed(2)})` : Number(entry.balance).toFixed(2);
                  const isShaded = idx % 2 === 0;

                  return (
                    <tr
                      key={`short-${entry.id}`}
                      className={`ledger-tx-row ${isShaded ? 'sp-zebra-even bg-[#eaedf1]' : 'sp-zebra-odd bg-white'}`}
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
                <td colSpan={2} className="pt-1.5 pb-0.5 px-2 text-left text-[13.5px] font-extrabold text-black align-top box-border">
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
                <td colSpan={2} className="py-1 px-2 text-left text-[13.5px] font-extrabold text-black align-top box-border">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                    <span>= {crateBalance}</span>
                    {totalQty > 0 && <span>Total Qty: {totalQty}</span>}
                  </div>
                </td>
                <td colSpan={3} className="sp-short-closing-cell border-t border-black py-1.5 px-1.5 align-top box-border">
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

        {/* Dynamic Page Footer */}
        <div
          data-sp-page-footer="true"
          className="sp-page-footer mt-2 flex flex-col gap-0.5 text-[10px] font-medium text-black bg-white"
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
              {currentProfile.softwareDevelopedBy || defaultProfile.softwareDevelopedBy || 'Klyia Technology'}
            </span>
          </div>
        </div>
      </div>

      {/* Restored Old A5 Portrait Print Ledger Layout (Matches uploaded A5 reference screenshot exactly) */}
      <div
        id="customer-ledger-a5-print-area"
        data-theme-isolated="true"
        data-dynamic-page-numbers="true"
        className="hidden bg-white text-black print-bill-canvas sp-ledger-uniform-font cl-a5-ref-canvas max-w-[560px] w-full mx-auto pt-0.5 px-1 pb-1"
        style={{ fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif" }}
      >
        {/* Header Layout: Centered Company Header, then M/S: Customer on Left & ACCOUNT DETAILS + Date Range on Right */}
        <div className="pb-1.5 mb-1">
          <PrintBusinessHeader profile={currentProfile} variant="ledger-centered" paperSize="a5" ledgerHeaderReadableSize />
          <div className="flex justify-between items-end gap-3 pt-1.5 pb-0.5">
            <div className="max-w-[62%] min-w-0">
              <div className="cl-a5-party-name text-[12.5px] font-extrabold text-black tracking-tight leading-tight break-words">
                M/S: {activeCustomer?.name || 'Customer'}
              </div>
              {(activeCustomerAddressLine || shouldShowActiveCustomerNote) && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9.5px] text-black leading-snug">
                  {activeCustomerAddressLine && (
                    <span className="font-semibold text-black break-words">{activeCustomerAddressLine}</span>
                  )}
                  {shouldShowActiveCustomerNote && (
                    <span
                      data-customer-ledger-note="true"
                      className="inline-flex items-baseline gap-1 rounded-sm border border-black/60 px-1.5 py-0.5 bg-slate-50 print:bg-transparent font-semibold text-black break-words max-w-full"
                    >
                      <span className="font-extrabold uppercase tracking-wide shrink-0">Note:</span>
                      <span className="break-words">{activeCustomerNote}</span>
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

        {/* A5 Ledger Table: DATE | PARTICULARS | DEBIT | CREDIT | BALANCE with full 4-sided borders & grid */}
        <div className="w-full overflow-visible">
          <table className="cl-a5-table w-full table-fixed box-border text-left text-[10px] border-collapse bg-white text-black">
            <colgroup>
              <col style={{ width: '14.5%' }} />
              <col style={{ width: '47.5%' }} />
              <col style={{ width: '12.5%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '13.5%' }} />
            </colgroup>
            <thead>
              <tr className="bg-white text-[10.5px] font-extrabold uppercase tracking-wide text-black">
                <th className="py-1.5 px-1.5 text-left whitespace-nowrap box-border">DATE</th>
                <th className="py-1.5 px-1.5 text-left box-border">PARTICULARS</th>
                <th className="py-1.5 px-1.5 text-right whitespace-nowrap box-border">DEBIT</th>
                <th className="py-1.5 px-1.5 text-right whitespace-nowrap box-border">CREDIT</th>
                <th className="py-1.5 px-1.5 text-right whitespace-nowrap box-border">BALANCE</th>
              </tr>
            </thead>
            <tbody className="bg-white text-black">
              {ledger.entries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-[10px] font-bold text-black">
                    {activeCustomer
                      ? 'No transactions found for this customer in the selected period.'
                      : 'Please select a customer to view their A5 ledger statement.'}
                  </td>
                </tr>
              ) : (
                ledger.entries.map((entry) => {
                  const isOb = entry.referenceType === 'Opening Balance';
                  const refKey = entry.referenceId || entry.id;
                  const csRecord =
                    entry.referenceType === 'Credit Sale' || entry.referenceType === 'Group Sale'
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
                    entry.referenceType === 'Receipt'
                      ? receiptsMap.get(refKey)
                      : undefined;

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
                      ? Math.round(rawItems.reduce((s, it) => s + (Number(it.qty) || 0), 0) * 1000) / 1000
                      : spRecord
                      ? spRecord.quantity
                      : entry.subDetails?.qty || 0;

                  const txExpenses =
                    csRecord?.expenses?.length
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
                  const crateOutVal = csRecord?.crateOut ?? cashRecord?.crateOut ?? entry.subDetails?.crateOut ?? 0;
                  const crateInVal = csRecord?.crateIn ?? cashRecord?.crateIn ?? entry.subDetails?.crateIn ?? 0;
                  const crateNameVal = csRecord?.crateName || cashRecord?.crateName || spRecord?.crateName || '';

                  let crateLeft = '';
                  const crateParts: string[] = [];
                  if (crateMovements && crateMovements.length > 0) {
                    for (const m of crateMovements) {
                      if ((m.outQuantity || 0) > 0 || (m.inQuantity || 0) > 0) {
                        const sub: string[] = [];
                        if (m.outQuantity > 0) sub.push(`${m.outQuantity}`);
                        if (m.inQuantity > 0) sub.push(`${m.inQuantity}`);
                        const cleanCrateName = stripLedgerCrateInOut(m.crateName) || m.crateName;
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
                    const cleanCrateName = stripLedgerCrateInOut(crateNameVal) || crateNameVal;
                    crateLeft = `Crates${cleanCrateName ? ` (${cleanCrateName})` : ''}`;
                    crateParts.push(sub.join(', '));
                  }

                  const cleanPrimaryRef = stripLedgerCrateInOut(shortInfo.primaryRef);
                  const cleanAccountRef = stripLedgerCrateInOut(shortInfo.accountRef);
                  const cleanObLabel = stripLedgerCrateInOut(sanitizeOpeningBalanceLabel(entry.particulars)) || 'Opening Balance';

                  const debitVal = entry.debit !== null && entry.debit !== undefined && entry.debit > 0 ? Number(entry.debit).toFixed(2) : '';
                  const creditVal = entry.credit !== null && entry.credit !== undefined && entry.credit > 0 ? Number(entry.credit).toFixed(2) : '';
                  const balanceVal = entry.balance < 0 ? `(${Math.abs(entry.balance).toFixed(2)})` : Number(entry.balance).toFixed(2);

                  const ITEM_CHUNK_LIMIT = 18;
                  const ITEM_CHUNK_SIZE = 16;
                  const itemChunks: typeof rawItems[] =
                    rawItems.length > ITEM_CHUNK_LIMIT
                      ? Array.from(
                          { length: Math.ceil(rawItems.length / ITEM_CHUNK_SIZE) },
                          (_, cIdx) => rawItems.slice(cIdx * ITEM_CHUNK_SIZE, (cIdx + 1) * ITEM_CHUNK_SIZE)
                        )
                      : [rawItems];

                  return (
                    <React.Fragment key={`cl-a5-grp-${entry.id}`}>
                      {itemChunks.map((chunkItems, chunkIdx) => {
                        const isFirstChunk = chunkIdx === 0;
                        const isLastChunk = chunkIdx === itemChunks.length - 1;
                        return (
                          <tr
                            key={`cl-a5-${entry.id}${itemChunks.length > 1 ? `-c${chunkIdx}` : ''}`}
                            className="ledger-tx-row"
                          >
                            <td className="py-1.5 px-1.5 text-[10px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {isFirstChunk ? formatDate(entry.date) : ''}
                            </td>

                            <td className="py-1.5 px-1.5 text-[10px] font-bold text-black align-top box-border overflow-hidden">
                              {isOb ? (
                                <div className="ledger-tx-block font-bold text-[10px] text-black break-words">
                                  {cleanObLabel}
                                </div>
                              ) : (
                                <div className="ledger-tx-block space-y-0.5 max-w-full min-w-0">
                                  <div className="cl-tx-header flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[10px] font-bold leading-snug text-black max-w-full min-w-0">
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
                                        const itAmount = Number(it.amount ?? (it.qty * itRate));

                                        return (
                                          <div
                                            key={iIdx}
                                            className="sp-detail-line flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 text-[10px] font-bold leading-snug text-black max-w-full min-w-0"
                                          >
                                            <span className="font-bold text-black flex-1 min-w-[70px] break-words">
                                              {it.name}
                                            </span>
                                            <span className="font-bold text-black text-right ml-auto max-w-full whitespace-normal tabular-nums">
                                              <span className="whitespace-nowrap sp-qty-nowrap">
                                                {it.qty} {it.unit}
                                              </span>
                                              {it.weight && Number(it.weight) > 0 ? (
                                                <span className="whitespace-nowrap">{` ${it.weight}kg`}</span>
                                              ) : null}
                                              <span className="whitespace-nowrap">{` / ₹${Number(itRate.toFixed(2))}`}</span>
                                              {itAmount > 0 ? (
                                                <span className="whitespace-nowrap">{` = ${Number(itAmount.toFixed(2))}`}</span>
                                              ) : null}
                                            </span>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  ) : isFirstChunk && spRecord && (spRecord.quantity > 0 || spRecord.rate > 0) ? (
                                    <div className="sp-detail-line flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 text-[10px] font-bold text-black max-w-full min-w-0 tabular-nums">
                                      <span>&nbsp;</span>
                                      <span className="text-right ml-auto max-w-full whitespace-normal">
                                        <span className="whitespace-nowrap sp-qty-nowrap">
                                          {spRecord.quantity} {spRecord.unit || ''}
                                        </span>
                                        {(spRecord.weight ?? spRecord.kg) ? (
                                          <span className="whitespace-nowrap">{` ${spRecord.weight ?? spRecord.kg}kg`}</span>
                                        ) : null}
                                        {spRecord.rate ? (
                                          <span className="whitespace-nowrap">{` / ₹${spRecord.rate}`}</span>
                                        ) : null}
                                        {spRecord.amount ? (
                                          <span className="whitespace-nowrap">{` = ${Number(Number(spRecord.amount).toFixed(2))}`}</span>
                                        ) : null}
                                      </span>
                                    </div>
                                  ) : null}

                                  {isLastChunk && txExpenses.length > 0 && (
                                    <div className="sp-expense-line flex items-start justify-between gap-x-2 text-[10px] font-bold leading-snug text-black max-w-full min-w-0">
                                      <div className="flex flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                                        {txExpenses.map((e, eIdx) => (
                                          <span key={eIdx} className="whitespace-nowrap">
                                            {e.name} {Number(Number(e.amount).toFixed(2))}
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
                                    <div className="sp-crate-line flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[10px] font-bold leading-snug text-black max-w-full min-w-0 tabular-nums">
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

                            <td className="py-1.5 px-1.5 text-right text-[10px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {isLastChunk ? debitVal : ''}
                            </td>

                            <td className="py-1.5 px-1.5 text-right text-[10px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
                              {isLastChunk ? creditVal : ''}
                            </td>

                            <td className="py-1.5 px-1.5 text-right text-[10px] font-bold text-black align-top whitespace-nowrap tabular-nums box-border overflow-hidden">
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
              <tr className="cl-a5-total-row text-[10px] bg-white text-black">
                <td colSpan={2} className="py-1.5 px-1.5 text-left text-[10px] font-extrabold text-black align-top box-border">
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
            </tfoot>
          </table>
        </div>

        {/* Dynamic Page Footer */}
        <div
          data-sp-page-footer="true"
          className="sp-page-footer mt-1.5 flex flex-col gap-0.5 text-[8.5px] font-semibold text-black bg-white"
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
              {currentProfile.softwareDevelopedBy || defaultProfile.softwareDevelopedBy || 'Klyia Technology'}
            </span>
          </div>
        </div>
      </div>

      <CreditSaleModal
        isOpen={isCreditSaleOpen}
        onClose={() => {
          setIsCreditSaleOpen(false);
          setEditingCreditSale(null);
        }}
        editItem={editingCreditSale}
        preselectedCustomerId={selectedCustomerId}
        onSaved={() => {
          setIsCreditSaleOpen(false);
          setEditingCreditSale(null);
          setRefreshKey((k) => k + 1);
        }}
      />

      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => {
          setIsReceiptOpen(false);
          setEditingReceipt(null);
        }}
        editItem={editingReceipt}
        preselectedCustomerId={selectedCustomerId}
        onSaved={() => {
          setIsReceiptOpen(false);
          setEditingReceipt(null);
          setRefreshKey((k) => k + 1);
        }}
      />

      <SaleProceedsModal
        isOpen={isSaleProceedsOpen}
        onClose={() => {
          setIsSaleProceedsOpen(false);
          setEditingSaleProceeds(null);
        }}
        editItem={editingSaleProceeds}
        onSaved={() => {
          setIsSaleProceedsOpen(false);
          setEditingSaleProceeds(null);
          setRefreshKey((k) => k + 1);
        }}
      />

      {isEditCustomerObOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Edit Opening Balance · {activeCustomer?.name}
              </h3>
              <button
                type="button"
                onClick={() => setIsEditCustomerObOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveCustomerOb} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-5">
              <DatePickerInput
                label="Opening Date"
                value={custObDate}
                onChange={setCustObDate}
                required
              />

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Amount (₹)
                  </label>
                  <QuantityInput
                    step="any"
                    required
                    value={custObAmount}
                    onChange={(val) => setCustObAmount(val)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-numbers text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Type
                  </label>
                  <select
                    value={custObType}
                    onChange={(e) => setCustObType(e.target.value as any)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="debit">Debit (Dr - Due)</option>
                    <option value="credit">Credit (Cr - Advance)</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsEditCustomerObOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Save Opening Balance
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Search Customer Modal */}
      <SearchCustomerModal
        isOpen={isSearchCustomerOpen}
        onClose={() => setIsSearchCustomerOpen(false)}
        onSelectCustomer={(c) => {
          setSelectedCustomerId(c ? c.id : '');
        }}
        selectedCustomerId={selectedCustomerId}
        customerType="credit_sale"
        subtitle="Select a Credit Sale customer to view their profile & statement"
      />

      {/* 4-Format Statement Chooser Modal (A5 Long ST, A5 Short ST, A4 Long ST, A4 Short ST) */}
      {activeCustomer && (
        <ChooseLedgerPrintFormatModal
          isOpen={isFormatChooserOpen}
          onClose={() => setIsFormatChooserOpen(false)}
          documentTitle={`Customer Ledger - ${activeCustomer.name}`}
          defaultFormat={previewInitialFormat}
          initialAction={formatChooserAction}
          isBusy={Boolean(previewAutoAction)}
          onConfirm={(format, action) => {
            setIsFormatChooserOpen(false);
            setPreviewInitialFormat(format);
            if (action === 'preview') {
              setPreviewAutoAction(null);
            } else {
              setPreviewAutoAction({ type: action, nonce: Date.now() });
            }
            setIsPrintPreviewOpen(true);
          }}
        />
      )}

      {/* Interactive Customer Ledger Print Preview Modal */}
      {activeCustomer && (
        <CustomerLedgerPrintModal
          isOpen={isPrintPreviewOpen}
          onClose={() => {
            setIsPrintPreviewOpen(false);
            setPreviewAutoAction(null);
          }}
          customer={activeCustomer}
          selectedProfileId={selectedProfileId}
          onProfileChange={setSelectedProfileId}
          ledger={ledger}
          printedDateLabel={printedDateLabel}
          crateBalance={crateBalance}
          totalQty={totalQty}
          creditSalesMap={creditSalesMap}
          cashSalesMap={cashSalesMap}
          saleProceedsMap={saleProceedsMap}
          receiptsMap={receiptsMap}
          initialFormat={previewInitialFormat}
          showNote={showCustomerNote}
          onToggleShowNote={handleToggleShowCustomerNote}
          autoAction={previewAutoAction}
          onAutoActionComplete={() => setPreviewAutoAction(null)}
        />
      )}
    </div>
  );
};
