import React, { useState } from 'react';
import { Receipt } from '../../types';
import { db } from '../../services/db';
import { formatCurrency, formatDate, getTodayIso, isDateInRange } from '../../utils/formatters';
import { ReceiptModal } from './ReceiptModal';
import { ReceiptPrintModal } from '../print/ReceiptPrintModal';
import { ExcelActionBar } from '../common/ExcelActionBar';
import { DateRangeFilterControls } from '../common/DateRangeFilterControls';
import { exportReceipts } from '../../utils/excelEngine';
import {
  Plus,
  Search,
  X,
  Edit2,
  Trash2,
  CreditCard,
  AlertCircle,
  FileText,
  Printer,
} from 'lucide-react';
import { AdminPasswordModal } from '../common/AdminPasswordModal';
import { CustomerAutocomplete } from '../common/CustomerAutocomplete';
import { SearchCustomerModal } from '../modals/SearchCustomerModal';
import { sortTransactionsNewestFirst } from '../../utils/transactionSort';

interface ReceiptListViewProps {
  onNavigateToCustomerLedger?: (customerId: string) => void;
}

export const ReceiptListView: React.FC<ReceiptListViewProps> = ({
  onNavigateToCustomerLedger,
}) => {
  const [receipts, setReceipts] = useState<Receipt[]>(db.getReceipts());
  const sortedReceipts = React.useMemo(() => sortTransactionsNewestFirst(receipts), [receipts]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [isSearchCustomerOpen, setIsSearchCustomerOpen] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Receipt | null>(null);
  const [printingReceipt, setPrintingReceipt] = useState<Receipt | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const refreshList = () => {
    setReceipts(db.getReceipts());
  };

  React.useEffect(() => {
    return db.subscribe(refreshList);
  }, []);

  const handleEdit = (item: Receipt) => {
    setEditingItem(item);
    setIsModalOpen(true);
  };

  const handleDelete = (id: string) => {
    setDeleteId(id);
  };

  const confirmDelete = () => {
    if (deleteId) {
      const rec = receipts.find((r) => r.id === deleteId);
      if (rec) {
        db.moveToTrash(
          'receipt',
          rec.id,
          rec.receiptNo,
          `Customer: ${rec.customerName} · Amount: ₹${rec.amount} · Mode: ${rec.paymentMode}`,
          rec
        );
      } else {
        db.deleteReceipt(deleteId);
      }
      setDeleteId(null);
      refreshList();
    }
  };

  const filteredReceipts = React.useMemo(() => {
    const baseFiltered = sortedReceipts.filter((r) => {
      if (selectedCustomerId && r.customerId !== selectedCustomerId) return false;
      return isDateInRange(r.date, dateFrom, dateTo);
    });

    if (!searchTerm.trim()) return baseFiltered;
    const q = searchTerm.trim().toLowerCase();

    const matches = baseFiltered.filter((r) => {
      return (
        r.receiptNo.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.paymentMode.toLowerCase().includes(q) ||
        (r.notes && r.notes.toLowerCase().includes(q))
      );
    });

    return matches.sort((a, b) => {
      const aCust = a.customerName.toLowerCase();
      const bCust = b.customerName.toLowerCase();
      const aNo = a.receiptNo.toLowerCase();
      const bNo = b.receiptNo.toLowerCase();

      // Check customer prefix
      const aCustStarts = aCust.startsWith(q);
      const bCustStarts = bCust.startsWith(q);
      if (aCustStarts && !bCustStarts) return -1;
      if (!aCustStarts && bCustStarts) return 1;

      // Check receipt no prefix
      const aNoStarts = aNo.startsWith(q);
      const bNoStarts = bNo.startsWith(q);
      if (aNoStarts && !bNoStarts) return -1;
      if (!aNoStarts && bNoStarts) return 1;

      // Check customer word start
      const aCustWord = aCust.includes(' ' + q);
      const bCustWord = bCust.includes(' ' + q);
      if (aCustWord && !bCustWord) return -1;
      if (!aCustWord && bCustWord) return 1;

      return 0;
    });
  }, [sortedReceipts, selectedCustomerId, searchTerm, dateFrom, dateTo]);

  const totalFilteredAmount = React.useMemo(
    () => filteredReceipts.reduce((sum, r) => sum + (r.amount || 0), 0),
    [filteredReceipts]
  );

  return (
    <div className="space-y-6">
      {/* Title & Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Receipts
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ExcelActionBar
            module="receipts"
            moduleTitle="Receipts"
            onExportFiltered={() => exportReceipts(filteredReceipts, '_Filtered')}
            onExportAll={() => exportReceipts(receipts)}
            filteredCount={filteredReceipts.length}
            totalCount={receipts.length}
            onImportComplete={() => setReceipts(db.getReceipts())}
          />
          <button
            type="button"
            onClick={() => {
              setEditingItem(null);
              setIsModalOpen(true);
            }}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" /> + Create Receipt
          </button>
        </div>
      </div>

      {/* Search & Date Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900 no-print">
        <div className="flex flex-wrap items-end gap-3 mb-3">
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
        </div>

        <div className="flex flex-col xl:flex-row xl:items-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-1 items-center rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800/50 min-w-0">
            <Search className="h-4 w-4 text-slate-400 mr-2 shrink-0" />
            <input
              type="text"
              placeholder="Search by receipt number, customer, payment mode..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full text-xs text-slate-900 outline-none placeholder:text-slate-400 bg-transparent dark:text-white"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1"
                title="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <DateRangeFilterControls
            dateFrom={dateFrom}
            dateTo={dateTo}
            onDateFromChange={setDateFrom}
            onDateToChange={setDateTo}
            onSelectToday={() => {
              const today = getTodayIso();
              setDateFrom(today);
              setDateTo(today);
            }}
            onResetAllTime={() => {
              setDateFrom('');
              setDateTo('');
            }}
            className="shrink-0"
          />
        </div>
      </div>

      {/* Receipts Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900 overflow-hidden no-print">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                <th className="px-5 py-3.5 w-32">Date</th>
                <th className="px-5 py-3.5 w-40">Receipt No.</th>
                <th className="px-5 py-3.5">Customer</th>
                <th className="px-5 py-3.5 w-36">Mode</th>
                <th className="px-5 py-3.5">Notes</th>
                <th className="px-5 py-3.5 text-right w-36">Amount (₹)</th>
                <th className="px-5 py-3.5 text-center w-24">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredReceipts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-xs text-slate-500">
                    {selectedCustomerId || searchTerm.trim() || dateFrom || dateTo
                      ? 'No receipts found matching your criteria.'
                      : 'No receipts found.'}
                  </td>
                </tr>
              ) : (
                filteredReceipts.map((r) => (
                  <tr
                    key={r.id}
                    className="hover:bg-slate-50/60 transition-colors dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-3 font-mono-numbers text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatDate(r.date)}
                    </td>
                    <td className="px-5 py-3 font-bold text-xs text-slate-900 dark:text-white">
                      {r.receiptNo}
                    </td>
                    <td className="px-5 py-3">
                      <button
                        type="button"
                        onClick={() => onNavigateToCustomerLedger?.(r.customerId)}
                        className="font-semibold text-xs text-slate-900 hover:text-emerald-600 dark:text-white dark:hover:text-emerald-400 text-left"
                      >
                        {r.customerName}
                      </button>
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-medium dark:bg-slate-800">
                        {r.paymentMode}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-500 truncate max-w-xs">
                      {r.notes || '-'}
                    </td>
                    <td className="px-5 py-3 text-right font-mono-numbers text-sm font-bold text-emerald-600 dark:text-emerald-400">
                      {formatCurrency(r.amount)}
                    </td>
                    <td className="px-5 py-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPrintingReceipt(r)}
                          className="p-1 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
                          title="Print Receipt"
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEdit(r)}
                          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          title="Edit Receipt"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(r.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Delete Receipt"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredReceipts.length > 0 && (
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/60">
                  <td
                    colSpan={5}
                    className="px-5 py-3 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300"
                  >
                    Total ({filteredReceipts.length}{' '}
                    {filteredReceipts.length === 1 ? 'Receipt' : 'Receipts'})
                  </td>
                  <td className="px-5 py-3 text-right font-mono-numbers text-sm font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    {formatCurrency(totalFilteredAmount)}
                  </td>
                  <td className="px-5 py-3" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Password-Protected Delete Confirmation */}
      <AdminPasswordModal
        isOpen={!!deleteId}
        title="Delete Receipt?"
        itemTitle={receipts.find((r) => r.id === deleteId)?.receiptNo}
        description="The receipt record will be moved to the Trash / Recycle Bin. You can restore it anytime with complete ledger accuracy."
        confirmText="Verify & Move to Trash"
        onConfirm={confirmDelete}
        onClose={() => setDeleteId(null)}
      />

      {/* Modal */}
      <ReceiptModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        editItem={editingItem}
        onSaved={refreshList}
        onSaveAndPrint={(savedReceipt) => {
          refreshList();
          setIsModalOpen(false);
          setPrintingReceipt(savedReceipt);
        }}
      />

      {/* Print Receipt Modal */}
      {printingReceipt && (
        <ReceiptPrintModal
          isOpen={!!printingReceipt}
          onClose={() => setPrintingReceipt(null)}
          receipt={printingReceipt}
        />
      )}
      {/* Search Customer Modal */}
      <SearchCustomerModal
        isOpen={isSearchCustomerOpen}
        onClose={() => setIsSearchCustomerOpen(false)}
        onSelectCustomer={(customer) => {
          setSelectedCustomerId(customer ? customer.id : '');
        }}
        selectedCustomerId={selectedCustomerId}
        customerType="credit_sale"
        subtitle="Search by Customer Name or Account No."
        allCustomersDescription="Clear customer selection in Receipts"
      />
    </div>
  );
};
