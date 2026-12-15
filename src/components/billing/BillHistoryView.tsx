import React, { useState } from 'react';
import { Bill } from '../../types';
import { db } from '../../services/db';
import { formatCurrency, formatDate, formatBillAmount, formatCompanySignature } from '../../utils/formatters';
import { ExcelActionBar } from '../common/ExcelActionBar';
import { exportBillHistory } from '../../utils/excelEngine';
import { getBillItemNameCellClass } from '../../utils/billingCalculations';
import {
  FileText,
  Search,
  Plus,
  Printer,
  Edit2,
  Trash2,
  Copy,
  Eye,
  Building2,
  AlertCircle,
  X,
} from 'lucide-react';
import { BillShareButtons } from '../common/BillShareButtons';
import { AdminPasswordModal } from '../common/AdminPasswordModal';
import { triggerPrint, BillPaperSize, getLastSelectedPaperSize, saveLastSelectedPaperSize } from '../../utils/pdfAndShareEngine';
import { PrintBusinessHeader } from '../common/PrintBusinessHeader';
import { BillWordsAndTermsBlock } from '../common/BillWordsAndTermsBlock';
import { ChooseBillPrintFormatModal } from '../common/ChooseBillPrintFormatModal';
import { getCustomerPrintContactLines, formatCustomerContactsInline } from '../../utils/customerContactUtils';
import { sortTransactionsNewestFirst } from '../../utils/transactionSort';

interface BillHistoryViewProps {
  onCreateNewBill: () => void;
  onEditBill: (bill: Bill) => void;
}

export const BillHistoryView: React.FC<BillHistoryViewProps> = ({
  onCreateNewBill,
  onEditBill,
}) => {
  const [bills, setBills] = useState<Bill[]>(db.getBills());
  const sortedBills = React.useMemo(() => sortTransactionsNewestFirst(bills), [bills]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedBillForPreview, setSelectedBillForPreview] = useState<Bill | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<BillPaperSize>(() => getLastSelectedPaperSize('a5'));
  const [isFormatModalOpen, setIsFormatModalOpen] = useState(false);

  const refreshList = () => {
    setBills(db.getBills());
  };

  React.useEffect(() => {
    return db.subscribe(refreshList);
  }, []);

  const handleDuplicate = (b: Bill) => {
    const seq = db.getNextBillNumber();
    const duplicated: Bill = {
      ...b,
      id: `bill-${Date.now()}`,
      billNo: `BILL-${String(seq).padStart(3, '0')}`,
      sequenceNumber: seq,
      createdAt: new Date().toISOString(),
    };
    db.saveBill(duplicated);
    refreshList();
  };

  const confirmDelete = () => {
    if (deleteId) {
      const bill = bills.find((b) => b.id === deleteId);
      if (bill) {
        db.moveToTrash(
          'bill',
          bill.id,
          `Invoice ${bill.billNo}`,
          `Customer: ${bill.customerName} · Net Total: ₹${bill.totalAmount.toLocaleString('en-IN')}`,
          bill
        );
      } else {
        db.deleteBill(deleteId);
      }
      setDeleteId(null);
      refreshList();
    }
  };

  const q = searchTerm.trim().toLowerCase();

  const filteredBills = React.useMemo(() => {
    if (!q) return sortedBills;

    const scored = sortedBills
      .map((b) => {
        const billNoLower = b.billNo.toLowerCase();
        const custLower = (b.customerName || '').toLowerCase();
        const profileLower = (b.companyProfileSnapshot?.name || '').toLowerCase();
        const itemMatch = b.items?.some((it) => it.fruitName.toLowerCase().includes(q));

        if (billNoLower === q || custLower === q) return { bill: b, score: 0 };
        if (billNoLower.startsWith(q) || custLower.startsWith(q)) return { bill: b, score: 1 };
        const words = custLower.split(/\s+/);
        if (words.some((w) => w.startsWith(q))) return { bill: b, score: 2 };
        if (billNoLower.includes(q) || custLower.includes(q)) return { bill: b, score: 3 };
        if (profileLower.startsWith(q)) return { bill: b, score: 4 };
        if (profileLower.includes(q)) return { bill: b, score: 5 };
        if (itemMatch) return { bill: b, score: 6 };

        return null;
      })
      .filter((entry): entry is { bill: typeof sortedBills[0]; score: number } => entry !== null);

    scored.sort((a, b) => a.score - b.score);
    return scored.map((s) => s.bill);
  }, [sortedBills, q]);

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <FileText className="h-5 w-5 text-emerald-600" /> Bill History
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ExcelActionBar
            module="creditSale"
            moduleTitle="Bill History"
            onExportFiltered={() => exportBillHistory(filteredBills, '_Filtered')}
            onExportAll={() => exportBillHistory(bills)}
            filteredCount={filteredBills.length}
            totalCount={bills.length}
            onImportComplete={refreshList}
            hideImport={true}
            hideTemplate={true}
          />
          <button
            type="button"
            onClick={onCreateNewBill}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer"
          >
            <Plus className="h-4 w-4" /> + Create New Bill
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="flex items-center rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-2xs dark:border-slate-800 dark:bg-slate-900 no-print">
        <Search className="h-4 w-4 text-slate-400 mr-2 shrink-0" />
        <input
          type="text"
          placeholder="Search by Bill No, customer name, fruit, company profile..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full text-xs text-slate-900 outline-none placeholder:text-slate-400 dark:bg-slate-900 dark:text-white"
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

      {/* Bills Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900 overflow-hidden no-print">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                <th className="px-5 py-3.5 w-32">Bill No.</th>
                <th className="px-5 py-3.5 w-28">Date</th>
                <th className="px-5 py-3.5">Customer</th>
                <th className="px-5 py-3.5">Company Profile</th>
                <th className="px-5 py-3.5 text-right w-36">Total Amount</th>
                <th className="px-5 py-3.5 text-center w-28">Status</th>
                <th className="px-5 py-3.5 text-center w-36">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredBills.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-xs text-slate-500">
                    No bills generated yet. Click &quot;+ Create New Bill&quot; to generate an invoice.
                  </td>
                </tr>
              ) : (
                filteredBills.map((b) => (
                  <tr
                    key={b.id}
                    className="hover:bg-slate-50/60 transition-colors dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-3.5 font-bold font-mono-numbers text-xs text-slate-900 dark:text-white">
                      {b.billNo}
                    </td>
                    <td className="px-5 py-3.5 font-mono-numbers text-xs text-slate-600 dark:text-slate-400">
                      {formatDate(b.date)}
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-xs text-slate-800 dark:text-slate-200">
                      {b.customerName}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600 dark:text-slate-400">
                      <span className="flex items-center gap-1 font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded dark:bg-emerald-950/40 dark:text-emerald-300 w-fit">
                        <Building2 className="h-3 w-3" /> {b.companyProfileSnapshot?.name || db.getDefaultProfile()?.name || 'HARIKRIPA FRUIT COMPANY'}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono-numbers font-bold text-sm text-slate-900 dark:text-white">
                      {formatCurrency(b.totalAmount)}
                    </td>
                    <td className="px-5 py-3.5 text-center">
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          b.status === 'Paid'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : b.status === 'Partial'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {b.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedBillForPreview(b)}
                          title="Preview / Print"
                          className="p-1 text-slate-400 hover:text-slate-700"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditBill(b)}
                          title="Edit Bill"
                          className="p-1 text-slate-400 hover:text-slate-700"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicate(b)}
                          title="Duplicate Bill"
                          className="p-1 text-slate-400 hover:text-slate-700"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteId(b.id)}
                          title="Delete Bill"
                          className="p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bill Preview Modal */}
      {selectedBillForPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4 backdrop-blur-xs overflow-y-auto">
          <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 my-8">
            <div className="flex flex-wrap items-center justify-between border-b border-slate-200 px-6 py-3 no-print bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 gap-2">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Invoice {selectedBillForPreview.billNo} — Profile: {selectedBillForPreview.companyProfileSnapshot?.name}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-1 text-xs">
                  {(['b7', 'b6', 'a5', 'a4'] as BillPaperSize[]).map((sizeKey) => (
                    <button
                      key={sizeKey}
                      type="button"
                      onClick={() => {
                        setPageSize(sizeKey);
                        saveLastSelectedPaperSize(sizeKey);
                      }}
                      className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded text-[11px] sm:text-xs font-semibold cursor-pointer transition-all ${
                        pageSize === sizeKey
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-2xs font-bold'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {sizeKey === 'b7' ? 'Small Bill' : sizeKey === 'a5' ? 'A5 Medium Bill' : sizeKey.toUpperCase()}
                    </button>
                  ))}
                </div>
                <BillShareButtons
                  elementId="mandi-print-area"
                  filename={`Bill_${selectedBillForPreview.billNo.replace(/\s+/g, '_')}`}
                  customerMobile={selectedBillForPreview.customerMobile}
                  title={`Bill Invoice ${selectedBillForPreview.billNo}`}
                  summaryText={`Bill No: ${selectedBillForPreview.billNo}\nDate: ${selectedBillForPreview.date}\nCustomer: ${selectedBillForPreview.customerName}\nNet Total: ₹${selectedBillForPreview.totalAmount.toLocaleString('en-IN')}`}
                  defaultPaperSize={pageSize}
                  onPaperSizeChange={setPageSize}
                />
                <button
                  type="button"
                  onClick={() => setIsFormatModalOpen(true)}
                  className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 shadow-xs cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" /> Print
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedBillForPreview(null)}
                  className="rounded p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-6 overflow-x-auto flex justify-center bg-slate-100 dark:bg-slate-950">
              <div
                id="mandi-print-area"
                data-paper-size={pageSize}
                data-theme-isolated="true"
                className={`bg-white text-slate-900 font-sans leading-tight border border-slate-300 print:border-none print:shadow-none print:p-0 print:m-0 box-border shadow-md print-bill-canvas ${
                  pageSize === 'a4'
                    ? 'max-w-[730px] w-full text-[12px] pt-1 px-4 pb-4 sm:pt-1.5 sm:px-5 sm:pb-5'
                    : pageSize === 'a5'
                    ? 'max-w-[550px] w-full text-[10.5px] pt-0.5 px-3 pb-3 sm:pt-1 sm:px-3.5 sm:pb-4'
                    : pageSize === 'b6'
                    ? 'max-w-[430px] w-full text-[10px] pt-1 px-2.5 pb-1.5 sm:px-3'
                    : pageSize === 'b7'
                    ? 'max-w-[300px] w-full text-[8.5px] pt-0.5 px-1.5 pb-1'
                    : 'max-w-[490px] w-full text-[11px] pt-0.5 px-3.5 pb-3 sm:pt-1 sm:px-4 sm:pb-4'
                }`}
                style={{ fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif" }}
              >
                {/* Shared Two-Column Business Header (preserving historical snapshot) */}
                {(() => {
                  const snap = selectedBillForPreview.companyProfileSnapshot;
                  const fallbackProf = selectedBillForPreview.companyProfileId
                    ? db.getCompanyProfiles().find((p) => p.id === selectedBillForPreview.companyProfileId)
                    : db.getDefaultProfile();
                  return (
                    <PrintBusinessHeader
                      profile={snap || fallbackProf}
                      variant="bill"
                      paperSize={pageSize}
                    />
                  );
                })()}

                {/* Document Title */}
                <div className={`text-center ${pageSize === 'b7' || pageSize === 'b6' ? 'my-0.5' : pageSize === 'a5' ? 'my-1' : 'my-2'}`}>
                  <span className={`font-bold uppercase tracking-widest border-b border-black pb-0.5 ${pageSize === 'b7' ? 'text-[9px]' : pageSize === 'a5' ? 'text-xs' : 'text-sm'}`}>
                    TAX INVOICE
                  </span>
                </div>

                {/* Metadata Section */}
                <div className={`flex justify-between items-start ${pageSize === 'b7' ? 'text-[8.5px] mb-0.5 pt-0.5' : pageSize === 'b6' ? 'text-xs mb-1 pt-0.5' : pageSize === 'a5' ? 'text-[10.5px] mb-1 pt-0.5' : 'text-xs mb-2 pt-1'} font-medium`}>
                  {/* Left Side: M/s. Customer Name & Inline Contact */}
                  <div className="max-w-[65%]">
                    <div className={`font-bold uppercase ${pageSize === 'b7' ? 'text-[10.5px] sm:text-[11px] print:text-[11px]' : pageSize === 'b6' || pageSize === 'a5' ? 'text-xs' : 'text-xs sm:text-sm'}`}>
                      <span className="font-bold text-slate-500 print:text-black mr-1">M/s.</span>
                      {selectedBillForPreview.customerName}
                    </div>
                    {(() => {
                      const cust = selectedBillForPreview.customerId ? db.getCustomerById(selectedBillForPreview.customerId) : undefined;
                      const contactText = cust ? formatCustomerContactsInline(cust) : (selectedBillForPreview.customerMobile ? `Contact: ${selectedBillForPreview.customerMobile}` : '');
                      return (
                        <>
                          {contactText && (
                            <div className={`${pageSize === 'b7' ? 'text-[9px] print:text-[9.5px]' : pageSize === 'b6' ? 'text-[8.5px] print:text-[9.5px]' : pageSize === 'a5' ? 'text-[9.5px] print:text-[10px]' : 'text-[10px] print:text-[11px]'} font-medium print:font-semibold text-slate-800 dark:text-slate-800 print:text-black leading-tight mt-0.5`}>
                              {contactText}
                            </div>
                          )}
                        </>
                      );
                    })()}
                    {selectedBillForPreview.challanNumber && (
                      <div className={`mt-0.5 ${pageSize === 'b7' ? 'text-[8px] print:text-[9px]' : pageSize === 'a5' ? 'text-[10px] print:text-[10.5px]' : 'text-[11px] print:text-[12px]'}`}>
                        Challan DT: <strong>{formatDate(selectedBillForPreview.challanDate || selectedBillForPreview.date)}</strong>
                      </div>
                    )}
                  </div>

                  {/* Right Side: Date */}
                  <div className={`text-right whitespace-nowrap ${pageSize === 'b7' ? 'text-[8px] print:text-[9px]' : pageSize === 'a5' ? 'text-[10.5px] print:text-[11px]' : 'text-xs print:text-[12.5px]'}`}>
                    <div>
                      DATE: <strong>{formatDate(selectedBillForPreview.date)}</strong>
                    </div>
                  </div>
                </div>

                {/* Item Table matching Traditional Wholesale Reference */}
                {(() => {
                  const isB7 = pageSize === 'b7';
                  const isB6 = pageSize === 'b6';
                  const isA5 = pageSize === 'a5';
                  const colWidths = isB7
                    ? { no: '9%', item: '27%', qty: '18%', weight: '14%', price: '14%', amount: '18%' }
                    : isB6
                    ? { no: '8%', item: '31%', qty: '18%', weight: '11%', price: '13%', amount: '19%' }
                    : pageSize === 'a4'
                    ? { no: '6%', item: '36%', qty: '16%', weight: '11%', price: '13%', amount: '18%' }
                    : isA5
                    ? { no: '7%', item: '32%', qty: '17%', weight: '12%', price: '13%', amount: '19%' }
                    : { no: '7%', item: '31%', qty: '17%', weight: '12%', price: '13%', amount: '20%' };
                  const tablePad = isB7 ? 'px-0.5 py-[1.5px]' : isB6 || isA5 ? 'px-1 py-[2px]' : 'px-1.5 py-1';
                  const tableHeadFont = isB7 ? 'text-[8px] print:text-[9px]' : isB6 ? 'text-[9.5px] print:text-[11px]' : isA5 ? 'text-[9.5px] print:text-[9.5px]' : 'text-[10.5px] print:text-[11.5px]';
                  const tableBodyFont = isB7 ? 'text-[8px] print:text-[9px]' : isB6 ? 'text-[10px] print:text-[11px]' : isA5 ? 'text-[10px] print:text-[10px]' : 'text-[11px] print:text-[12px]';
                  const footerFont = isB7 ? 'text-[7.5px] print:text-[8.5px]' : isB6 ? 'text-[9px] print:text-[10px]' : isA5 ? 'text-[9.5px] print:text-[9.5px]' : 'text-[10.5px] print:text-[11.5px]';
                  const summaryLabelFont = isB7 ? 'text-[7px] print:text-[8px] tracking-tight' : isB6 ? 'text-[8.5px] print:text-[9.5px] tracking-tight' : isA5 ? 'text-[9px] print:text-[9.5px] tracking-tight' : 'text-[10px] print:text-[11px] tracking-tight';
                  const summaryValueFont = isB7 ? 'text-[7.5px] print:text-[8.5px] tracking-tight' : isB6 ? 'text-[9.5px] print:text-[10.5px] tracking-tight' : isA5 ? 'text-[10px] print:text-[10.5px] tracking-tight' : 'text-[10.5px] print:text-[11.5px] tracking-tight';
                  const totalQty = Math.round(
                    (selectedBillForPreview.items || []).reduce(
                      (sum, it) => sum + (Number(it.quantity) || 0),
                      0
                    ) * 1000
                  ) / 1000;
                  const totalWeight = Math.round(
                    (selectedBillForPreview.items || []).reduce(
                      (sum, it) => sum + (Number((it as any).weight ?? it.kg) || 0),
                      0
                    ) * 1000
                  ) / 1000;
                  const blankRows = Math.max(0, (isB7 ? 1 : isB6 ? 3 : isA5 ? 5 : 6) - selectedBillForPreview.items.length - 1);

                  return (
                    <table className={`w-full max-w-full table-fixed box-border border-collapse border border-black bill-items-table ${isB7 ? 'b7-bill-table' : ''} ${isB6 ? 'b6-bill-table' : ''} ${tableBodyFont}`}>
                      <colgroup>
                        <col style={{ width: colWidths.no }} />
                        <col style={{ width: colWidths.item }} />
                        <col style={{ width: colWidths.qty }} />
                        <col style={{ width: colWidths.weight }} />
                        <col style={{ width: colWidths.price }} />
                        <col style={{ width: colWidths.amount }} />
                      </colgroup>
                      <thead>
                        <tr className={`border-b border-black font-bold uppercase ${tableHeadFont} bg-slate-50 print:bg-transparent`}>
                          <th className={`border-r border-black px-0.5 ${isB7 ? 'py-[1.5px]' : 'py-1'} box-border text-center tracking-tight whitespace-nowrap`}>No.</th>
                          <th className={`border-r border-black pl-1.5 pr-1 ${isB7 ? 'py-[1.5px]' : 'py-1'} box-border text-left`}>ITEM NAME</th>
                          <th className={`border-r border-black ${tablePad} box-border text-right bill-qty-col whitespace-nowrap`}>QTY</th>
                          <th className={`border-r border-black ${tablePad} box-border text-right tracking-tight whitespace-nowrap`}>WEIGHT</th>
                          <th className={`border-r border-black ${tablePad} box-border text-right whitespace-nowrap`}>PRICE</th>
                          <th className={`${tablePad} box-border text-right whitespace-nowrap`}>AMOUNT</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedBillForPreview.items.map((it, idx) => (
                          <tr key={it.id || idx} className="border-b border-black/40 print:text-black">
                            <td className={`border-r border-black px-0.5 ${isB7 ? 'py-[1.5px]' : 'py-[2px]'} box-border whitespace-nowrap tabular-nums text-center font-mono print:font-semibold print:text-black align-middle`}>{idx + 1}</td>
                            <td className={`border-r border-black pl-1.5 pr-1 ${isB7 ? 'py-[1.5px]' : 'py-[2px]'} box-border align-middle overflow-hidden ${getBillItemNameCellClass(it.fruitName, pageSize)} font-semibold print:font-bold uppercase print:text-black`}>{it.fruitName}</td>
                            <td className={`border-r border-black ${tablePad} box-border whitespace-nowrap tabular-nums text-right font-mono print:font-semibold print:text-black align-middle`}>{it.quantity}</td>
                            <td className={`border-r border-black ${tablePad} box-border whitespace-nowrap tabular-nums text-right font-mono print:font-semibold print:text-black align-middle`}>
                              {it.unit === 'KG' ? `${it.quantity} KG` : ''}
                            </td>
                            <td className={`border-r border-black ${tablePad} box-border whitespace-nowrap tabular-nums ${isB7 || isB6 ? 'tracking-tight' : ''} text-right font-mono print:font-semibold print:text-black align-middle`}>
                              {formatBillAmount(it.rate)}
                            </td>
                            <td className={`${tablePad} box-border whitespace-nowrap tabular-nums ${isB7 || isB6 || pageSize === 'compact' ? 'tracking-tight' : ''} text-right font-mono font-bold print:text-black align-middle`}>
                              {formatBillAmount(it.amount)}
                            </td>
                          </tr>
                        ))}

                        {/* Total Qty & Total Weight Row: immediately below the item rows */}
                        <tr className="border-b-2 border-t border-black font-bold bg-slate-50/50 print:bg-transparent text-slate-900 print:text-black">
                          <td colSpan={2} className={`border-r border-black ${tablePad} box-border text-right font-bold uppercase text-slate-900 print:text-black`}>
                            &nbsp;
                          </td>
                          <td className={`border-r border-black ${tablePad} box-border whitespace-nowrap tabular-nums text-right font-mono font-bold text-slate-900 print:text-black`}>
                            {totalQty}
                          </td>
                          <td className={`border-r border-black ${tablePad} box-border whitespace-nowrap tabular-nums text-right font-mono font-bold text-slate-900 print:text-black`}>
                            {totalWeight > 0 ? totalWeight : 0}
                          </td>
                          <td className={`border-r border-black ${tablePad} box-border text-right font-mono`}>
                            &nbsp;
                          </td>
                          <td className={`${tablePad} box-border text-right font-mono font-bold`}>
                            &nbsp;
                          </td>
                        </tr>

                        {/* Preserved Blank Rows to maintain traditional wholesale bill spacing */}
                        {Array.from({ length: blankRows }).map((_, bIdx) => (
                          <tr key={`blank-${bIdx}`} className={`border-b border-black/20 ${isB7 ? 'h-3.5' : isB6 ? 'h-4' : isA5 ? 'h-[18px]' : 'h-6'}`}>
                            <td className={`border-r border-black box-border px-0.5 ${isB7 ? 'py-[1.5px]' : 'py-[2px]'}`}>&nbsp;</td>
                            <td className={`border-r border-black box-border pl-1.5 pr-1 ${isB7 ? 'py-[1.5px]' : 'py-[2px]'}`}>&nbsp;</td>
                            <td className={`border-r border-black box-border ${tablePad}`}>&nbsp;</td>
                            <td className={`border-r border-black box-border ${tablePad}`}>&nbsp;</td>
                            <td className={`border-r border-black box-border ${tablePad}`}>&nbsp;</td>
                            <td className={`box-border ${tablePad}`}>&nbsp;</td>
                          </tr>
                        ))}
                      </tbody>

                      {/* Lower Section: Expenses + Subtotal & Net Total Grid */}
                      <tfoot>
                        <tr className="border-t-2 border-black">
                          {/* Left Bottom Section: E & O.E. + Expenses List */}
                          <td colSpan={isB7 ? 3 : 4} className={`border-r border-black ${tablePad} align-top box-border`}>
                            <div className={`flex flex-col justify-between h-full ${isB7 ? 'min-h-[28px]' : isB6 ? 'min-h-[34px]' : isA5 ? 'min-h-[38px]' : 'min-h-[50px]'}`}>
                              <div className={`${isB7 ? 'text-[7.5px] print:text-[8.5px]' : isA5 ? 'text-[9px] print:text-[9.5px]' : 'text-[10px] print:text-[11px]'} font-bold text-slate-950 dark:text-slate-950 print:text-black`}>* E & O.E.</div>

                              {/* Listed Individual Expenses (Freight, Hamali, etc.) */}
                              {selectedBillForPreview.expenses && selectedBillForPreview.expenses.length > 0 && (
                                <div className={`self-end text-right font-mono ${isB7 ? 'text-[7.5px] print:text-[9px]' : isB6 ? 'text-[9.5px] print:text-[11px]' : isA5 ? 'text-[10px] print:text-[10.5px]' : 'text-[11px] print:text-[12px]'} space-y-0.5 pr-1`}>
                                  {selectedBillForPreview.expenses.map((exp, expIdx) => (
                                    <div key={expIdx} className="flex justify-end gap-2 sm:gap-3 text-slate-950 dark:text-slate-950 print:text-black">
                                      <span className="font-sans font-medium print:font-semibold text-slate-950 dark:text-slate-950 print:text-black">{exp.name}</span>
                                      <span className="font-bold whitespace-nowrap tabular-nums text-slate-950 dark:text-slate-950 print:text-black">{formatBillAmount(exp.amount)}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Right Bottom Section: Sub Total, Expenses, Net Total */}
                          <td colSpan={isB7 ? 3 : 2} className="p-0 align-top box-border">
                            <table className={`w-full max-w-full table-fixed box-border border-collapse bill-summary-table ${footerFont}`}>
                              <colgroup>
                                <col style={{ width: '47%' }} />
                                <col style={{ width: '53%' }} />
                              </colgroup>
                              <tbody>
                                <tr className="border-b border-black last:border-b-0">
                                  <td className={`${tablePad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>Sub Total</td>
                                  <td className={`${tablePad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                                    {formatBillAmount(selectedBillForPreview.subtotal)}
                                  </td>
                                </tr>
                                <tr className="border-b border-black last:border-b-0">
                                  <td className={`${tablePad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>Expenses</td>
                                  <td className={`${tablePad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                                    {selectedBillForPreview.expenseTotal !== 0 ? `+${formatBillAmount(selectedBillForPreview.expenseTotal)}` : '0.00'}
                                  </td>
                                </tr>
                                <tr className="border-b border-black last:border-b-0 bg-slate-100 print:bg-transparent">
                                  <td className={`${tablePad} font-bold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                                    Net Total
                                  </td>
                                  <td className={`${tablePad} text-right font-mono font-black whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                                    {formatBillAmount(selectedBillForPreview.totalAmount)}
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  );
                })()}

                {/* Bottom Words & Signatory Footer kept together across page breaks */}
                <div
                  className="bill-bottom-footer"
                  style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
                >
                  <div className={`${pageSize === 'b7' || pageSize === 'b6' || pageSize === 'a5' ? 'mt-1 pt-0.5' : 'mt-2 pt-1'} text-slate-950 dark:text-slate-950 print:text-black`}>
                    <BillWordsAndTermsBlock amount={selectedBillForPreview.totalAmount} pageSize={pageSize} />

                    <div className={`${pageSize === 'b7' ? 'mt-1 text-[9px] print:text-[9.5px]' : pageSize === 'b6' ? 'mt-1 text-[9.5px] print:text-[10.5px]' : pageSize === 'a5' ? 'mt-1 text-[10.5px] print:text-[11px]' : 'mt-1.5 text-xs print:text-[12.5px]'} text-right font-bold uppercase leading-tight text-slate-950 dark:text-slate-950 print:text-black`}>
                      <div>{formatCompanySignature(selectedBillForPreview.companyProfileSnapshot)}</div>
                    </div>
                  </div>

                  {/* Software attribution */}
                  <div className={`${pageSize === 'b7' || pageSize === 'b6' ? `mt-0.5 pt-0.5 ${pageSize === 'b7' ? 'text-[7px]' : 'text-[7.5px]'}` : pageSize === 'a5' ? 'mt-1 pt-0.5 text-[7.5px]' : 'mt-2 pt-0.5 text-[8px] sm:text-[8.5px]'} border-t border-dotted border-black/40 text-left text-slate-700 dark:text-slate-700 print:text-black font-mono`}>
                    Software Developed by: {selectedBillForPreview.companyProfileSnapshot?.softwareDevelopedBy || 'Klyia Technology'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Password-Protected Delete Confirmation */}
      <AdminPasswordModal
        isOpen={!!deleteId}
        title="Delete Bill Invoice?"
        itemTitle={bills.find((b) => b.id === deleteId)?.billNo}
        description="The bill will be moved to the Trash / Recycle Bin with all line items intact. You can restore it anytime."
        confirmText="Verify & Move to Trash"
        onConfirm={confirmDelete}
        onClose={() => setDeleteId(null)}
      />

      {/* Format Selection Dialog for Print Button */}
      {selectedBillForPreview && (
        <ChooseBillPrintFormatModal
          isOpen={isFormatModalOpen}
          onClose={() => setIsFormatModalOpen(false)}
          documentTitle={`Bill Invoice ${selectedBillForPreview.billNo}`}
          elementId="mandi-print-area"
          filename={`Bill_${selectedBillForPreview.billNo.replace(/\s+/g, '_')}`}
          defaultSize={pageSize}
          initialAction="print"
          onPaperSizeChange={setPageSize}
        />
      )}
    </div>
  );
};
