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

export interface CrateReceiptBreakdownRow {
  crateTypeId: string;
  crateName: string;
  weightKg: number;
  returnedQuantity: number;
  issuedQuantity: number;
  balance: number;
  isCurrentTransactionType: boolean;
}

export function buildCrateReceiptBreakdownRows(
  transaction: CrateTransaction,
  customerCrateStatement?: {
    entries: CrateLedgerEntry[];
    closingCrates: number;
  },
  crateTypes: CrateType[] = db.getCrateTypes(),
  matchedEntry?: CrateLedgerEntry,
  replacedTransactionId?: string
): { rows: CrateReceiptBreakdownRow[]; totalBalance: number } {
  const resolveTypeMeta = (typeId?: string, fallbackName?: string) => {
    const trimmedId = (typeId || '').trim();
    const trimmedName = (fallbackName || '').trim();
    const byId = trimmedId
      ? crateTypes.find(
          (c) =>
            c.id === trimmedId ||
            c.name.trim().toLowerCase() === trimmedId.toLowerCase()
        )
      : undefined;
    const byName =
      !byId && trimmedName
        ? crateTypes.find(
            (c) => c.name.trim().toLowerCase() === trimmedName.toLowerCase()
          )
        : undefined;
    const match = byId || byName;
    if (match) {
      return {
        id: match.id,
        name: match.name,
        weightKg: Number(match.defaultWeightKg) || 20,
      };
    }
    return {
      id: trimmedId || trimmedName || 'crate',
      name: trimmedName || trimmedId || 'Crate',
      weightKg: Number(transaction.weightKgPerCrate) || 20,
    };
  };

  const currentTxMeta = resolveTypeMeta(
    transaction.crateTypeId,
    transaction.crateName || matchedEntry?.crateName
  );
  const accMap = new Map<
    string,
    {
      crateTypeId: string;
      crateName: string;
      weightKg: number;
      issued: number;
      returned: number;
      balance: number;
    }
  >();

  const ensureAcc = (meta: { id: string; name: string; weightKg: number }) => {
    const existing = accMap.get(meta.id);
    if (existing) return existing;
    const created = {
      crateTypeId: meta.id,
      crateName: meta.name,
      weightKg: meta.weightKg,
      issued: 0,
      returned: 0,
      balance: 0,
    };
    accMap.set(meta.id, created);
    return created;
  };

  const entries = customerCrateStatement?.entries || [];
  const txIndex = entries.findIndex((e) => e.id === transaction.id);
  const txInQty = Number(transaction.inQuantity) || 0;
  const txOutQty = Number(transaction.outQuantity) || 0;

  if (txIndex >= 0) {
    for (let i = 0; i <= txIndex; i++) {
      const e = entries[i];
      const meta = resolveTypeMeta(e.crateTypeId, e.crateName);
      const acc = ensureAcc(meta);
      if (e.id.startsWith('ob-')) {
        const obQty = Number(e.balance) || 0;
        acc.balance += obQty;
        if (obQty > 0) acc.issued += obQty;
      } else {
        const outQ = Number(e.outQuantity) || 0;
        const inQ = Number(e.inQuantity) || 0;
        acc.issued += outQ;
        acc.returned += inQ;
        acc.balance += outQ - inQ;
      }
    }
  } else if (entries.length > 0) {
    for (const e of entries) {
      if (replacedTransactionId && e.id === replacedTransactionId) continue;
      const meta = resolveTypeMeta(e.crateTypeId, e.crateName);
      const acc = ensureAcc(meta);
      if (e.id.startsWith('ob-')) {
        const obQty = Number(e.balance) || 0;
        acc.balance += obQty;
        if (obQty > 0) acc.issued += obQty;
      } else {
        const outQ = Number(e.outQuantity) || 0;
        const inQ = Number(e.inQuantity) || 0;
        acc.issued += outQ;
        acc.returned += inQ;
        acc.balance += outQ - inQ;
      }
    }
    const txAcc = ensureAcc(currentTxMeta);
    txAcc.issued += txOutQty;
    txAcc.returned += txInQty;
    txAcc.balance += txOutQty - txInQty;
  } else {
    const txAcc = ensureAcc(currentTxMeta);
    txAcc.issued += txOutQty;
    txAcc.returned += txInQty;
    txAcc.balance =
      matchedEntry?.balance !== undefined
        ? matchedEntry.balance
        : Number(transaction.balanceQuantity) || 0;
  }

  const rows: CrateReceiptBreakdownRow[] = Array.from(accMap.values())
    .filter(
      (r) =>
        r.crateTypeId === currentTxMeta.id ||
        r.issued > 0 ||
        r.returned > 0 ||
        r.balance !== 0
    )
    .map((r) => {
      const isCurrent = r.crateTypeId === currentTxMeta.id;
      return {
        crateTypeId: r.crateTypeId,
        crateName: r.crateName,
        weightKg: r.weightKg,
        returnedQuantity: isCurrent ? txInQty : 0,
        issuedQuantity: isCurrent ? txOutQty : 0,
        balance: r.balance,
        isCurrentTransactionType: isCurrent,
      };
    })
    .sort((a, b) => {
      if (a.isCurrentTransactionType !== b.isCurrentTransactionType) {
        return a.isCurrentTransactionType ? -1 : 1;
      }
      if (a.weightKg !== b.weightKg) return b.weightKg - a.weightKg;
      return a.crateName.localeCompare(b.crateName);
    });

  const totalBalance = rows.reduce((sum, r) => sum + r.balance, 0);
  return { rows, totalBalance };
}

interface CrateAdjustmentPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  transaction: CrateTransaction;
  entry?: CrateLedgerEntry;
  customer?: Customer;
  initialProfileId?: string;
  replacedTransactionId?: string;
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
  replacedTransactionId,
}) => {
  const profiles = db.getCompanyProfiles();
  const defaultProfile = db.getDefaultProfile() || profiles[0];

  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    initialProfileId || defaultProfile?.id || profiles[0]?.id || ''
  );
  const [pageSize, setPageSize] = useState<BillPaperSize>('b7');
  const [isFormatModalOpen, setIsFormatModalOpen] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const latestDefault = db.getDefaultProfile();
      setSelectedProfileId(
        initialProfileId || latestDefault?.id || profiles[0]?.id || ''
      );
      setPageSize('b7');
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
  const { rows: breakdownRows, totalBalance: computedTotalBalance } =
    buildCrateReceiptBreakdownRows(
      transaction,
      customerCrateStatement,
      db.getCrateTypes(),
      matchedEntry,
      replacedTransactionId
    );
  const totalBalanceAfterTx =
    breakdownRows.length > 0
      ? computedTotalBalance
      : matchedEntry?.balance !== undefined
      ? matchedEntry.balance
      : customerCrateStatement?.closingCrates !== undefined
      ? customerCrateStatement.closingCrates
      : Number(transaction.balanceQuantity) || 0;

  const statementHeading = 'CRATE RECEIPT';

  const returnedQty = Number(transaction.inQuantity) || 0;
  const issuedQty = Number(transaction.outQuantity) || 0;

  const referenceNumber = (
    transaction.referenceNo ||
    matchedEntry?.referenceNo ||
    ''
  ).trim();
  const remarksText = (transaction.notes || '').trim();

  const safeRefSuffix = referenceNumber
    ? `_${referenceNumber.replace(/[^a-zA-Z0-9_-]+/g, '_')}`
    : '';
  const safeFilename = `Crate_Receipt_${customerName.replace(/\s+/g, '_')}_${transaction.date}${safeRefSuffix}`;

  const summaryShareLines = [
    `Customer: ${customerName}`,
    ...breakdownRows.map(
      (r) =>
        `${r.crateName}: Returned ${r.returnedQuantity} ${
          r.returnedQuantity === 1 ? 'Crate' : 'Crates'
        }, Balance ${r.balance} ${r.balance === 1 ? 'Crate' : 'Crates'}`
    ),
    `Total Balance: ${totalBalanceAfterTx} ${
      totalBalanceAfterTx === 1 ? 'Crate' : 'Crates'
    }`,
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
              onClick={() => {
                saveLastSelectedPaperSize(pageSize);
                setIsFormatModalOpen(true);
              }}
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
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto pt-3 px-3 pb-4 sm:pt-4 sm:px-6 sm:pb-6 bg-slate-100 dark:bg-slate-950">
          <div
            id="crate-adjustment-print-area"
            data-paper-size={pageSize}
            data-compat-105="true"
            data-theme-isolated="true"
            data-crate-tx-id={transaction.id}
            className={`crate-statement-modern-print crate-adjustment-modern-print mx-auto bg-white text-slate-900 border border-slate-300 print:border-none print:shadow-none print:m-0 box-border shadow-sm print-bill-canvas overflow-visible ${
              pageSize === 'a4'
                ? 'max-w-[730px] w-full text-[12px] pt-1.5 px-5 pb-5 sm:pt-2 sm:px-6 sm:pb-6'
                : pageSize === 'a5'
                ? 'max-w-[550px] w-full text-[10.5px] pt-1.5 px-3.5 pb-4 sm:pt-1.5 sm:px-4 sm:pb-4'
                : pageSize === 'b6'
                ? 'max-w-[430px] w-full text-[10px] pt-2.5 px-2.5 pb-2 sm:px-3'
                : pageSize === 'b7'
                ? 'w-[105mm] max-w-full text-[9px] pt-3 px-2.5 pb-2'
                : 'max-w-[490px] w-full text-[11px] pt-2.5 px-3.5 pb-3.5 sm:pt-3 sm:px-4 sm:pb-4'
            }`}
            style={{
              fontFamily:
                "'Plus Jakarta Sans', 'Noto Sans Devanagari', Arial, sans-serif",
            }}
          >
            {/* Centered HKC Company Header (No Logo, Compact Sizing) */}
            <div className={`crate-adj-business-header text-center border-b border-black overflow-visible ${pageSize === 'b7' ? 'pt-0.5 pb-1 mb-1.5' : pageSize === 'a5' || pageSize === 'a4' ? 'pt-0 pb-1 mb-1' : 'pt-0.5 pb-1 mb-1.5'}`}>
              <PrintBusinessHeader
                profile={currentProfile}
                variant="ledger-centered"
                paperSize={pageSize}
                compactCrateAdjustment={true}
                className={`border-b-0 pb-0 mb-0 ${pageSize === 'a5' || pageSize === 'a4' ? 'pt-0' : 'pt-0.5'} overflow-visible`}
              />
            </div>

            {/* Statement Title Band */}
            <div
              className={`crate-stmt-title-band border-y border-black bg-slate-100 flex items-center justify-center gap-2 ${
                pageSize === 'b7'
                  ? 'py-0.5 px-1.5 mb-1.5'
                  : pageSize === 'b6'
                  ? 'py-1 px-2 mb-2'
                  : pageSize === 'a5'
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
                {statementHeading}
              </span>
            </div>

            {/* Customer Details */}
            <div
              className={`crate-stmt-info-grid grid grid-cols-12 border border-slate-400 rounded-md overflow-hidden bg-white ${
                pageSize === 'b7' ? 'mb-1.5' : pageSize === 'b6' || pageSize === 'a5' ? 'mb-2' : 'mb-3'
              }`}
            >
              <div
                className={`crate-stmt-customer-col col-span-12 bg-white ${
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
            </div>

            {/* Individual Transaction Details Table */}
            <table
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
                <col style={{ width: '44%' }} />
                <col style={{ width: '28%' }} />
                <col style={{ width: '28%' }} />
              </colgroup>
              <thead>
                <tr className="bg-slate-100 border-b border-black">
                  <th
                    className={`text-center font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-2'
                    }`}
                  >
                    CRATE TYPE
                  </th>
                  <th
                    className={`text-center font-extrabold uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-2'
                    }`}
                  >
                    RETURNED CRATES
                  </th>
                  <th
                    className={`text-center font-extrabold uppercase text-black align-middle ${
                      pageSize === 'b7' ? 'px-1 py-1' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-2'
                    }`}
                  >
                    BALANCE
                  </th>
                </tr>
              </thead>
              <tbody>
                {breakdownRows.map((row) => {
                  const rowReturned = row.returnedQuantity;
                  const rowIssued = row.issuedQuantity;
                  const rowPrimaryQty =
                    rowReturned > 0 && rowIssued === 0
                      ? rowReturned
                      : rowIssued > 0 && rowReturned === 0
                      ? rowIssued
                      : Math.max(rowReturned, rowIssued);
                  const rowUnitLabel = rowPrimaryQty === 1 ? 'Crate' : 'Crates';

                  return (
                    <tr
                      key={row.crateTypeId}
                      className="bg-white border-b border-slate-300"
                    >
                      <td
                        className={`text-left font-bold text-black border-r border-slate-400 align-middle ${
                          pageSize === 'b7' ? 'px-1.5 py-1.5' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-2.5'
                        }`}
                      >
                        {row.crateName}
                      </td>
                      <td
                        className={`text-right font-black text-black border-r border-slate-400 align-middle tabular-nums ${
                          pageSize === 'b7'
                            ? 'px-1.5 py-1.5 text-[8.5px]'
                            : pageSize === 'a5'
                            ? 'px-2 py-1.5 text-[11px]'
                            : 'px-2.5 py-2.5 text-[13px]'
                        }`}
                      >
                        {rowReturned > 0 && rowIssued > 0 ? (
                          <div className="flex flex-col items-end justify-center gap-0.5">
                            <span className="crate-stmt-qty-badge inline-flex items-center justify-end gap-1">
                              <ArrowDownLeft className="crate-stmt-dir-icon h-3 w-3 shrink-0 text-emerald-700 print:text-black" />
                              <span>
                                {rowReturned}{' '}
                                {rowReturned === 1 ? 'Crate' : 'Crates'} (Returned)
                              </span>
                            </span>
                            <span className="crate-stmt-qty-badge inline-flex items-center justify-end gap-1">
                              <ArrowUpRight className="crate-stmt-dir-icon h-3 w-3 shrink-0 text-amber-700 print:text-black" />
                              <span>
                                {rowIssued}{' '}
                                {rowIssued === 1 ? 'Crate' : 'Crates'} (Adjusted)
                              </span>
                            </span>
                          </div>
                        ) : rowReturned > 0 ? (
                          <span className="crate-stmt-qty-badge inline-flex items-center justify-end gap-1">
                            <ArrowDownLeft className="crate-stmt-dir-icon h-3 w-3 shrink-0 text-emerald-700 print:text-black" />
                            <span>
                              {rowReturned} {rowUnitLabel}
                            </span>
                          </span>
                        ) : rowIssued > 0 ? (
                          <span className="crate-stmt-qty-badge inline-flex items-center justify-end gap-1">
                            <ArrowUpRight className="crate-stmt-dir-icon h-3 w-3 shrink-0 text-amber-700 print:text-black" />
                            <span>
                              {rowIssued} {rowUnitLabel}
                            </span>
                          </span>
                        ) : (
                          <span>0 Crates</span>
                        )}
                      </td>
                      <td
                        className={`text-right font-black text-black align-middle tabular-nums ${
                          pageSize === 'b7'
                            ? 'px-1.5 py-1.5 text-[8.5px]'
                            : pageSize === 'a5'
                            ? 'px-2 py-1.5 text-[11px]'
                            : 'px-2.5 py-2.5 text-[13px]'
                        }`}
                      >
                        {row.balance}{' '}
                        {row.balance === 1 ? 'Crate' : 'Crates'}
                      </td>
                    </tr>
                  );
                })}

                {remarksText && (
                  <tr className="bg-white border-b border-slate-300">
                    <td
                      className={`font-bold uppercase text-slate-700 print:text-black border-r border-slate-400 align-middle ${
                        pageSize === 'b7' ? 'px-1.5 py-1' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-1.5'
                      }`}
                    >
                      Remarks / Reason
                    </td>
                    <td
                      colSpan={2}
                      className={`font-semibold text-black align-middle break-words ${
                        pageSize === 'b7' ? 'px-1.5 py-1' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-1.5'
                      }`}
                    >
                      {remarksText}
                    </td>
                  </tr>
                )}

                <tr className="crate-adj-total-balance-row bg-slate-50 border-t border-black">
                  <td
                    colSpan={2}
                    className={`text-left font-black uppercase text-black border-r border-slate-400 align-middle ${
                      pageSize === 'b7' ? 'px-1.5 py-1.5' : pageSize === 'a5' ? 'px-2 py-1.5' : 'px-2.5 py-2'
                    }`}
                  >
                    TOTAL BALANCE
                  </td>
                  <td
                    className={`text-right font-black text-black align-middle tabular-nums ${
                      pageSize === 'b7'
                        ? 'px-1.5 py-1.5 text-[8.5px]'
                        : pageSize === 'a5'
                        ? 'px-2 py-1.5 text-[11.5px]'
                        : 'px-2.5 py-2 text-[13px]'
                    }`}
                  >
                    {totalBalanceAfterTx}{' '}
                    {totalBalanceAfterTx === 1 ? 'Crate' : 'Crates'}
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Signature Footer (Customer Signature on Left, Company Authorised Signature on Right) */}
            <div
              className={`crate-stmt-signatory-row ${
                pageSize === 'b7'
                  ? 'mt-2.5 text-[8px]'
                  : pageSize === 'b6'
                  ? 'mt-3.5 text-[10px]'
                  : pageSize === 'a5'
                  ? 'mt-4 text-[10.5px]'
                  : 'mt-5 text-xs'
              } flex items-end justify-between gap-3`}
              style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
            >
              <div className="text-center shrink-0">
                <div
                  aria-hidden="true"
                  className={
                    pageSize === 'b7'
                      ? 'h-5'
                      : pageSize === 'b6' || pageSize === 'a5'
                      ? 'h-6'
                      : 'h-7'
                  }
                />
                <div
                  className={`crate-adj-signature-line ${
                    pageSize === 'b7'
                      ? 'w-24 mb-0.5'
                      : pageSize === 'b6' || pageSize === 'a5'
                      ? 'w-28 mb-1'
                      : 'w-32 mb-1'
                  } border-b border-black`}
                  style={{ borderBottom: '1px solid #000000' }}
                />
                <span
                  className={`block font-semibold text-black ${
                    pageSize === 'b7'
                      ? 'text-[8.5px] print:text-[9px]'
                      : pageSize === 'b6' || pageSize === 'a5'
                      ? 'text-[10px]'
                      : 'text-[10.5px]'
                  }`}
                >
                  Customer Signature
                </span>
              </div>
              <div className="text-right shrink-0">
                <div
                  className={`font-bold uppercase text-black ${
                    pageSize === 'b7' ? 'text-[8.5px] print:text-[9px]' : pageSize === 'a5' ? 'text-[10px]' : 'text-[11px]'
                  }`}
                >
                  {formatCompanySignature(currentProfile)}
                </div>
                <div
                  className={`${
                    pageSize === 'b7'
                      ? 'text-[7.5px] mt-3.5'
                      : pageSize === 'b6' || pageSize === 'a5'
                      ? 'text-[9px] mt-3.5'
                      : 'text-[9.5px] mt-5'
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
