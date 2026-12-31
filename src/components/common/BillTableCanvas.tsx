import React from 'react';
import { CompanyProfile, CrateMovementItem } from '../../types';
import { formatDate, formatBillAmount, formatCleanBillNumber } from '../../utils/formatters';
import {
  BillingLineItem,
  formatBillQtyWithUnit,
  getBillItemNameCellClass,
  calculateLineKg,
  calculateSaleCrateSummary,
  calculateWholesaleItemAmount,
} from '../../utils/billingCalculations';
import { db } from '../../services/db';
import { PrintBusinessHeader } from './PrintBusinessHeader';
import { BillWordsAndTermsBlock } from './BillWordsAndTermsBlock';
import { BillPaperSize } from '../../utils/pdfAndShareEngine';
import { formatBillCrateMovementText } from '../../utils/shortPrintUtils';

export interface BillTableCanvasProps {
  saleType: 'CREDIT SALE' | 'CASH SALE';
  billNumber: string;
  date: string;
  customerName: string;
  customerAddress?: string;
  customerMobile?: string;
  customerContactPerson?: string;
  customerAlternateContacts?: string[];
  customerAccountNo1?: string;
  items: BillingLineItem[];
  expenses?: Array<{ id?: string; name: string; amount: number }>;
  productTotal?: number;
  expenseTotal?: number;
  finalAmount?: number;
  netTotal?: number;
  oldBalance?: number;
  cashReceipt?: number;
  totalBalance?: number;
  paymentMode?: string;
  crateOut?: number;
  crateIn?: number;
  crateWeightKg?: number;
  crateMovements?: CrateMovementItem[];
  profile?: CompanyProfile;
  pageSize?: BillPaperSize;
  isLivePreview?: boolean;
  challanDate?: string;
  isGroupSale?: boolean;
}

export const BillTableCanvas: React.FC<BillTableCanvasProps> = ({
  saleType,
  billNumber,
  date,
  challanDate,
  customerName,
  customerAddress,
  customerMobile,
  customerContactPerson,
  customerAlternateContacts,
  customerAccountNo1,
  items,
  expenses = [],
  productTotal,
  expenseTotal,
  finalAmount,
  netTotal: passedNetTotal,
  oldBalance,
  cashReceipt,
  totalBalance: passedTotalBalance,
  paymentMode,
  crateOut,
  crateIn,
  crateWeightKg,
  crateMovements,
  profile,
  pageSize = 'a5',
  isLivePreview = false,
  isGroupSale = false,
}) => {
  const currentProfile = profile || db.getDefaultProfile() || db.getCompanyProfiles()[0];
  const fruitsCatalog = db.getFruits();

  // Subtotal & net totals
  const subTotal =
    productTotal !== undefined
      ? productTotal
      : items.reduce((sum, it) => sum + (Number(it.amount) || 0), 0);
  const expTotal =
    expenseTotal !== undefined
      ? expenseTotal
      : expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const netTotal =
    passedNetTotal !== undefined
      ? passedNetTotal
      : (finalAmount !== undefined ? finalAmount : subTotal + expTotal);
  const numCashReceipt = cashReceipt !== undefined ? cashReceipt : 0;
  const totalBalance =
    passedTotalBalance !== undefined
      ? passedTotalBalance
      : (oldBalance !== undefined ? Math.round((netTotal + oldBalance - numCashReceipt) * 100) / 100 : netTotal);

  // Balance Crate calculation
  const crateSummary = calculateSaleCrateSummary(items, crateOut, crateIn, crateWeightKg);

  // Total Qty across all bill items (excluding weight)
  const totalQty = Math.round(
    items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0) * 1000
  ) / 1000;

  // Total Weight across all bill items
  const totalWeight = Math.round(
    items.reduce((sum, it) => sum + (Number((it as any).weight ?? it.kg) || 0), 0) * 1000
  ) / 1000;

  const isCreditSale = saleType === 'CREDIT SALE';

  const isB7 = pageSize === 'b7';
  const isB6 = pageSize === 'b6';
  const isA5 = pageSize === 'a5';

  // On B7 (105 x 148.5 mm portrait): keep single-page bills <= 10 items on 1 page.
  // For multi-page bills, Page 2+ omits the company header so it can hold more entries cleanly without unnecessary page breaks.
  const b7ItemPages: BillingLineItem[][] = (() => {
    if (!isB7) return [items];
    if (items.length <= 10) return [items];
    const p1Max = 13;
    const contMax = 18;
    const lastMax = 12;
    const pages: BillingLineItem[][] = [];
    let idx = 0;
    while (idx < items.length) {
      const remaining = items.length - idx;
      if (idx === 0) {
        if (remaining <= p1Max + 1) {
          // Leave 2 items for the final page so the totals block never floats alone
          const take = Math.max(1, remaining - 2);
          pages.push(items.slice(idx, idx + take));
          idx += take;
        } else {
          pages.push(items.slice(idx, idx + p1Max));
          idx += p1Max;
        }
      } else if (remaining <= lastMax) {
        pages.push(items.slice(idx));
        break;
      } else if (remaining <= contMax + 1) {
        const take = Math.max(1, remaining - 2);
        pages.push(items.slice(idx, idx + take));
        idx += take;
      } else {
        pages.push(items.slice(idx, idx + contMax));
        idx += contMax;
      }
    }
    return pages.length > 0 ? pages : [[]];
  })();
  const getB7PageStartSerial = (pageIdx: number): number =>
    b7ItemPages.slice(0, pageIdx).reduce((sum, p) => sum + p.length, 0);

  const displayedItems = isB7 ? b7ItemPages[0] : items;

  // Minimum rows for clean mandi layout based on paper size (B7 uses 0 artificial blank rows)
  const minRows =
    pageSize === 'b7' ? 0 : pageSize === 'b6' ? 4 : pageSize === 'a5' || pageSize === 'compact' ? 5 : 7;
  const blankRowsCount = Math.max(0, minRows - displayedItems.length);

  // Width & typography scaling for selected paper size
  const sizeClasses =
    pageSize === 'a4'
      ? 'max-w-[730px] w-full text-[12px] pt-2 px-4 pb-3 sm:pt-2 sm:px-5 sm:pb-4'
      : pageSize === 'a5'
      ? 'max-w-[550px] w-full text-[10px] pt-1.5 px-3 pb-2 sm:pt-2 sm:px-3.5 sm:pb-2.5'
      : pageSize === 'b6'
      ? 'max-w-[430px] w-full text-[10px] pt-1.5 px-2.5 pb-1.5 sm:px-3'
      : isB7
      ? 'max-w-[397px] w-full text-[9px] p-0'
      : 'max-w-[490px] w-full text-[11px] pt-1.5 px-3 pb-2 sm:pt-1.5 sm:px-3.5 sm:pb-2.5';

  // Balanced percentage column widths with safe NO. separation and generous ITEM NAME / AMOUNT space
  const colWidths = isB7
    ? {
        no: '7%',
        item: '37%',
        qty: '15%',
        kg: '10%',
        rate: '13%',
        amount: '18%',
      }
    : isB6
    ? {
        no: '7%',
        item: '30%',
        qty: '17%',
        kg: '11%',
        rate: '15%',
        amount: '20%',
      }
    : pageSize === 'a4'
    ? {
        no: '6%',
        item: '35%',
        qty: '15%',
        kg: '10%',
        rate: '15%',
        amount: '19%',
      }
    : isA5
    ? {
        no: '6%',
        item: '31%',
        qty: '17%',
        kg: '11%',
        rate: '15%',
        amount: '20%',
      }
    : {
        no: '6%',
        item: '30%',
        qty: '17%',
        kg: '11%',
        rate: '15%',
        amount: '21%',
      };

  const tablePad = isB7 ? 'px-[3px] py-[3px]' : isB6 ? 'px-1 py-[2px]' : isA5 ? 'px-1 py-[2px]' : 'px-1.5 py-1';
  const summaryCellPad = isB7 ? 'px-[3px] py-[2px]' : isB6 ? 'px-1 py-[1.5px]' : isA5 ? 'px-1 py-[1.5px]' : 'px-1.5 py-[2.5px]';
  const getB7RowHeightClass = (itemCountOnPage: number) => {
    if (itemCountOnPage <= 3) return 'h-[28px] leading-[1.2]';
    if (itemCountOnPage <= 5) return 'h-[26px] leading-[1.2]';
    if (itemCountOnPage <= 8) return 'h-[22px] leading-[1.2]';
    return 'h-[19px] leading-[1.15]';
  };
  const rowHeight = isB7 ? getB7RowHeightClass(displayedItems.length) : isB6 ? 'h-4' : isA5 ? 'h-[18px]' : 'h-5';
  const tableHeadFont = isB7
    ? 'text-[10px] print:text-[10.5px]'
    : isB6
    ? 'text-[9.5px] print:text-[11px]'
    : isA5
    ? 'text-[9.5px] print:text-[9.5px]'
    : pageSize === 'a4'
    ? 'text-[11px] print:text-[11.5px]'
    : 'text-[10.5px] print:text-[11px]';
  const tableBodyFont = isB7
    ? 'text-[10.5px] print:text-[11px] font-bold'
    : isB6
    ? 'text-[10px] print:text-[11px]'
    : isA5
    ? 'text-[10px] print:text-[10px] leading-[1.15]'
    : pageSize === 'a4'
    ? 'text-xs print:text-[12.5px]'
    : 'text-[11px] print:text-[11.5px]';
  const footerFont = isB7
    ? 'text-[8px] print:text-[8.5px]'
    : isB6
    ? 'text-[9px] print:text-[10px]'
    : isA5
    ? 'text-[9.5px] print:text-[9.5px]'
    : pageSize === 'a4'
    ? 'text-[11px] print:text-[12px]'
    : 'text-[10px] print:text-[10.5px]';
  const summaryLabelFont = isB7
    ? 'text-[7.5px] print:text-[8px] tracking-tight'
    : isB6
    ? 'text-[8.5px] print:text-[9.5px] tracking-tight'
    : isA5
    ? 'text-[9px] print:text-[9.5px] tracking-tight'
    : pageSize === 'a4'
    ? 'text-[11px] print:text-[11.5px]'
    : 'text-[9.5px] print:text-[10px] tracking-tight';
  const summaryValueFont = isB7
    ? 'text-[8px] print:text-[8.5px] tracking-tight'
    : isB6
    ? 'text-[9.5px] print:text-[10.5px] tracking-tight'
    : isA5
    ? 'text-[10px] print:text-[10.5px] tracking-tight'
    : pageSize === 'a4'
    ? 'text-[11.5px] print:text-[12.5px]'
    : 'text-[10.5px] print:text-[11px] tracking-tight';
  const totalQtyRowFont = isB7
    ? 'text-[10px] print:text-[10.5px] font-extrabold'
    : isB6
    ? 'text-[9.5px] print:text-[10.5px]'
    : isA5
    ? 'text-[9px] print:text-[9px]'
    : 'text-[10.5px] print:text-[11px]';
  const cleanBillNumber = formatCleanBillNumber(billNumber);
  const isGroupSaleBill =
    isCreditSale &&
    (Boolean(isGroupSale) || /^group\s+sale\b/i.test(String(billNumber || '').trim()));

  const renderFixedHeaderSection = () => (
    <div className={isB7 ? 'b7-bill-header shrink-0' : ''}>
      {/* Shared Business Header (JD -> Hindi -> Bold English -> Address -> Contact) */}
      <PrintBusinessHeader
        profile={currentProfile}
        variant="bill"
        paperSize={pageSize}
        boldContactAndAddressOnB7={isB7}
      />

      {/* Sale Document Title: CREDIT SALE or CASH SALE */}
      <div className={`text-center ${isB7 ? 'my-1' : isB6 || isA5 ? 'my-0.5' : 'my-1'} flex items-center justify-center gap-2`}>
        <span className={`font-bold uppercase tracking-widest border-b border-black pb-0.5 ${isB7 ? 'text-[9.5px]' : isA5 ? 'text-[11px] sm:text-xs print:text-[11.5px]' : 'text-xs sm:text-sm'}`}>
          {saleType}
        </span>
        {isLivePreview && (
          <span className="no-print text-[9px] uppercase font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
            Live Preview
          </span>
        )}
      </div>

      {/* Customer and Metadata Section (Customer Name on Left, Bill No. & Date on Right) */}
      <div className={`flex justify-between items-start gap-2 ${isB7 ? 'text-[8.5px] mb-1 pb-1' : isB6 ? 'text-xs mb-0.5 pb-0.5' : isA5 ? 'text-[10.5px] mb-1 pb-0.5' : 'text-xs mb-1 pb-1'} pt-0 font-medium border-b border-black/40`}>
        {/* Left Side: M/s: Customer Name only */}
        <div className={`min-w-0 max-w-[62%] break-words ${isB7 ? 'min-h-[12px]' : isB6 ? 'min-h-[14px]' : isA5 ? 'min-h-[16px]' : 'min-h-[22px]'}`}>
          {saleType === 'CASH SALE' && !customerName?.trim() ? (
            /* Blank customer area for Cash Sale when customer is not provided */
            <div className={isB7 || isA5 ? 'h-3' : isB6 ? 'h-3.5' : 'h-5'}>&nbsp;</div>
          ) : (
            <>
              <div className={`font-bold text-black ${isB7 ? 'text-[10.5px] sm:text-[11px] print:text-[11px]' : isB6 ? 'text-xs' : isA5 ? 'text-[11px] sm:text-[11.5px]' : 'text-xs sm:text-sm'}`}>
                M/s: {customerName?.trim() || (saleType === 'CREDIT SALE' ? 'Customer' : '')}
              </div>
            </>
          )}
        </div>

        {/* Right Side: Bill Number & Date */}
        <div className={`shrink-0 text-right whitespace-nowrap ${isB7 ? 'text-[8px] print:text-[8.5px]' : isA5 ? 'text-[10px] print:text-[10.5px]' : 'text-[11px] print:text-[12px]'}`}>
          {cleanBillNumber && (
            <div>
              {isGroupSaleBill ? 'No. ' : 'NO.: '}<strong>{cleanBillNumber}</strong>
            </div>
          )}
          <div className={isA5 ? 'mt-0' : 'mt-0.5'}>
            DATE: <strong>{formatDate(date)}</strong>
          </div>
        </div>
      </div>

      {/* Optional Centered Challan Date if supplied */}
      {challanDate && (
        <div className={`text-center ${isB7 ? 'text-[8px] my-0.5' : isA5 ? 'text-[10px] my-0.5' : 'text-[11px] print:text-[11.5px] mb-1'} font-medium text-black`}>
          Challan DT: <strong>{formatDate(challanDate)}</strong>
        </div>
      )}
    </div>
  );

  const renderTableColGroup = () => (
    <colgroup>
      <col style={{ width: colWidths.no }} />
      <col style={{ width: colWidths.item }} />
      <col style={{ width: colWidths.qty }} />
      <col style={{ width: colWidths.kg }} />
      <col style={{ width: colWidths.rate }} />
      <col style={{ width: colWidths.amount }} />
    </colgroup>
  );

  const renderFooterRows = () => (
    <tfoot>
      {isCreditSale ? (
        <tr className="border-t-2 border-b border-black font-bold bg-slate-50/70 print:bg-transparent text-slate-950 dark:text-slate-950 print:text-black">
          <td
            colSpan={2}
            className={`border-r border-black box-border ${tablePad}`}
          >
            &nbsp;
          </td>
          <td
            className={`border-r border-black ${tablePad} text-right font-mono font-bold leading-tight whitespace-nowrap tabular-nums box-border ${totalQtyRowFont} text-slate-950 dark:text-slate-950 print:text-black`}
          >
            {totalQty}
          </td>
          <td
            className={`border-r border-black ${tablePad} text-right font-mono font-bold leading-tight whitespace-nowrap tabular-nums box-border ${totalQtyRowFont} text-slate-950 dark:text-slate-950 print:text-black`}
          >
            {totalWeight > 0 ? totalWeight : 0}
          </td>
          <td
            className={`border-r border-black box-border ${tablePad}`}
          >
            &nbsp;
          </td>
          <td className={`box-border ${tablePad}`}>
            &nbsp;
          </td>
        </tr>
      ) : (
        <tr className="border-t-2 border-b border-black font-bold bg-slate-50/70 print:bg-transparent text-slate-950 dark:text-slate-950 print:text-black">
          <td
            colSpan={2}
            className={`border-r border-black box-border ${tablePad}`}
          >
            &nbsp;
          </td>
          <td
            className={`border-r border-black ${tablePad} text-right font-bold leading-tight whitespace-nowrap tabular-nums box-border ${totalQtyRowFont} text-slate-950 dark:text-slate-950 print:text-black`}
          >
            <span className="font-mono font-black tabular-nums">{totalQty}</span>
          </td>
          <td
            className={`border-r border-black ${tablePad} text-right font-bold leading-tight whitespace-nowrap tabular-nums box-border ${totalQtyRowFont} text-slate-950 dark:text-slate-950 print:text-black`}
          >
            <span className="font-mono font-black tabular-nums">{totalWeight > 0 ? totalWeight : 0}</span>
          </td>
          <td
            className={`border-r border-black box-border ${tablePad}`}
          >
            &nbsp;
          </td>
          <td className={`box-border ${tablePad}`}>
            &nbsp;
          </td>
        </tr>
      )}
      {isB7 ? (
        /* B7 Compact Layout: 2 balanced sections (2+4 so summary gets 56% width and Balance Crate/Expenses get 44%) */
        <tr className="border-t border-black">
          {/* Left Side: Balance Crate & Expenses stacked */}
          <td colSpan={2} className="border-r border-black p-[3px] align-top box-border">
            <div className="text-[7px] print:text-[8px] leading-[1.15] space-y-0.5 font-mono">
              <div>
                <div className="font-bold text-slate-950 dark:text-slate-950 print:text-black">
                  Balance Crate: {crateMovements && crateMovements.length > 0
                    ? crateMovements.reduce((sum, m) => sum + Math.max(0, (m.outQuantity || 0) - (m.inQuantity || 0)), 0)
                    : crateSummary.totalBalanceCrates}
                </div>
                {crateMovements && crateMovements.length > 0 ? (
                  <div className="space-y-0.5 mt-0.5 print:font-semibold text-slate-900 dark:text-slate-900 print:text-black">
                    {crateMovements.map((m, mIdx) => (
                      <div key={mIdx}>
                        {formatBillCrateMovementText(m)}
                      </div>
                    ))}
                  </div>
                ) : crateSummary.breakdown.length > 0 ? (
                  <div className="space-y-0.5 mt-0.5 print:font-semibold text-slate-900 dark:text-slate-900 print:text-black">
                    {crateSummary.breakdown.map((b) => (
                      <div key={b.weightKg}>
                        {b.weightKg}Kg = {b.count}
                      </div>
                    ))}
                  </div>
                ) : (
                  crateSummary.totalBalanceCrates > 0 && (
                    <div className="text-slate-900 dark:text-slate-900 print:text-black mt-0.5 font-medium print:font-semibold">
                      {(crateWeightKg || 20)}Kg = {crateSummary.totalBalanceCrates}
                    </div>
                  )
                )}
              </div>

              {expenses && expenses.length > 0 && (
                <div className="border-t border-black/50 pt-0.5 space-y-0.5">
                  <div className="font-bold uppercase text-[7px] print:text-[8.5px] text-slate-950 dark:text-slate-950 print:text-black">
                    Expenses
                  </div>
                  {expenses.map((exp, expIdx) => (
                    <div key={expIdx} className="flex justify-between gap-1 text-slate-950 dark:text-slate-950 print:text-black font-semibold">
                      <span className="font-sans font-medium print:font-semibold text-slate-950 dark:text-slate-950 print:text-black">{exp.name}</span>
                      <span className="font-bold whitespace-nowrap tabular-nums text-slate-950 dark:text-slate-950 print:text-black">{formatBillAmount(exp.amount)}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="text-[7px] print:text-[8.5px] font-bold text-slate-950 dark:text-slate-950 print:text-black pt-0.5">
                * E & O.E.
              </div>
            </div>
          </td>

          {/* Right Side: Subtotal, Expenses, Net Total & Balances Table */}
          <td colSpan={4} className="p-0 align-top box-border">
            <table className="w-full max-w-full table-fixed box-border border-collapse bill-summary-table">
              <colgroup>
                <col style={{ width: '48%' }} />
                <col style={{ width: '52%' }} />
              </colgroup>
              <tbody>
                <tr className="border-b border-black last:border-b-0">
                  <td className={`${summaryCellPad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    Total
                  </td>
                  <td className={`${summaryCellPad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    {formatBillAmount(subTotal)}
                  </td>
                </tr>
                <tr className="border-b border-black last:border-b-0">
                  <td className={`${summaryCellPad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    Expense
                  </td>
                  <td className={`${summaryCellPad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    {formatBillAmount(expTotal)}
                  </td>
                </tr>
                <tr className="border-b border-black last:border-b-0 bg-slate-50 print:bg-transparent">
                  <td className={`${summaryCellPad} font-bold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    Net Total
                  </td>
                  <td className={`${summaryCellPad} text-right font-mono font-black whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    {formatBillAmount(netTotal)}
                  </td>
                </tr>
                {oldBalance !== undefined && (
                  <tr className="border-b border-black last:border-b-0">
                    <td className={`${summaryCellPad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                      Old Balance
                    </td>
                    <td className={`${summaryCellPad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                      {formatBillAmount(oldBalance)}
                    </td>
                  </tr>
                )}
                {cashReceipt !== undefined && cashReceipt > 0 && (
                  <tr className="border-b border-black last:border-b-0">
                    <td className={`${summaryCellPad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-emerald-800 print:text-black`}>
                      Cash Receipt
                    </td>
                    <td className={`${summaryCellPad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-emerald-800 print:text-black`}>
                      -{formatBillAmount(cashReceipt)}
                    </td>
                  </tr>
                )}
                {oldBalance !== undefined && (
                  <tr className="border-b border-black last:border-b-0 bg-slate-100 print:bg-transparent">
                    <td className={`${summaryCellPad} font-black text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                      Total Balance
                    </td>
                    <td className={`${summaryCellPad} text-right font-mono font-black whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-rose-700 print:text-black`}>
                      {formatBillAmount(totalBalance)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </td>
        </tr>
      ) : (
        /* B6, A5, Compact, A4 3-column reference bottom summary */
        <tr className="border-t border-black">
          {/* 1. Left: Balance Crate & Breakdown */}
          <td colSpan={2} className={`border-r border-black ${isB6 || isA5 ? 'p-1' : 'p-1.5'} align-top box-border`}>
            <div className={`${footerFont} font-mono leading-tight`}>
              <div className="font-bold text-slate-950 dark:text-slate-950 print:text-black">
                Balance Crate: {crateMovements && crateMovements.length > 0
                  ? crateMovements.reduce((sum, m) => sum + Math.max(0, (m.outQuantity || 0) - (m.inQuantity || 0)), 0)
                  : crateSummary.totalBalanceCrates}
              </div>
              {crateMovements && crateMovements.length > 0 ? (
                <div className={`${isB6 || isA5 ? 'space-y-0 mt-0.5' : 'space-y-0.5 mt-1'} print:font-semibold text-slate-900 dark:text-slate-900 print:text-black`}>
                  {crateMovements.map((m, mIdx) => (
                    <div key={mIdx}>
                      {formatBillCrateMovementText(m)}
                    </div>
                  ))}
                </div>
              ) : crateSummary.breakdown.length > 0 ? (
                <div className={`${isB6 || isA5 ? 'space-y-0 mt-0.5' : 'space-y-0.5 mt-1'} print:font-semibold text-slate-900 dark:text-slate-900 print:text-black`}>
                  {crateSummary.breakdown.map((b) => (
                    <div key={b.weightKg}>
                      {b.weightKg}Kg = {b.count}
                    </div>
                  ))}
                </div>
              ) : (
                crateSummary.totalBalanceCrates > 0 && (
                  <div className="text-slate-900 dark:text-slate-900 print:text-black mt-0.5 font-medium print:font-semibold">
                    {(crateWeightKg || 20)}Kg = {crateSummary.totalBalanceCrates}
                  </div>
                )
              )}
              <div className={`${isB6 ? 'text-[8.5px] print:text-[9.5px] mt-1' : isA5 ? 'text-[9px] print:text-[9px] mt-1' : 'text-[10px] print:text-[11px] mt-2'} font-bold text-slate-950 dark:text-slate-950 print:text-black`}>
                * E & O.E.
              </div>
            </div>
          </td>

          {/* 2. Middle: Expenses (Freight, Hamali, Others) */}
          <td colSpan={2} className={`border-r border-black ${isB6 || isA5 ? 'p-1' : 'p-1.5'} align-top box-border`}>
            <div className={`${footerFont} font-mono leading-tight ${isB6 || isA5 ? 'space-y-0.5' : 'space-y-1'}`}>
              <div className={`font-bold uppercase ${isB6 ? 'text-[8.5px] print:text-[10.5px]' : isA5 ? 'text-[9px] print:text-[9.5px]' : 'text-[10px] print:text-[11.5px]'} text-slate-950 dark:text-slate-950 print:text-black border-b border-black/50 pb-0.5`}>
                Expenses
              </div>
              {expenses && expenses.length > 0 ? (
                expenses.map((exp, expIdx) => (
                  <div key={expIdx} className="flex justify-between gap-1 text-slate-950 dark:text-slate-950 print:text-black font-semibold">
                    <span className="font-sans font-medium print:font-semibold text-slate-950 dark:text-slate-950 print:text-black min-w-0 break-words">{exp.name}</span>
                    <span className="font-bold whitespace-nowrap tabular-nums shrink-0 text-slate-950 dark:text-slate-950 print:text-black">{formatBillAmount(exp.amount)}</span>
                  </div>
                ))
              ) : (
                <div className={`text-slate-600 dark:text-slate-600 print:text-black print:font-medium italic ${isB6 ? 'text-[8.5px] print:text-[10px]' : isA5 ? 'text-[9px] print:text-[9.5px]' : 'text-[10px] print:text-[11.5px]'}`}>Nil</div>
              )}
            </div>
          </td>

          {/* 3. Right: Total, Expense, Net Total, Old Balance, Cash Receipt, Total Balance */}
          <td colSpan={2} className="p-0 align-top box-border">
            <table className={`w-full max-w-full table-fixed box-border border-collapse bill-summary-table ${footerFont}`}>
              <colgroup>
                <col style={{ width: '47%' }} />
                <col style={{ width: '53%' }} />
              </colgroup>
              <tbody>
                <tr className="border-b border-black last:border-b-0">
                  <td className={`${summaryCellPad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    Total
                  </td>
                  <td className={`${summaryCellPad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    {formatBillAmount(subTotal)}
                  </td>
                </tr>
                <tr className="border-b border-black last:border-b-0">
                  <td className={`${summaryCellPad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    Expense
                  </td>
                  <td className={`${summaryCellPad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    {formatBillAmount(expTotal)}
                  </td>
                </tr>
                <tr className="border-b border-black last:border-b-0 bg-slate-50 print:bg-transparent">
                  <td className={`${summaryCellPad} font-bold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    Net Total
                  </td>
                  <td className={`${summaryCellPad} text-right font-mono font-black whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                    {formatBillAmount(netTotal)}
                  </td>
                </tr>
                {oldBalance !== undefined && (
                  <tr className="border-b border-black last:border-b-0">
                    <td className={`${summaryCellPad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                      Old Balance
                    </td>
                    <td className={`${summaryCellPad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                      {formatBillAmount(oldBalance)}
                    </td>
                  </tr>
                )}
                {cashReceipt !== undefined && cashReceipt > 0 && (
                  <tr className="border-b border-black last:border-b-0">
                    <td className={`${summaryCellPad} font-semibold text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-emerald-800 print:text-black`}>
                      Cash Receipt
                    </td>
                    <td className={`${summaryCellPad} text-right font-mono font-bold whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-emerald-800 print:text-black`}>
                      -{formatBillAmount(cashReceipt)}
                    </td>
                  </tr>
                )}
                {oldBalance !== undefined && (
                  <tr className="border-b border-black last:border-b-0 bg-slate-100 print:bg-transparent">
                    <td className={`${summaryCellPad} font-black text-left border-r border-black whitespace-nowrap box-border ${summaryLabelFont} text-slate-950 dark:text-slate-950 print:text-black`}>
                      Total Balance
                    </td>
                    <td className={`${summaryCellPad} text-right font-mono font-black whitespace-nowrap tabular-nums box-border ${summaryValueFont} text-rose-700 print:text-black`}>
                      {formatBillAmount(totalBalance)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </tfoot>
  );

  const renderBottomFooterSection = () => (
    <div
      className="bill-bottom-footer"
      style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
    >
      <div className={`${isB7 ? 'mt-1 pt-0.5' : isB6 || isA5 ? 'mt-0.5 pt-0.5' : 'mt-1.5 pt-1'} border-t border-slate-100 print:border-none text-slate-950 dark:text-slate-950 print:text-black`}>
        <BillWordsAndTermsBlock
          amount={netTotal}
          pageSize={pageSize}
          companyNameRight={
            pageSize === 'a5' || pageSize === 'a4'
              ? `FOR, ${(currentProfile?.name || 'HARIKRIPA FRUIT COMPANY').replace(/^FOR,?\s*/i, '').trim()}`
              : undefined
          }
        />
      </div>

      {/* Software footer */}
      <div className={`${isB7 ? 'mt-1 pt-0.5 text-[7.5px]' : isB6 || isA5 ? 'mt-0.5 pt-0.5 text-[7.5px] print:text-[8px]' : 'mt-1.5 pt-0.5 text-[8px] sm:text-[8.5px]'} border-t border-dotted border-slate-300 print:border-black/40 text-left text-slate-700 dark:text-slate-700 print:text-black font-mono leading-tight`}>
        <div>Software Developed By: {currentProfile.softwareDevelopedBy || 'Klyia Technology'}</div>
      </div>
    </div>
  );

  const renderItemRow = (it: BillingLineItem, idx: number, serialNo: number, customRowHeight?: string) => {
    const lineKg = Number((it as any).weight ?? it.kg) || 0;
    const lineAmount =
      it.amount !== undefined
        ? it.amount
        : calculateWholesaleItemAmount(it.quantity, it.unit, lineKg, it.rate);

    return (
      <tr
        key={it.id || serialNo}
        className={`print:text-black ${customRowHeight || rowHeight}`}
      >
        <td className={`border-r border-black ${isB7 ? 'border-l-0 px-[2px] py-[3px] text-[10.5px] print:text-[11px] font-bold' : `px-0.5 ${isB6 || isA5 ? 'py-[2px]' : 'py-1'}`} box-border whitespace-nowrap tabular-nums text-center font-mono print:font-bold print:text-black align-middle`}>
          {serialNo}
        </td>
        <td
          className={`border-r border-black ${isB7 ? 'pl-[4px] pr-[3px] py-[3px] font-bold' : `pl-1.5 pr-1 ${isB6 || isA5 ? 'py-[2px]' : 'py-1'} font-semibold`} box-border print:font-bold print:text-black align-middle overflow-hidden ${getBillItemNameCellClass(it.fruitName, pageSize, saleType)}`}
        >
          {it.fruitName || 'ITEM'}
        </td>
        <td
          className={`border-r border-black ${tablePad} box-border text-right font-mono ${isB7 ? 'font-bold' : 'font-medium print:font-semibold'} print:text-black align-middle ${
            !isLivePreview
              ? `bill-qty-cell whitespace-nowrap ${
                  isB7
                    ? 'text-[9.5px] print:text-[10px] tracking-tight'
                    : isB6
                    ? 'text-[9px] print:text-[10px] tracking-tight print:px-1'
                    : 'print:tracking-tight print:px-1'
                }`
              : `${isB7 ? 'text-[9.5px] tracking-tight ' : ''}print:whitespace-nowrap print:tracking-tight print:px-1`
          }`}
        >
          <span className="bill-qty-nowrap inline-block whitespace-nowrap">
            {formatBillQtyWithUnit(it.quantity, it.unit)}
          </span>
        </td>
        <td className={`border-r border-black ${tablePad} box-border whitespace-nowrap tabular-nums ${isB7 ? 'text-[10.5px] print:text-[11px] font-bold tracking-tight' : ''} text-right font-mono print:font-bold print:text-black align-middle`}>
          {lineKg > 0 ? lineKg : 0}
        </td>
        <td className={`border-r border-black ${tablePad} box-border whitespace-nowrap tabular-nums ${isB7 ? 'text-[10px] print:text-[10.5px] font-bold tracking-tight' : isB6 ? 'tracking-tight' : ''} text-right font-mono print:font-bold print:text-black align-middle`}>
          {formatBillAmount(it.rate)}
        </td>
        <td className={`${isB7 ? 'border-r-0 ' : ''}${tablePad} box-border whitespace-nowrap tabular-nums ${isB7 ? 'text-[10.5px] print:text-[11px] font-bold tracking-tight' : isB6 ? 'text-[9.5px] print:text-[10.5px] tracking-tight' : pageSize === 'compact' ? 'text-[10.5px] print:text-[11px] tracking-tight' : ''} text-right font-mono font-bold print:text-black align-middle`}>
          {formatBillAmount(lineAmount)}
        </td>
      </tr>
    );
  };

  if (isB7) {
    return (
      <div
        id={isLivePreview ? 'mandi-live-preview-canvas' : 'mandi-print-area'}
        data-paper-size={pageSize}
        data-bill-kind="sale-bill"
        data-sale-type={isCreditSale ? 'credit' : 'cash'}
        data-compat-105="true"
        data-theme-isolated="true"
        className={`bg-white text-slate-900 font-sans leading-tight ${
          isLivePreview
            ? 'border border-slate-300 print:border-none'
            : 'border border-slate-200 print:border-none'
        } print:p-0 print:m-0 box-border shadow-sm mx-auto print-bill-canvas ${sizeClasses}`}
        style={{ fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif", boxSizing: 'border-box' }}
      >
        {b7ItemPages.map((pageItems, pageIdx) => {
          const isLastPage = pageIdx === b7ItemPages.length - 1;
          const totalPages = b7ItemPages.length;
          const startSerial = getB7PageStartSerial(pageIdx);
          const pageRowHeight = getB7RowHeightClass(pageItems.length);

          return (
            <div
              key={pageIdx}
              data-b7-page={pageIdx + 1}
              data-b7-total-pages={totalPages}
              className={`b7-bill-page flex flex-col justify-between box-border bg-white text-slate-900 pt-2.5 px-2.5 pb-1.5 print:p-0 ${
                !isLivePreview ? 'min-h-[484px] print:min-h-0' : ''
              } ${!isLastPage ? 'b7-bill-page-break border-b-2 border-dashed border-slate-300 mb-3 print:border-none print:mb-0' : ''}`}
            >
              {/* 1. Fixed Header (First Page Only) */}
              {pageIdx === 0 && renderFixedHeaderSection()}

              {/* 2 & 3. Framed Dynamic Middle Item Table + Pinned Footer Summary */}
              <div className="b7-bill-frame flex-1 flex flex-col border border-black box-border min-h-0">
                {/* Dynamic Middle Item Table (0 artificial blank rows, max 10 items per page) */}
                <table className={`w-full max-w-full table-fixed box-border border-collapse border-0 bill-items-table b7-bill-table b7-single-line-table ${tableBodyFont}`}>
                  {renderTableColGroup()}
                  <thead>
                    <tr className={`border-b border-black font-bold uppercase ${tableHeadFont} bg-slate-50 print:bg-transparent text-slate-950 print:text-black`}>
                      <th className="border-l-0 border-r border-black px-[2px] py-[3.5px] box-border text-center font-bold tracking-tight whitespace-nowrap">No.</th>
                      <th className="border-r border-black pl-[4px] pr-[3px] py-[3.5px] whitespace-nowrap box-border text-left font-bold">ITEM NAME</th>
                      <th className={`border-r border-black ${tablePad} box-border text-right font-bold ${!isLivePreview ? 'bill-qty-col' : 'print:whitespace-nowrap'} whitespace-nowrap`}>QTY</th>
                      <th className={`border-r border-black ${tablePad} box-border text-right font-bold tracking-tight whitespace-nowrap`}>KG</th>
                      <th className={`border-r border-black ${tablePad} box-border text-right font-bold whitespace-nowrap`}>RATE</th>
                      <th className={`border-r-0 ${tablePad} box-border text-right font-bold whitespace-nowrap`}>AMOUNT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageItems.map((it, idx) => renderItemRow(it, idx, startSerial + idx + 1, pageRowHeight))}
                  </tbody>
                </table>

                {/* Exact colgroup-matched Column-Border Bridge: fills middle gap without artificial blank rows and aligns 0.0px with table borders */}
                {!isLivePreview && (
                  <div className="b7-columns-fill flex-1 flex flex-col w-full min-h-[2px]" aria-hidden="true">
                    <table className="w-full h-full flex-1 table-fixed box-border border-collapse border-0">
                      {renderTableColGroup()}
                      <tbody>
                        <tr className="h-full">
                          <td className="border-l-0 border-r border-black p-0 box-border">&nbsp;</td>
                          <td className="border-r border-black p-0 box-border">&nbsp;</td>
                          <td className="border-r border-black p-0 box-border">&nbsp;</td>
                          <td className="border-r border-black p-0 box-border">&nbsp;</td>
                          <td className="border-r border-black p-0 box-border">&nbsp;</td>
                          <td className="border-r-0 p-0 box-border">&nbsp;</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Fixed Footer Summary inside frame */}
                {isLastPage ? (
                  <table className={`w-full max-w-full table-fixed box-border border-collapse b7-footer-summary-table ${tableBodyFont}`}>
                    {renderTableColGroup()}
                    {renderFooterRows()}
                  </table>
                ) : (
                  <div className="border-t border-black px-1.5 py-1 flex items-center justify-between text-[7.5px] print:text-[8px] font-bold text-slate-950 print:text-black bg-slate-50/70 print:bg-transparent">
                    <span>Continued on Page {pageIdx + 2} of {totalPages}...</span>
                    <span>Page {pageIdx + 1} of {totalPages}</span>
                  </div>
                )}
              </div>

              {/* Fixed Bottom Words, Signature & Software Footer */}
              <div className="b7-bill-bottom-area shrink-0">
                {isLastPage ? (
                  renderBottomFooterSection()
                ) : (
                  <div className="bill-bottom-footer" style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}>
                    <div className="mt-1.5 pt-1 flex justify-between items-end text-[8px] print:text-[8.5px] text-slate-950 dark:text-slate-950 print:text-black">
                      <div className="font-semibold italic text-slate-700 print:text-black">
                        Items 1–{startSerial + pageItems.length} of {items.length}
                      </div>
                    </div>
                    <div className="mt-1 pt-0.5 text-[7.5px] border-t border-dotted border-slate-300 print:border-black/40 text-left text-slate-700 dark:text-slate-700 print:text-black font-mono leading-tight">
                      <div>Software Developed By: {currentProfile.softwareDevelopedBy || 'Klyia Technology'}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div
      id={isLivePreview ? 'mandi-live-preview-canvas' : 'mandi-print-area'}
      data-paper-size={pageSize}
      data-bill-kind="sale-bill"
      data-sale-type={isCreditSale ? 'credit' : 'cash'}
      data-theme-isolated="true"
      className={`bg-white text-slate-900 font-sans leading-tight ${
        isLivePreview
          ? 'border border-slate-300 print:border-none'
          : 'border border-slate-200 print:border-none'
      } print:p-0 print:m-0 box-border shadow-sm mx-auto print-bill-canvas ${sizeClasses}`}
      style={{ fontFamily: "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif", boxSizing: 'border-box' }}
    >
      {renderFixedHeaderSection()}

      {/* Exact Table Format: No. | Item Name | Qty | KG | Rate | Amount */}
      <table className={`w-full max-w-full table-fixed box-border border-collapse border border-black bill-items-table ${isB6 ? 'b6-bill-table' : ''} ${tableBodyFont}`}>
        {renderTableColGroup()}
        <thead>
          <tr className={`border-b border-black font-bold uppercase ${tableHeadFont} bg-slate-50 print:bg-transparent text-slate-950 print:text-black`}>
            <th className="border-r border-black px-0.5 py-1 box-border text-center tracking-tight whitespace-nowrap">No.</th>
            <th className="border-r border-black pl-1.5 pr-1 py-1 box-border text-left">ITEM NAME</th>
            <th className={`border-r border-black ${tablePad} box-border text-right ${!isLivePreview ? 'bill-qty-col' : 'print:whitespace-nowrap'} whitespace-nowrap`}>QTY</th>
            <th className={`border-r border-black ${tablePad} box-border text-right whitespace-nowrap`}>KG</th>
            <th className={`border-r border-black ${tablePad} box-border text-right whitespace-nowrap`}>RATE</th>
            <th className={`${tablePad} box-border text-right whitespace-nowrap`}>AMOUNT</th>
          </tr>
        </thead>
        <tbody>
          {displayedItems.map((it, idx) => renderItemRow(it, idx, idx + 1))}

          {/* Preserved Blank Rows for Mandi Balance */}
          {Array.from({ length: blankRowsCount }).map((_, bIdx) => (
            <tr key={`blank-${bIdx}`} className={rowHeight}>
              <td className="border-r border-black box-border px-0.5 py-[2px]">&nbsp;</td>
              <td className="border-r border-black box-border pl-1.5 pr-1 py-[2px]">&nbsp;</td>
              <td className={`border-r border-black box-border ${tablePad}`}>&nbsp;</td>
              <td className={`border-r border-black box-border ${tablePad}`}>&nbsp;</td>
              <td className={`border-r border-black box-border ${tablePad}`}>&nbsp;</td>
              <td className={`box-border ${tablePad}`}>&nbsp;</td>
            </tr>
          ))}
        </tbody>

        {/* Lower Section: Fixed Qty/KG Total Row + Balance Crate, Expenses & Financial Summary */}
        {renderFooterRows()}
      </table>

      {/* Bottom Words, Signature & Software footer kept together across page breaks */}
      {renderBottomFooterSection()}
    </div>
  );
};
