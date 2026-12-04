import React, { useState, useEffect } from 'react';
import {
  CompanyProfile,
  CrateLedgerEntry,
  CrateTransaction,
  CrateType,
  Customer,
} from '../../types';
import { db } from '../../services/db';
import { getCustomerCrateStatement } from '../../services/accounting';
import { formatCompanySignature } from '../../utils/formatters';
import {
  Printer,
  X,
  Building2,
  Box,
  ArrowDownLeft,
  ArrowUpRight,
} from 'lucide-react';
import { BillShareButtons } from '../common/BillShareButtons';
import { ChooseBillPrintFormatModal } from '../common/ChooseBillPrintFormatModal';
import { PrintBusinessHeader } from '../common/PrintBusinessHeader';
import {
  BillPaperSize,
  getLastSelectedPaperSize,
  saveLastSelectedPaperSize,
} from '../../utils/pdfAndShareEngine';
import { formatCustomerContactsInline } from '../../utils/customerContactUtils';

export interface CrateSizeMovementRow {
  sizeKey: string;
  weightKg: number;
  sizeLabel: string;
  inQuantity: number;
  outQuantity: number;
}

export function buildCrateSizeMovementSummary(
  entries: CrateLedgerEntry[] = [],
  currentTransaction?: CrateTransaction | null,
  crateTypes: CrateType[] = db.getCrateTypes()
): { rows: CrateSizeMovementRow[]; totalIn: number; totalOut: number } {
  const sizeMap = new Map<string, CrateSizeMovementRow>();

  const addMovement = (
    crateTypeId: string | undefined,
    crateName: string | undefined,
    weightKg: number | undefined,
    inQtyRaw: number | undefined,
    outQtyRaw: number | undefined
  ) => {
    const inQty = Number(inQtyRaw) || 0;
    const outQty = Number(outQtyRaw) || 0;
    if (inQty === 0 && outQty === 0) return;

    const trimmedName = (crateName || '').trim();
    const matchedType = crateTypes.find(
      (ct) =>
        (crateTypeId && ct.id === crateTypeId) ||
        (trimmedName && ct.name.trim().toLowerCase() === trimmedName.toLowerCase())
    );

    let parsedWeight = Number(matchedType?.defaultWeightKg) || 0;
    if (parsedWeight <= 0 && trimmedName) {
      const m = trimmedName.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilo|kgs|kilos)?/i);
      if (m) parsedWeight = Number(m[1]) || 0;
    }
    if (parsedWeight <= 0) {
      parsedWeight = Number(weightKg) || 0;
    }

    const hasNumericWeight = parsedWeight > 0;
    const sizeKey = hasNumericWeight
      ? `kg-${parsedWeight}`
      : `name-${(trimmedName || crateTypeId || 'crate').toLowerCase()}`;
    const sizeLabel = hasNumericWeight
      ? `${parsedWeight} kg`
      : trimmedName || 'Crate';

    const existing = sizeMap.get(sizeKey);
    if (existing) {
      existing.inQuantity += inQty;
      existing.outQuantity += outQty;
    } else {
      sizeMap.set(sizeKey, {
        sizeKey,
        weightKg: hasNumericWeight ? parsedWeight : Number.MAX_SAFE_INTEGER,
        sizeLabel,
        inQuantity: inQty,
        outQuantity: outQty,
      });
    }
  };

  for (const entry of entries) {
    if (entry.id.startsWith('ob-')) continue;
    addMovement(
      entry.crateTypeId,
      entry.crateName,
      entry.weightKg,
      entry.inQuantity,
      entry.outQuantity
    );
  }

  if (
    currentTransaction &&
    !entries.some((entry) => entry.id === currentTransaction.id)
  ) {
    addMovement(
      currentTransaction.crateTypeId,
      currentTransaction.crateName,
      currentTransaction.weightKgPerCrate,
      currentTransaction.inQuantity,
      currentTransaction.outQuantity
    );
  }

  const rows = Array.from(sizeMap.values())
    .filter((row) => row.inQuantity > 0 || row.outQuantity > 0)
    .sort((a, b) => {
      if (a.weightKg !== b.weightKg) return a.weightKg - b.weightKg;
      return a.sizeLabel.localeCompare(b.sizeLabel);
    });

  const totalIn = rows.reduce((sum, row) => sum + row.inQuantity, 0);
  const totalOut = rows.reduce((sum, row) => sum + row.outQuantity, 0);
  return { rows, totalIn, totalOut };
}

interface CrateAdjustmentPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  transaction: CrateTransaction;
  entry?: CrateLedgerEntry;
  customer?: Customer;
  initialProfileId?: string;
}

export const CrateAdjustmentPrintModal: React.FC<
  CrateAdjustmentPrintModalProps
> = ({
  isOpen,
  onClose,
  transaction,
  entry,
  customer,
  initialProfileId,
}) => {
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
  }, [isOpen, transaction?.id, initialProfileId]);

  if (!isOpen || !transaction) return null;

  const currentProfile: CompanyProfile =
    profiles.find((p) => p.id === selectedProfileId) ||
    defaultProfile ||
    profiles[0];

  const resolvedCustomer =
    customer ||
    (transaction.customerId
      ? db.getCustomerById(transaction.customerId)
      : undefined);
  const customerName =
    resolvedCustomer?.name || transaction.customerName || 'Customer';
  const customerContactLine = resolvedCustomer
    ? formatCustomerContactsInline(resolvedCustomer)
    : '';
  const customerContactValue = customerContactLine
    .replace(/^contact\s*:\s*/i, '')
    .trim();

  // Read-only entry & balance lookup (never mutates transactions or balances)
  const customerCrateStatement = transaction.customerId
    ? getCustomerCrateStatement(transaction.customerId)
    : undefined;
  const matchedEntry =
    entry ||
    customerCrateStatement?.entries.find((e) => e.id === transaction.id);
  const totalBalanceAfterTx =
    matchedEntry?.balance !== undefined
      ? matchedEntry.balance
      : customerCrateStatement?.closingCrates !== undefined
      ? customerCrateStatement.closingCrates
      : Number(transaction.balanceQuantity) || 0;

  const sizeMovementSummary = buildCrateSizeMovementSummary(
    customerCrateStatement?.entries || [],
    transaction
  );

  const isCrateReturn = transaction.referenceType === 'Return';
  const txTypeLabel = isCrateReturn ? 'Crate Return' : 'Crate Receipt';
  const statementHeading = 'CRATE RECEIPT';

  const returnedQty = Number(transaction.inQuantity) || 0;
  const issuedQty = Number(transaction.outQuantity) || 0;
  const primaryQty =
    returnedQty > 0 && issuedQty === 0
      ? returnedQty
      : issuedQty > 0 && returnedQty === 0
      ? issuedQty
      : Math.max(returnedQty, issuedQty);
  const qtyUnitLabel = primaryQty === 1 ? 'Crate' : 'Crates';

  const referenceNumber = (
    transaction.referenceNo ||
    matchedEntry?.referenceNo ||
    ''
  ).trim();
  const remarksText = (transaction.notes || '').trim();
  const crateTypeName = (
    transaction.crateName ||
    matchedEntry?.crateName ||
    'Crate'
  ).trim();

  const safeRefSuffix = referenceNumber
    ? `_${referenceNumber.replace(/[^a-zA-Z0-9_-]+/g, '_')}`
    : '';
  const safeFilename = `Crate_Receipt_${customerName.replace(/\s+/g, '_')}_${transaction.date}${safeRefSuffix}`;

  const summaryShareLines = [
    `Customer: ${customerName}`,
    `Crate Type: ${crateTypeName}`,
    returnedQty > 0
      ? `Returned: ${returnedQty} ${returnedQty === 1 ? 'Crate' : 'Crates'}`
      : '',
    issuedQty > 0
      ? `Crates: ${issuedQty} ${issuedQty === 1 ? 'Crate' : 'Crates'}`
      : '',
    `Total Balance: ${totalBalanceAfterTx} ${totalBalanceAfterTx === 1 ? 'Crate' : 'Crates'}`,
    remarksText ? `Remarks: ${remarksText}` : '',
  ]
    .filter(Boolean)
    .join('\n');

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
                    {sizeKey === 'b7' ? 'Small Bill' : sizeKey === 'a5' ? 'A5 Medium Bill' : sizeKey.toUpperCase()}
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <BillShareButtons
              elementId="crate-adjustment-print-area"
              filename={safeFilename}
              customerMobile={resolvedCustomer?.mobile}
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

        {/* Printable Individual Crate Return / Adjustment Statement Canvas */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto p-3 sm:p-6 flex justify-center items-start bg-slate-100 dark:bg-slate-950">
          <div
            id="crate-adjustment-print-area"
            data-paper-size={pageSize}
            data-compat-105="true"
            data-theme-isolated="true"
            data-crate-tx-id={transaction.id}
            className={`crate-statement-modern-print crate-adjustment-modern-print bg-white text-slate-900 border border-slate-300 print:border-none print:shadow-none print:p-0 print:m-0 box-border shadow-sm print-bill-canvas ${
              pageSize === 'a4'
                ? 'max-w-[730px] w-full text-[12px] pt-2 px-5 pb-5 sm:pt-3 sm:px-6 sm:pb-6'
                : pageSize === 'a5'
                ? 'max-w-[550px] w-full text-[10.5px] pt-1.5 px-3.5 pb-4 sm:pt-2 sm:px-4 sm:pb-4'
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
            {/* Centered HKC Company Header (No Logo, Compact Sizing) */}
            <div className={`crate-adj-business-header text-center border-b border-black ${pageSize === 'b7' ? 'pb-0.5 mb-1' : 'pb-1 mb-1.5'} pt-0`}>
              <PrintBusinessHeader
                profile={currentProfile}
                variant="ledger-centered"
                paperSize={pageSize}
                compactCrateAdjustment={true}
                className="border-b-0 pb-0 mb-0 pt-0"
              />
            </div>

            {/* Statement Title Band */}
            <div
              className={`crate-stmt-title-band border-y border-black bg-slate-100 flex items-center justify-center gap-2 ${
                pageSize === 'b7'
                  ? 'py-0.5 px-1.5 mb-1.5'
                  : pageSize === 'b6'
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
                    : 'text-[13px]'
                }`}
              >
                {statementHeading}
              </span>
            </div>

            {/* Customer Details */}
            <div
              className={`crate-stmt-info-grid grid grid-cols-12 border border-slate-400 rounded-md overflow-hidden bg-white ${
                pageSize === 'b7' ? 'mb-1.5' : pageSize === 'b6' ? 'mb-2' : 'mb-3'
              }`}
            >
              <div
                className={`crate-stmt-customer-col col-span-12 bg-white ${
                  pageSize === 'b7'
                    ? 'p-1.5'
                    : pageSize === 'b6'
                    ? 'p-2'
                    : 'p-2.5'
                }`}
              >
                <div
                  className={`crate-stmt-info-eyebrow font-extrabold uppercase tracking-[0.1em] text-slate-600 mb-0.5 ${
                    pageSize === 'b7' ? 'text-[7px]' : 'text-[9px]'
                  }`}
                >
                  CUSTOMER DETAILS
                </div>
                <div
                  className={`crate-stmt-party-name font-black uppercase text-black leading-snug ${
                    pageSize === 'b7'
                      ? 'text-[10px]'
                      : pageSize === 'b6'
                      ? 'text-[11.5px]'
                      : 'text-[14px]'
                  }`}
                >
                  M/s. {customerName}
                </div>
                <div
                  className={`crate-stmt-info-line font-bold text-black leading-snug mt-0.5 tabular-nums ${
                    pageSize === 'b7' ? 'text-[7.5px]' : 'text-[11px]'
                  }`}
                >
                  Contact: {customerContactValue || '-'}
                </div>
              </div>
            </div>

            {/* Individual Transaction Details Table */}
            <table
              className={`crate-adj-table w-full border-collapse border border-black ${
                pageSize === 'b7'
                  ? 'text-[8px] mb-1.5'
                  : pageSize === 'b6'
                  ? 'text-[9.5px] mb-2'
                  : 'text-xs mb-3'
              }`}
            >
              <colgroup>
                <col style={{ width: '34%' }} />
                <col style={{ width: '32%' }} />
                <col style={{ width: '34%' }} />
              </colgroup>
              <thead>
                <tr className="bg-slate-100 border-b border-black">
                  <th
                    className={`text-center font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : 'px-2.5 py-2'
                    }`}
                  >
                    Transaction Type
                  </th>
                  <th
                    className={`text-center font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : 'px-2.5 py-2'
                    }`}
                  >
                    Crate Type
                  </th>
                  <th
                    className={`text-center font-extrabold uppercase text-black align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : 'px-2.5 py-2'
                    }`}
                  >
                    {isCrateReturn
                      ? 'Returned Crates'
                      : 'Crates'}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="bg-white border-b border-slate-300">
                  <td
                    className={`text-center font-bold text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1.5' : 'px-2.5 py-2.5'
                    }`}
                  >
                    {txTypeLabel}
                  </td>
                  <td
                    className={`text-center font-bold text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1.5' : 'px-2.5 py-2.5'
                    }`}
                  >
                    {crateTypeName}
                  </td>
                  <td
                    className={`text-center font-black text-black align-middle tabular-nums ${
                      pageSize === 'b7'
                        ? 'px-1 py-1.5 text-[8.5px]'
                        : 'px-2.5 py-2.5 text-[13px]'
                    }`}
                  >
                    {returnedQty > 0 && issuedQty > 0 ? (
                      <div className="flex flex-col items-center justify-center gap-0.5">
                        <span className="crate-stmt-qty-badge inline-flex items-center justify-center gap-1">
                          <ArrowDownLeft className="crate-stmt-dir-icon h-3 w-3 shrink-0 text-emerald-700 print:text-black" />
                          <span>
                            {returnedQty}{' '}
                            {returnedQty === 1 ? 'Crate' : 'Crates'} (Returned)
                          </span>
                        </span>
                        <span className="crate-stmt-qty-badge inline-flex items-center justify-center gap-1">
                          <ArrowUpRight className="crate-stmt-dir-icon h-3 w-3 shrink-0 text-amber-700 print:text-black" />
                          <span>
                            {issuedQty}{' '}
                            {issuedQty === 1 ? 'Crate' : 'Crates'} (Adjusted)
                          </span>
                        </span>
                      </div>
                    ) : returnedQty > 0 ? (
                      <span className="crate-stmt-qty-badge inline-flex items-center justify-center gap-1">
                        <ArrowDownLeft className="crate-stmt-dir-icon h-3 w-3 shrink-0 text-emerald-700 print:text-black" />
                        <span>
                          {returnedQty} {qtyUnitLabel}
                        </span>
                      </span>
                    ) : issuedQty > 0 ? (
                      <span className="crate-stmt-qty-badge inline-flex items-center justify-center gap-1">
                        <ArrowUpRight className="crate-stmt-dir-icon h-3 w-3 shrink-0 text-amber-700 print:text-black" />
                        <span>
                          {issuedQty} {qtyUnitLabel}
                        </span>
                      </span>
                    ) : (
                      <span>0 Crates</span>
                    )}
                  </td>
                </tr>

                {remarksText && (
                  <tr className="bg-white border-b border-black">
                    <td
                      className={`font-bold uppercase text-slate-700 print:text-black border-r border-slate-400 align-middle ${
                        pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                      }`}
                    >
                      Remarks / Reason
                    </td>
                    <td
                      colSpan={2}
                      className={`font-semibold text-black align-middle break-words ${
                        pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                      }`}
                    >
                      {remarksText}
                    </td>
                  </tr>
                )}

                <tr className="crate-adj-total-balance-row bg-slate-50 border-t border-black">
                  <td
                    colSpan={2}
                    className={`font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-2'
                    }`}
                  >
                    Total Balance
                  </td>
                  <td
                    className={`text-center font-black text-black align-middle tabular-nums ${
                      pageSize === 'b7'
                        ? 'px-1 py-1 text-[8.5px]'
                        : 'px-2.5 py-2 text-[13px]'
                    }`}
                  >
                    {totalBalanceAfterTx}{' '}
                    {totalBalanceAfterTx === 1 ? 'Crate' : 'Crates'}
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Size-Wise Crate Movement Summary (IN / OUT) */}
            <table
              data-crate-size-movement-table="true"
              className={`crate-adj-size-table w-full border-collapse border border-black ${
                pageSize === 'b7'
                  ? 'text-[8px] mb-1.5'
                  : pageSize === 'b6'
                  ? 'text-[9.5px] mb-2'
                  : 'text-xs mb-3'
              }`}
            >
              <colgroup>
                <col style={{ width: '40%' }} />
                <col style={{ width: '30%' }} />
                <col style={{ width: '30%' }} />
              </colgroup>
              <thead>
                <tr className="bg-slate-100 border-b border-black">
                  <th
                    className={`text-left font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                    }`}
                  >
                    Crate Size
                  </th>
                  <th
                    className={`text-right font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                    }`}
                  >
                    Crates IN (Received)
                  </th>
                  <th
                    className={`text-right font-extrabold uppercase text-black align-middle ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                    }`}
                  >
                    Crates OUT (Given)
                  </th>
                </tr>
              </thead>
              <tbody>
                {sizeMovementSummary.rows.length === 0 ? (
                  <tr className="bg-white border-b border-slate-300">
                    <td
                      colSpan={3}
                      className={`text-center font-medium text-slate-600 print:text-black ${
                        pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                      }`}
                    >
                      No crate movements
                    </td>
                  </tr>
                ) : (
                  sizeMovementSummary.rows.map((row) => (
                    <tr
                      key={row.sizeKey}
                      className="bg-white border-b border-slate-300"
                    >
                      <td
                        className={`text-left font-bold text-black border-r border-slate-400 align-middle ${
                          pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                        }`}
                      >
                        {row.sizeLabel}
                      </td>
                      <td
                        className={`text-right font-bold text-black border-r border-slate-400 align-middle tabular-nums ${
                          pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                        }`}
                      >
                        {row.inQuantity}
                      </td>
                      <td
                        className={`text-right font-bold text-black align-middle tabular-nums ${
                          pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                        }`}
                      >
                        {row.outQuantity}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="crate-adj-size-total-row bg-slate-50 border-t border-black">
                  <td
                    className={`text-left font-black uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                    }`}
                  >
                    Total
                  </td>
                  <td
                    className={`text-right font-black text-black border-r border-slate-400 align-middle tabular-nums ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                    }`}
                  >
                    {sizeMovementSummary.totalIn}
                  </td>
                  <td
                    className={`text-right font-black text-black align-middle tabular-nums ${
                      pageSize === 'b7' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                    }`}
                  >
                    {sizeMovementSummary.totalOut}
                  </td>
                </tr>
              </tfoot>
            </table>

            {/* Signature Footer (Customer Signature excluded from Small Bill / B7) */}
            <div
              className={`crate-stmt-signatory-row ${
                pageSize === 'b7'
                  ? 'mt-2 text-[8px] justify-end'
                  : pageSize === 'b6'
                  ? 'mt-3 text-[10px] justify-between'
                  : 'mt-5 text-xs justify-between'
              } flex items-end`}
            >
              {pageSize !== 'b7' && (
                <div className="text-center">
                  <div className="w-28 border-b border-black mb-1"></div>
                  <span className="text-[10px] font-semibold text-black">
                    Customer Signature
                  </span>
                </div>
              )}
              <div className="text-right">
                <div
                  className={`font-bold uppercase text-black ${
                    pageSize === 'b7' ? 'text-[8px]' : 'text-[11px]'
                  }`}
                >
                  {formatCompanySignature(currentProfile)}
                </div>
                <div
                  className={`${
                    pageSize === 'b7' ? 'text-[7.5px] mt-2' : 'text-[9.5px] mt-4'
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
                  : pageSize === 'b6'
                  ? 'mt-2 pt-0.5 text-[7.5px]'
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
