import React, { useState } from 'react';
import { Customer, CustomerType } from '../../types';
import { db } from '../../services/db';
import { getAllCustomerOutstandings, getSaleProceedsLedger } from '../../services/accounting';
import { formatCurrency } from '../../utils/formatters';
import { AddCustomerModal } from '../modals/AddCustomerModal';
import { CustomerAvatar } from '../common/CustomerAvatar';
import { ImageUploader } from '../common/ImageUploader';
import { CreditSaleModal } from '../accounts/CreditSaleModal';
import { ReceiptModal } from '../accounts/ReceiptModal';
import { ExcelActionBar } from '../common/ExcelActionBar';
import { exportCustomers } from '../../utils/excelEngine';
import {
  CUSTOMER_TYPE_OPTIONS,
  getCustomerTypeMeta,
  getEffectiveCustomerTypes,
  customerHasType,
  normalizeCustomerTypes,
} from '../../utils/customerTypeUtils';
import {
  DUPLICATE_ACCOUNT_NO_1_ERROR,
  normalizeAccountNo1,
} from '../../utils/customerAccountUtils';
import {
  UserPlus,
  Search,
  BookOpen,
  Box,
  ShoppingBag,
  CreditCard,
  Edit2,
  Trash2,
  Phone,
  MapPin,
  X,
  Check,
  TrendingUp,
  StickyNote,
} from 'lucide-react';
import { AdminPasswordModal } from '../common/AdminPasswordModal';

interface CustomerDirectoryViewProps {
  onNavigateToLedger: (customerId: string) => void;
  onNavigateToCrate: (customerId: string) => void;
  onNavigateToCreditSales: (customerId: string) => void;
  onNavigateToReceipts: (customerId: string) => void;
  onNavigateToSaleProceedsLedger?: (customerId: string) => void;
}

export const CustomerDirectoryView: React.FC<CustomerDirectoryViewProps> = ({
  onNavigateToLedger,
  onNavigateToCrate,
  onNavigateToCreditSales,
  onNavigateToReceipts,
  onNavigateToSaleProceedsLedger,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | CustomerType>('all');
  const [, setVersion] = useState(0);

  React.useEffect(() => {
    return db.subscribe(() => setVersion((v) => v + 1));
  }, []);

  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  // Edit Customer Modal State
  const [editName, setEditName] = useState('');
  const [editCustomerTypes, setEditCustomerTypes] = useState<CustomerType[]>([]);
  const [editTypeError, setEditTypeError] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editAltMobile, setEditAltMobile] = useState(''); // Alternate Number 1
  const [editAlternate2Mobile, setEditAlternate2Mobile] = useState(''); // Alternate Number 2
  const [editCity, setEditCity] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editAadhaarNo, setEditAadhaarNo] = useState('');
  const [editAccountNo1, setEditAccountNo1] = useState('');
  const [editAccountNo1Error, setEditAccountNo1Error] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editPhoto, setEditPhoto] = useState<string | undefined>(undefined);

  // Add / Edit Note Modal State
  const [noteCustomer, setNoteCustomer] = useState<Customer | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  // Quick action modals
  const [activeCustomerIdForSale, setActiveCustomerIdForSale] = useState<string | null>(null);
  const [activeCustomerIdForReceipt, setActiveCustomerIdForReceipt] = useState<string | null>(null);

  const outstandings = getAllCustomerOutstandings().filter(
    (item) => item.customer.active !== false
  );

  const typeCounts = React.useMemo(() => {
    const counts: Record<'all' | CustomerType, number> = {
      all: outstandings.length,
      cash_sale: 0,
      credit_sale: 0,
      sale_proceeds: 0,
    };
    for (const item of outstandings) {
      const types = getEffectiveCustomerTypes(item.customer);
      if (types.includes('cash_sale')) counts.cash_sale += 1;
      if (types.includes('credit_sale')) counts.credit_sale += 1;
      if (types.includes('sale_proceeds')) counts.sale_proceeds += 1;
    }
    return counts;
  }, [outstandings]);

  const q = searchTerm.trim().toLowerCase();
  const cleanQ = q.replace(/\s+/g, '');

  const filtered = React.useMemo(() => {
    const byType =
      typeFilter === 'all'
        ? outstandings
        : outstandings.filter((item) => customerHasType(item.customer, typeFilter));

    if (!q) return byType;

    const scored = byType
      .map((item) => {
        const c = item.customer;
        const nameLower = c.name.toLowerCase();
        const cityLower = c.city ? c.city.toLowerCase() : '';
        const mobile = c.mobile || '';
        const altMobile = c.altMobile || c.alternate1Mobile || c.alternateNumber1 || '';
        const alt2Mobile = c.alternate2Mobile || c.alternateNumber2 || '';
        const aadhaar = c.aadhaarNo ? c.aadhaarNo.replace(/\s+/g, '') : '';
        const accountNo1 = normalizeAccountNo1(c.accountNo1)?.toLowerCase() || '';
        const gstin = c.gstin ? c.gstin.toLowerCase() : '';

        if (nameLower === q) return { item, score: 0 };
        if (nameLower.startsWith(q)) return { item, score: 1 };
        const words = nameLower.split(/\s+/);
        if (words.some((w) => w.startsWith(q))) return { item, score: 2 };
        if (nameLower.includes(q)) return { item, score: 3 };
        if (mobile.startsWith(q) || altMobile.startsWith(q) || alt2Mobile.startsWith(q)) return { item, score: 4 };
        if (cityLower.startsWith(q)) return { item, score: 5 };
        if (mobile.includes(q) || altMobile.includes(q) || alt2Mobile.includes(q)) return { item, score: 6 };
        if (cityLower.includes(q)) return { item, score: 7 };
        if (aadhaar.includes(cleanQ)) return { item, score: 8 };
        if (accountNo1.includes(q)) return { item, score: 9 };
        if (gstin.includes(q)) return { item, score: 10 };

        return null;
      })
      .filter((entry): entry is { item: typeof outstandings[0]; score: number } => entry !== null);

    scored.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      return a.item.customer.name.localeCompare(b.item.customer.name);
    });

    return scored.map((s) => s.item);
  }, [outstandings, typeFilter, q, cleanQ]);

  const handleEditClick = (c: Customer) => {
    setEditingCustomer(c);
    setEditName(c.name);
    setEditCustomerTypes(getEffectiveCustomerTypes(c));
    setEditTypeError('');
    setEditMobile(c.mobile || '');
    setEditAltMobile(c.altMobile || c.alternate1Mobile || c.alternateNumber1 || '');
    setEditAlternate2Mobile(c.alternate2Mobile || c.alternateNumber2 || '');
    setEditCity(c.city || '');
    setEditAddress(c.address || '');
    setEditAadhaarNo(c.aadhaarNo || '');
    setEditAccountNo1(c.accountNo1 || '');
    setEditAccountNo1Error('');
    setEditNotes(c.notes || '');
    setEditPhoto(c.photo);
  };

  const handleOpenNote = (c: Customer) => {
    const latest = db.getCustomerById(c.id) || c;
    setNoteCustomer(latest);
    setNoteDraft(latest.notes || '');
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteCustomer) return;
    const latest = db.getCustomerById(noteCustomer.id) || noteCustomer;
    const trimmed = noteDraft.trim();
    db.saveCustomer({
      ...latest,
      notes: trimmed || undefined,
    });
    setNoteCustomer(null);
    setNoteDraft('');
    setVersion((v) => v + 1);
  };

  const toggleEditCustomerType = (type: CustomerType) => {
    setEditTypeError('');
    setEditCustomerTypes((prev) => {
      const exists = prev.includes(type);
      const next = exists ? prev.filter((t) => t !== type) : [...prev, type];
      return normalizeCustomerTypes(next);
    });
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer || !editName.trim()) return;

    const normalizedTypes = normalizeCustomerTypes(editCustomerTypes);
    if (normalizedTypes.length === 0) {
      setEditTypeError('Please keep at least one Customer Type selected.');
      return;
    }

    const normalizedAccountNo1 = normalizeAccountNo1(editAccountNo1);
    if (normalizedAccountNo1 && !db.isAccountNo1Unique(normalizedAccountNo1, editingCustomer.id)) {
      setEditAccountNo1Error(DUPLICATE_ACCOUNT_NO_1_ERROR);
      return;
    }

    const trimmedAlt1 = editAltMobile.trim();
    const trimmedAlt2 = editAlternate2Mobile.trim();

    const updated: Customer = {
      ...editingCustomer,
      name: editName.trim(),
      customerTypes: normalizedTypes,
      mobile: editMobile.trim(),
      altMobile: trimmedAlt1 || undefined,
      alternate1Mobile: trimmedAlt1 || undefined,
      alternateNumber1: trimmedAlt1 || undefined,
      alternate2Mobile: trimmedAlt2 || undefined,
      alternateNumber2: trimmedAlt2 || undefined,
      city: editCity.trim() || undefined,
      address: editAddress.trim() || undefined,
      aadhaarNo: editAadhaarNo.trim() || undefined,
      accountNo1: normalizedAccountNo1,
      notes: editNotes.trim() || undefined,
      photo: editPhoto,
    };

    try {
      db.saveCustomer(updated);
    } catch (err: any) {
      setEditAccountNo1Error(err?.message || DUPLICATE_ACCOUNT_NO_1_ERROR);
      return;
    }
    setEditingCustomer(null);
    setEditAccountNo1Error('');
    setVersion((v) => v + 1);
  };

  const confirmDelete = () => {
    if (deleteId) {
      const cust = db.getCustomerById(deleteId);
      if (cust) {
        const relatedCreditSales = db.getCreditSales().filter((s) => s.customerId === deleteId);
        const relatedCashSales = db.getCashSales().filter((s) => s.customerId === deleteId);
        const relatedReceipts = db.getReceipts().filter((r) => r.customerId === deleteId);
        db.moveToTrash(
          'customer',
          cust.id,
          cust.name,
          `Mobile: ${cust.mobile || 'N/A'}${cust.city?.trim() ? ` · City: ${cust.city.trim()}` : ''} · Opening Bal: ₹${cust.openingBalance}`,
          cust,
          {
            creditSales: relatedCreditSales,
            cashSales: relatedCashSales,
            receipts: relatedReceipts,
          }
        );
      } else {
        db.deleteCustomer(deleteId);
      }
      setDeleteId(null);
      setVersion((v) => v + 1);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Customer Directory
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ExcelActionBar
            module="customers"
            moduleTitle="Customer Master"
            onExportFiltered={() => exportCustomers(filtered.map((f) => f.customer), '_Filtered')}
            onExportAll={() => exportCustomers(db.getActiveCustomers())}
            filteredCount={filtered.length}
            totalCount={outstandings.length}
            onImportComplete={() => setVersion((v) => v + 1)}
          />
          <button
            type="button"
            onClick={() => {
              setEditingCustomer(null);
              setIsAddCustomerOpen(true);
            }}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer"
          >
            <UserPlus className="h-4 w-4" /> + Add New Customer
          </button>
        </div>
      </div>

      {/* Customer Type Filter Tabs & Search */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTypeFilter('all')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
              typeFilter === 'all'
                ? 'border-slate-900 bg-slate-900 text-white dark:border-emerald-500 dark:bg-emerald-600'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <span>All Customers</span>
            <span className={`rounded px-1.5 py-0.2 text-[10px] font-mono-numbers ${typeFilter === 'all' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
              {typeCounts.all}
            </span>
          </button>

          {CUSTOMER_TYPE_OPTIONS.map((opt) => {
            const active = typeFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setTypeFilter(opt.value)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'border-emerald-600 bg-emerald-600 text-white shadow-2xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span>{opt.label}</span>
                <span className={`rounded px-1.5 py-0.2 text-[10px] font-mono-numbers ${active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
                  {typeCounts[opt.value]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <Search className="h-4 w-4 text-slate-400 mr-2 shrink-0" />
          <input
            type="text"
            placeholder="Search by customer name, mobile, city, Aadhaar..."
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
      </div>

      {/* Customers Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500 dark:border-slate-700 dark:bg-slate-900">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
            No customers match the selected filter.
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Switch customer type tabs or add a new customer with the required type.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((item) => {
            const { customer, closingBalance, crateBalance, crateKg } = item;
            const types = getEffectiveCustomerTypes(customer);
            const hasCash = types.includes('cash_sale');
            const hasCredit = types.includes('credit_sale');
            const hasSaleProceeds = types.includes('sale_proceeds');
            const spLedger = hasSaleProceeds ? getSaleProceedsLedger({ customerId: customer.id }) : null;

            return (
              <div
                key={customer.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-2xs transition-all hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div className="flex items-start gap-3 min-w-0">
                      <CustomerAvatar
                        photo={customer.photo}
                        name={customer.name}
                        size="md"
                      />
                      <div className="min-w-0">
                        <h3 className="font-bold text-sm text-slate-900 truncate dark:text-white">
                          {customer.name}
                        </h3>
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          {types.map((t) => {
                            const meta = getCustomerTypeMeta(t);
                            return (
                              <span
                                key={t}
                                className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}
                              >
                                {meta.shortLabel}
                              </span>
                            );
                          })}
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 mt-1">
                          {customer.mobile && (
                            <span className="flex items-center gap-1">
                              <Phone className="h-3 w-3" /> {customer.mobile}
                            </span>
                          )}
                          {customer.city && (
                            <span className="flex items-center gap-1">
                              <MapPin className="h-3 w-3" /> {customer.city}
                            </span>
                          )}
                          {customer.aadhaarNo && (
                            <span className="flex items-center gap-1 text-[11px] text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 px-1.5 py-0.5 rounded font-mono">
                              Aadhaar: {customer.aadhaarNo}
                            </span>
                          )}
                          {normalizeAccountNo1(customer.accountNo1) ? (
                            <span className="flex items-center gap-1 text-[11px] text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 px-1.5 py-0.5 rounded font-mono">
                              Account No.: {normalizeAccountNo1(customer.accountNo1)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditClick(customer)}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                        title="Edit Customer & Type"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteId(customer.id)}
                        className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                        title="Delete Customer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {customer.address && (
                    <p className="text-[11px] text-slate-500 line-clamp-1 mb-2">
                      {customer.address}
                    </p>
                  )}

                  {customer.notes?.trim() && (
                    <div className="mb-3 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50/75 px-2.5 py-1.5 text-[11px] text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-100">
                      <StickyNote className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span className="line-clamp-2 break-words">
                        <span className="font-bold text-amber-800 dark:text-amber-300">Note:</span>{' '}
                        {customer.notes.trim()}
                      </span>
                    </div>
                  )}

                  {/* Balances strip */}
                  <div className={`grid ${hasCredit && hasSaleProceeds ? 'grid-cols-3' : 'grid-cols-2'} gap-2 my-3 rounded-lg border border-slate-100 bg-slate-50 erp-dark-panel p-2.5`}>
                    {hasCredit && (
                      <div>
                        <span className="block text-[10px] uppercase font-bold text-slate-400">
                          Outstanding (₹)
                        </span>
                        <span
                          className={`font-mono-numbers text-xs sm:text-sm font-bold ${
                            closingBalance > 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : closingBalance < 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {formatCurrency(closingBalance)}
                        </span>
                      </div>
                    )}

                    {spLedger && (
                      <div>
                        <span className="block text-[10px] uppercase font-bold text-slate-400">
                          Sale Proceeds (₹)
                        </span>
                        <span
                          className={`font-mono-numbers text-xs sm:text-sm font-bold ${
                            spLedger.closingBalance > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : spLedger.closingBalance < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {formatCurrency(spLedger.closingBalance)}
                        </span>
                      </div>
                    )}

                    {!hasCredit && !hasSaleProceeds && hasCash && (
                      <div>
                        <span className="block text-[10px] uppercase font-bold text-slate-400">
                          Account Mode
                        </span>
                        <span className="text-xs font-bold text-amber-700 dark:text-amber-300">
                          Cash Settlement
                        </span>
                      </div>
                    )}

                    <div>
                      <span className="block text-[10px] uppercase font-bold text-slate-400">
                        Crate Balance
                      </span>
                      <span className="font-mono-numbers text-xs sm:text-sm font-bold text-sky-700 dark:text-sky-300">
                        {crateBalance} Crates ({crateKg} KG)
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action Buttons tailored to assigned Customer Types */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    {hasCredit && (
                      <button
                        type="button"
                        onClick={() => onNavigateToLedger(customer.id)}
                        className="flex items-center justify-center gap-1 rounded bg-slate-100 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
                      >
                        <BookOpen className="h-3 w-3" /> View Ledger
                      </button>
                    )}
                    {hasSaleProceeds && onNavigateToSaleProceedsLedger && (
                      <button
                        type="button"
                        onClick={() => onNavigateToSaleProceedsLedger(customer.id)}
                        className="flex items-center justify-center gap-1 rounded bg-emerald-50 py-1.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 cursor-pointer"
                      >
                        <TrendingUp className="h-3 w-3" /> SP Profile
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onNavigateToCrate(customer.id)}
                      className={`flex items-center justify-center gap-1 rounded bg-sky-50 py-1.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 dark:bg-sky-950/40 dark:text-sky-300 cursor-pointer ${
                        !hasCredit && !(hasSaleProceeds && onNavigateToSaleProceedsLedger) ? 'col-span-2' : ''
                      }`}
                    >
                      <Box className="h-3 w-3" /> Crate Statement
                    </button>
                  </div>

                  {hasCredit && (
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setActiveCustomerIdForSale(customer.id)}
                        className="flex items-center justify-center gap-1 rounded bg-emerald-50 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 cursor-pointer"
                      >
                        <ShoppingBag className="h-3 w-3" /> + Credit Sale
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveCustomerIdForReceipt(customer.id)}
                        className="flex items-center justify-center gap-1 rounded bg-emerald-50 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 cursor-pointer"
                      >
                        <CreditCard className="h-3 w-3" /> + Receipt
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => handleOpenNote(customer)}
                    className={`flex w-full items-center justify-center gap-1 rounded border py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                      customer.notes?.trim()
                        ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/60'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                    title={customer.notes?.trim() ? 'Edit customer note' : 'Add customer note'}
                  >
                    <StickyNote className="h-3 w-3" /> {customer.notes?.trim() ? 'Edit Note' : 'Note'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Password-Protected Delete Confirmation */}
      <AdminPasswordModal
        isOpen={!!deleteId}
        title="Delete Customer Record?"
        itemTitle={db.getCustomerById(deleteId || '')?.name}
        description="The customer will be moved to the Trash / Recycle Bin with all balances preserved. You can restore this customer anytime."
        confirmText="Verify & Move to Trash"
        onConfirm={confirmDelete}
        onClose={() => setDeleteId(null)}
      />

      {/* Modals */}
      <AddCustomerModal
        isOpen={isAddCustomerOpen}
        onClose={() => setIsAddCustomerOpen(false)}
        defaultCustomerTypes={typeFilter !== 'all' ? [typeFilter] : undefined}
        onCustomerCreated={() => {
          setIsAddCustomerOpen(false);
          setVersion((v) => v + 1);
        }}
      />

      {/* Edit Customer Modal */}
      {editingCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs overflow-hidden overscroll-none">
          <div className="w-full max-w-lg flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90vh] max-h-[90dvh] overflow-hidden">
            <div className="shrink-0 flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Edit Customer & Type
              </h3>
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 p-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Customer / Firm Name *
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              {/* Edit Customer Type Multi-Select */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Customer Type <span className="text-rose-500">*</span>
                  </label>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    Existing bills & ledgers stay preserved
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {CUSTOMER_TYPE_OPTIONS.map((opt) => {
                    const isSelected = editCustomerTypes.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggleEditCustomerType(opt.value)}
                        aria-pressed={isSelected}
                        className={`flex items-start gap-2 rounded-lg border p-2.5 text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-50/90 text-emerald-950 ring-1 ring-emerald-500/40 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-100'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            isSelected
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900'
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                        <span className="text-xs font-bold leading-tight">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                {editTypeError && (
                  <p className="mt-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                    {editTypeError}
                  </p>
                )}
              </div>

              {/* Photo Uploader */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
                <ImageUploader
                  label="Customer Photo"
                  helperText="Upload or update customer photo. Preview before saving."
                  currentValue={editPhoto}
                  onChange={setEditPhoto}
                  previewShape="rounded"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Mobile Number
                  </label>
                  <input
                    type="tel"
                    value={editMobile}
                    onChange={(e) => setEditMobile(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Alternate Number 1
                  </label>
                  <input
                    type="tel"
                    placeholder="Optional"
                    value={editAltMobile}
                    onChange={(e) => setEditAltMobile(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Alternate Number 2
                </label>
                <input
                  type="tel"
                  placeholder="Optional"
                  value={editAlternate2Mobile}
                  onChange={(e) => setEditAlternate2Mobile(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  City / Mandi Yard
                </label>
                <input
                  type="text"
                  value={editCity}
                  onChange={(e) => setEditCity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Aadhaar Number
                </label>
                <input
                  type="text"
                  placeholder="12-digit Aadhaar Number (e.g. 2345 6789 0123)"
                  maxLength={14}
                  value={editAadhaarNo}
                  onChange={(e) => setEditAadhaarNo(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Account No.
                </label>
                <input
                  type="text"
                  placeholder="Optional unique account number"
                  value={editAccountNo1}
                  onChange={(e) => {
                    setEditAccountNo1(e.target.value);
                    if (editAccountNo1Error) setEditAccountNo1Error('');
                  }}
                  aria-invalid={Boolean(editAccountNo1Error)}
                  className={`w-full rounded-lg border px-3 py-2 text-sm text-slate-900 outline-none dark:bg-slate-800 dark:text-white ${
                    editAccountNo1Error
                      ? 'border-rose-500 focus:border-rose-500'
                      : 'border-slate-300 focus:border-emerald-500 dark:border-slate-700'
                  }`}
                />
                {editAccountNo1Error && (
                  <p role="alert" className="mt-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
                    {editAccountNo1Error}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Address / Gala No.
                </label>
                <input
                  type="text"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Note
                </label>
                <textarea
                  rows={2}
                  placeholder="Optional customer-specific note (shown next to address in Customer Ledger Statement)"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white resize-y"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingCustomer(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Customer Note Modal */}
      {noteCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs overflow-hidden overscroll-none">
          <div className="w-full max-w-md flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90vh] max-h-[90dvh] overflow-hidden">
            <div className="shrink-0 flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <StickyNote className="h-4.5 w-4.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                  {noteCustomer.notes?.trim() ? 'Edit Customer Note' : 'Add Customer Note'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNoteCustomer(null);
                  setNoteDraft('');
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 cursor-pointer"
                title="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveNote} className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 p-5">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/60">
                <div className="text-sm font-bold text-slate-900 dark:text-white break-words">
                  {noteCustomer.name}
                </div>
                {normalizeAccountNo1(noteCustomer.accountNo1) ? (
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    Account No.: {normalizeAccountNo1(noteCustomer.accountNo1)}
                  </div>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Customer Note
                </label>
                <textarea
                  rows={4}
                  autoFocus
                  placeholder="Enter a note for this customer..."
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white resize-y"
                />
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Saved permanently for this customer. You can show or hide this note next to the address in the Customer Ledger Statement.
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <div>
                  {noteDraft.trim() && (
                    <button
                      type="button"
                      onClick={() => setNoteDraft('')}
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setNoteCustomer(null);
                      setNoteDraft('');
                    }}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer"
                  >
                    Save Note
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {activeCustomerIdForSale && (
        <CreditSaleModal
          isOpen={true}
          onClose={() => setActiveCustomerIdForSale(null)}
          preselectedCustomerId={activeCustomerIdForSale}
          onSaved={() => setActiveCustomerIdForSale(null)}
        />
      )}

      {activeCustomerIdForReceipt && (
        <ReceiptModal
          isOpen={true}
          onClose={() => setActiveCustomerIdForReceipt(null)}
          preselectedCustomerId={activeCustomerIdForReceipt}
          onSaved={() => setActiveCustomerIdForReceipt(null)}
        />
      )}
    </div>
  );
};
