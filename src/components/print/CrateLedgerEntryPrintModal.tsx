import React, { useState, useEffect } from 'react';
import { CompanyProfile, CrateLedgerEntry, Customer } from '../../types';
import { db } from '../../services/db';
import { formatDate, formatCompanySignature } from '../../utils/formatters';
import { Printer, X, Building2, Box } from 'lucide-react';
import { BillShareButtons } from '../common/BillShareButtons';
import { ChooseBillPrintFormatModal } from '../common/ChooseBillPrintFormatModal';
import { PrintBusinessHeader } from '../common/PrintBusinessHeader';
import {
  BillPaperSize,
  getLastSelectedPaperSize,
  saveLastSelectedPaperSize,
} from '../../utils/pdfAndShareEngine';
import { formatCustomerContactsInline } from '../../utils/customerContactUtils';

interface CrateLedgerEntryPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  entry: CrateLedgerEntry;
  customer?: Customer;
  initialProfileId?: string;
}

export const CrateLedgerEntryPrintModal: React.FC<
  CrateLedgerEntryPrintModalProps
> = ({ isOpen, onClose, entry, customer, initialProfileId }) => {
  const profiles = db.getCompanyProfiles();
  const defaultProfile = db.getDefaultProfile() || profiles[0];

  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    initialProfileId || defaultProfile?.id || profiles[0]?.id || ''
  );
  const [pageSize, setPageSize] = useState<BillPaperSize>(() =>
    getLastSelectedPaperSize('a5')
  );
  const [isFormatModalOpen, setIsFormatModalOpen] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const latestDefault = db.getDefaultProfile();
      setSelectedProfileId(
        initialProfileId || latestDefault?.id || profiles[0]?.id || ''
      );
    }
  }, [isOpen, entry?.id, initialProfileId]);

  if (!isOpen || !entry) return null;

  const currentProfile: CompanyProfile =
    profiles.find((p) => p.id === selectedProfileId) ||
    defaultProfile ||
    profiles[0];

  const customerName = customer?.name || 'Customer';
  const customerContactLine = customer
    ? formatCustomerContactsInline(customer)
    : '';
  const customerContactValue = customerContactLine
    .replace(/^contact\s*:\s*/i, '')
    .trim();

  const referenceNumber =
    entry.referenceNo && entry.referenceNo !== 'OB'
      ? entry.referenceNo.trim()
      : '';
  const baseParticulars = (entry.particulars || '').trim() || '-';
  const particularsDisplay =
    referenceNumber &&
    !baseParticulars.toLowerCase().includes(referenceNumber.toLowerCase())
      ? `${baseParticulars} (Ref: ${referenceNumber})`
      : baseParticulars;

  const outQty = Number(entry.outQuantity) || 0;
  const inQty = Number(entry.inQuantity) || 0;
  const typeBalanceVal =
    entry.typeBalance !== undefined ? entry.typeBalance : entry.balance;
  const totalBalanceVal = Number(entry.balance) || 0;
  const totalKgVal = Number(entry.totalKg) || 0;
  const crateTypeName = (entry.crateName || 'Crate').trim();

  const safeRefSuffix = referenceNumber
    ? `_${referenceNumber.replace(/[^a-zA-Z0-9_-]+/g, '_')}`
    : '';
  const safeFilename = `Crate_Transaction_${customerName.replace(/\s+/g, '_')}_${entry.date}${safeRefSuffix}`;

  const summaryShareLines = [
    `Customer: ${customerName}`,
    `Date: ${formatDate(entry.date)}`,
    `Particulars: ${particularsDisplay}`,
    `Crate Type: ${crateTypeName}`,
    `OUT (Issued): ${outQty}`,
    `IN (Returned): ${inQty}`,
    `Type Balance: ${typeBalanceVal}`,
    `Total Balance: ${totalBalanceVal} ${totalBalanceVal === 1 ? 'Crate' : 'Crates'}`,
    `Total KG: ${totalKgVal} KG`,
  ].join('\n');

  return (
    <div className="fixed inset-0 z-[55] flex items-center justify-center bg-slate-900/70 p-2 sm:p-4 md:p-6 backdrop-blur-xs overflow-hidden">
      <div className="flex flex-col w-full max-w-3xl max-h-[90vh] max-h-[90dvh] rounded-xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Preview Controls Bar (Hidden on Print & PDF) */}
        <div className="shrink-0 flex flex-wrap items-center justify-between border-b border-slate-200 px-4 sm:px-6 py-2.5 sm:py-3 no-print bg-slate-50 dark:border-slate-800 dark:bg-slate-800/80 gap-2 sm:gap-3 z-10">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Box className="h-3.5 w-3.5 text-sky-600" />
              Crate Receipt Print Preview
            </span>

            <div className="flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={selectedProfileId}
                onChange={(e) => setSelectedProfileId(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800 outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}{' '}
                    {p.shortName || p.shortCode
                      ? `(${p.shortName || p.shortCode})`
                      : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1 text-xs">
              {(['b7', 'b6', 'a5', 'a4'] as BillPaperSize[]).map(
                (sizeKey) => (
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
                    {sizeKey === 'b7'
                      ? 'Small Bill'
                      : sizeKey === 'a5'
                      ? 'A5 Medium Bill'
                      : sizeKey.toUpperCase()}
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <BillShareButtons
              elementId="crate-adjustment-print-area"
              filename={safeFilename}
              customerMobile={customer?.mobile}
              title={`Crate Receipt - ${customerName}`}
              summaryText={summaryShareLines}
              defaultPaperSize={pageSize}
              onPaperSizeChange={setPageSize}
              useCompatB7={true}
              optionLabelOverrides={{ b7: 'Small Bill', a5: 'A5 Medium Bill' }}
            />
            <button
              type="button"
              onClick={() => setIsFormatModalOpen(true)}
              className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 shadow-xs cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close print preview"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Printable Individual Crate Transaction Canvas */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto pt-3 px-3 pb-4 sm:pt-4 sm:px-6 sm:pb-6 bg-slate-100 dark:bg-slate-950">
          <div
            id="crate-adjustment-print-area"
            data-paper-size={pageSize}
            data-compat-105="true"
            data-theme-isolated="true"
            data-crate-ledger-entry-id={entry.id}
            className={`crate-statement-modern-print crate-adjustment-modern-print mx-auto bg-white text-slate-900 border border-slate-300 print:border-none print:shadow-none print:p-0 print:m-0 box-border shadow-sm print-bill-canvas overflow-visible ${
              pageSize === 'a4'
                ? 'max-w-[730px] w-full text-[12px] pt-1.5 px-5 pb-5 sm:pt-2 sm:px-6 sm:pb-6'
                : pageSize === 'a5'
                ? 'max-w-[550px] w-full text-[10.5px] pt-1.5 px-3.5 pb-4 sm:pt-1.5 sm:px-4 sm:pb-4'
                : pageSize === 'b6'
                ? 'max-w-[430px] w-full text-[10px] pt-1 px-2.5 pb-2 sm:px-3'
                : pageSize === 'b7'
                ? 'max-w-[397px] w-full text-[9px] pt-1 px-2 pb-1.5'
                : 'max-w-[490px] w-full text-[11px] pt-1 px-3.5 pb-3.5 sm:pt-1.5 sm:px-4 sm:pb-4'
            }`}
            style={{
              fontFamily:
                "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif",
            }}
          >
            {/* Centered Company Header */}
            <div
              className={`crate-adj-business-header text-center border-b border-black overflow-visible ${
                pageSize === 'b7' ? 'pb-0.5 mb-1' : pageSize === 'a5' || pageSize === 'a4' ? 'pb-1 mb-1' : 'pb-1 mb-1.5'
              } pt-0`}
            >
              <PrintBusinessHeader
                profile={currentProfile}
                variant="ledger-centered"
                paperSize={pageSize}
                compactCrateAdjustment={true}
                className="border-b-0 pb-0 mb-0 pt-0 overflow-visible"
              />
            </div>

            {/* Statement Title Band */}
            <div
              className={`crate-stmt-title-band border-y border-black bg-slate-100 flex items-center justify-center gap-2 ${
                pageSize === 'b7'
                  ? 'py-0.5 px-1.5 mb-1.5'
                  : pageSize === 'b6' || pageSize === 'a5'
                  ? 'py-1 px-2 mb-2'
                  : 'py-1 px-2.5 mb-2.5'
              }`}
            >
              <span
                className={`crate-stmt-title-text font-black uppercase tracking-[0.12em] text-black ${
                  pageSize === 'b7'
                    ? 'text-[9.5px]'
                    : pageSize === 'b6'
                    ? 'text-[10.5px]'
                    : pageSize === 'a5'
                    ? 'text-[11.5px]'
                    : 'text-[13px]'
                }`}
              >
                CRATE RECEIPT
              </span>
            </div>

            {/* Customer Details */}
            <div
              className={`crate-stmt-info-grid grid grid-cols-12 border border-slate-400 rounded-md overflow-hidden bg-white ${
                pageSize === 'b7' ? 'mb-1.5' : pageSize === 'b6' || pageSize === 'a5' ? 'mb-2' : 'mb-3'
              }`}
            >
              <div
                className={`crate-stmt-customer-col col-span-7 bg-white ${
                  pageSize === 'b7'
                    ? 'p-1.5'
                    : pageSize === 'b6' || pageSize === 'a5'
                    ? 'p-2'
                    : 'p-2.5'
                }`}
              >
                <div
                  className={`crate-stmt-info-eyebrow font-extrabold uppercase tracking-[0.1em] text-slate-600 mb-0.5 ${
                    pageSize === 'b7' ? 'text-[7px]' : pageSize === 'a5' ? 'text-[8px]' : 'text-[9px]'
                  }`}
                >
                  CUSTOMER DETAILS
                </div>
                <div
                  className={`crate-stmt-party-name font-black uppercase text-black leading-snug ${
                    pageSize === 'b7'
                      ? 'text-[11.5px] print:text-[12px]'
                      : pageSize === 'b6'
                      ? 'text-[11.5px]'
                      : pageSize === 'a5'
                      ? 'text-[12.5px]'
                      : 'text-[14px]'
                  }`}
                >
                  M/s. {customerName}
                </div>
                <div
                  className={`crate-stmt-info-line font-bold text-black leading-snug mt-0.5 tabular-nums ${
                    pageSize === 'b7' ? 'text-[9px] print:text-[9.5px]' : pageSize === 'a5' ? 'text-[10px]' : 'text-[11px]'
                  }`}
                >
                  Contact: {customerContactValue || '-'}
                </div>
              </div>

              <div
                className={`crate-stmt-summary-col col-span-5 border-l border-slate-300 bg-slate-50 flex flex-col justify-center gap-1 ${
                  pageSize === 'b7'
                    ? 'p-1.5 text-[8px]'
                    : pageSize === 'b6'
                    ? 'p-2 text-[9.5px]'
                    : pageSize === 'a5'
                    ? 'p-2 text-[10px]'
                    : 'p-2.5 text-[11.5px]'
                }`}
              >
                <div className="crate-stmt-summary-row flex items-baseline justify-between gap-2 text-black">
                  <span className="font-bold">Date:</span>
                  <span className="font-black text-right tabular-nums">
                    {formatDate(entry.date)}
                  </span>
                </div>
                <div className="crate-stmt-summary-row flex items-baseline justify-between gap-2 text-black">
                  <span className="font-bold">Crate Type:</span>
                  <span className="font-black text-right">
                    {crateTypeName}
                  </span>
                </div>
              </div>
            </div>

            {/* Particulars / Reference Table */}
            <table
              className={`crate-adj-table w-full border-collapse border border-black ${
                pageSize === 'b7'
                  ? 'text-[8px] mb-1.5'
                  : pageSize === 'b6'
                  ? 'text-[9.5px] mb-2'
                  : pageSize === 'a5'
                  ? 'text-[10.5px] mb-2'
                  : 'text-xs mb-2.5'
              }`}
            >
              <colgroup>
                <col style={{ width: '34%' }} />
                <col style={{ width: '66%' }} />
              </colgroup>
              <tbody>
                <tr className="bg-white border-b border-slate-300">
                  <td
                    className={`font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-1.5'
                    }`}
                  >
                    Particulars / Reference
                  </td>
                  <td
                    className={`font-bold text-black align-middle break-words ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-1.5'
                    }`}
                  >
                    {particularsDisplay}
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Selected Transaction Quantities & Balances Table */}
            <table
              data-crate-entry-details-table="true"
              className={`crate-adj-table w-full border-collapse border border-black ${
                pageSize === 'b7'
                  ? 'text-[8px] mb-1.5'
                  : pageSize === 'b6'
                  ? 'text-[9.5px] mb-2'
                  : pageSize === 'a5'
                  ? 'text-[10.5px] mb-2.5'
                  : 'text-xs mb-3'
              }`}
            >
              <colgroup>
                <col style={{ width: '23%' }} />
                <col style={{ width: '23%' }} />
                <col style={{ width: '24%' }} />
                <col style={{ width: '30%' }} />
              </colgroup>
              <thead>
                <tr className="bg-slate-100 border-b border-black">
                  <th
                    className={`text-center font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : pageSize === 'a5' ? 'px-1.5 py-1.5' : 'px-2 py-1.5'
                    }`}
                  >
                    OUT (Issued)
                  </th>
                  <th
                    className={`text-center font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : pageSize === 'a5' ? 'px-1.5 py-1.5' : 'px-2 py-1.5'
                    }`}
                  >
                    IN (Returned)
                  </th>
                  <th
                    className={`text-center font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : pageSize === 'a5' ? 'px-1.5 py-1.5' : 'px-2 py-1.5'
                    }`}
                  >
                    Type Balance
                  </th>
                  <th
                    className={`text-center font-extrabold uppercase text-black align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : pageSize === 'a5' ? 'px-1.5 py-1.5' : 'px-2 py-1.5'
                    }`}
                  >
                    Total Balance
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="bg-white border-b border-slate-300">
                  <td
                    className={`text-center font-black text-black border-r border-slate-400 align-middle tabular-nums ${
                      pageSize === 'b7' ? 'px-1 py-1.5 text-[9px]' : pageSize === 'a5' ? 'px-1.5 py-1.5 text-[11.5px]' : 'px-2 py-2 text-[13px]'
                    }`}
                  >
                    {outQty}
                  </td>
                  <td
                    className={`text-center font-black text-black border-r border-slate-400 align-middle tabular-nums ${
                      pageSize === 'b7' ? 'px-1 py-1.5 text-[9px]' : pageSize === 'a5' ? 'px-1.5 py-1.5 text-[11.5px]' : 'px-2 py-2 text-[13px]'
                    }`}
                  >
                    {inQty}
                  </td>
                  <td
                    className={`text-center font-black text-black border-r border-slate-400 align-middle tabular-nums ${
                      pageSize === 'b7' ? 'px-1 py-1.5 text-[9px]' : pageSize === 'a5' ? 'px-1.5 py-1.5 text-[11.5px]' : 'px-2 py-2 text-[13px]'
                    }`}
                  >
                    {typeBalanceVal}
                  </td>
                  <td
                    className={`text-center font-black text-black align-middle tabular-nums ${
                      pageSize === 'b7' ? 'px-1 py-1.5 text-[9px]' : pageSize === 'a5' ? 'px-1.5 py-1.5 text-[11.5px]' : 'px-2 py-2 text-[13px]'
                    }`}
                  >
                    {totalBalanceVal} {totalBalanceVal === 1 ? 'Crate' : 'Crates'}
                  </td>
                </tr>
                <tr className="crate-adj-total-balance-row bg-slate-50 border-t border-black">
                  <td
                    colSpan={3}
                    className={`font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-2'
                    }`}
                  >
                    Total KG
                  </td>
                  <td
                    className={`text-center font-black text-black align-middle tabular-nums ${
                      pageSize === 'b7'
                        ? 'px-1 py-1 text-[8.5px]'
                        : pageSize === 'a5'
                        ? 'px-1.5 py-1.5 text-[11.5px]'
                        : 'px-2 py-2 text-[13px]'
                    }`}
                  >
                    {totalKgVal} KG
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Signature Footer (Customer Signature excluded from Small Bill / B7) */}
            <div
              className={`crate-stmt-signatory-row ${
                pageSize === 'b7'
                  ? 'mt-2 text-[8px] justify-end'
                  : pageSize === 'b6'
                  ? 'mt-3 text-[10px] justify-between'
                  : pageSize === 'a5'
                  ? 'mt-3.5 text-[10.5px] justify-between'
                  : 'mt-5 text-xs justify-between'
              } flex items-end`}
            >
              {pageSize !== 'b7' && (
                <div className="text-center">
                  <div className="w-28 border-b border-black mb-1"></div>
                  <span className={`${pageSize === 'a5' ? 'text-[9.5px]' : 'text-[10px]'} font-semibold text-black`}>
                    Customer Signature
                  </span>
                </div>
              )}
              <div className="text-right">
                <div
                  className={`font-bold uppercase text-black ${
                    pageSize === 'b7' ? 'text-[9px] print:text-[9.5px]' : pageSize === 'a5' ? 'text-[10px]' : 'text-[11px]'
                  }`}
                >
                  {formatCompanySignature(currentProfile)}
                </div>
                <div
                  className={`${
                    pageSize === 'b7' ? 'text-[7.5px] mt-2' : pageSize === 'a5' ? 'text-[9px] mt-3' : 'text-[9.5px] mt-4'
                  } font-semibold uppercase tracking-wider text-black`}
                >
                  AUTHORISED SIGNATURE
                </div>
              </div>
            </div>

            {/* Software Footer */}
            <div
              className={`${
                pageSize === 'b7'
                  ? 'mt-1.5 pt-0.5 text-[7px]'
                  : pageSize === 'b6' || pageSize === 'a5'
                  ? 'mt-2.5 pt-0.5 text-[7.5px]'
                  : 'mt-4 pt-1 text-[8px] sm:text-[8.5px]'
              } border-t border-dotted border-slate-400 print:border-black/40 text-left text-slate-600 print:text-black font-mono`}
            >
              Software Developed by:{' '}
              {currentProfile?.softwareDevelopedBy ||
                defaultProfile?.softwareDevelopedBy ||
                'Klyia Technology'}
            </div>
          </div>
        </div>
      </div>

      {/* Format Selection Dialog for Print Button */}
      <ChooseBillPrintFormatModal
        isOpen={isFormatModalOpen}
        onClose={() => setIsFormatModalOpen(false)}
        documentTitle={`Crate Receipt - ${customerName}`}
        elementId="crate-adjustment-print-area"
        filename={safeFilename}
        defaultSize={pageSize}
        initialAction="print"
        onPaperSizeChange={setPageSize}
        useCompatB7={true}
        optionLabelOverrides={{ b7: 'Small Bill', a5: 'A5 Medium Bill' }}
      />
    </div>
  );
};
