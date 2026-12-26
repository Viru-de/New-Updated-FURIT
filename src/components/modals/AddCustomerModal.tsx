import React, { useState, useEffect } from 'react';
import { Customer, CustomerType } from '../../types';
import { db } from '../../services/db';
import { X, Plus, UserPlus, Check } from 'lucide-react';
import { ImageUploader } from '../common/ImageUploader';
import { QuantityInput } from '../common/QuantityInput';
import {
  CUSTOMER_TYPE_OPTIONS,
  normalizeCustomerTypes,
  formatCustomerTypesLabel,
} from '../../utils/customerTypeUtils';
import {
  DUPLICATE_ACCOUNT_NO_1_ERROR,
  normalizeAccountNo1,
} from '../../utils/customerAccountUtils';

interface AddCustomerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCustomerCreated: (customer: Customer) => void;
  defaultCustomerTypes?: CustomerType[];
}

export const AddCustomerModal: React.FC<AddCustomerModalProps> = ({
  isOpen,
  onClose,
  onCustomerCreated,
  defaultCustomerTypes,
}) => {
  const crateTypes = db.getSelectableCrateTypes();

  const [name, setName] = useState('');
  const [customerTypes, setCustomerTypes] = useState<CustomerType[]>(
    defaultCustomerTypes ? normalizeCustomerTypes(defaultCustomerTypes) : []
  );
  const [typeError, setTypeError] = useState('');
  const [mobile, setMobile] = useState('');
  const [altMobile, setAltMobile] = useState(''); // Alternate Number 1
  const [alternate2Mobile, setAlternate2Mobile] = useState(''); // Alternate Number 2
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [aadhaarNo, setAadhaarNo] = useState('');
  const [accountNo1, setAccountNo1] = useState('');
  const [accountNo1Error, setAccountNo1Error] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [openingBalance, setOpeningBalance] = useState<number | ''>(0);
  const [openingBalanceType, setOpeningBalanceType] = useState<'debit' | 'credit'>('debit');
  const [openingCrateBalance, setOpeningCrateBalance] = useState<number | ''>(0);
  const [crateTypeId, setCrateTypeId] = useState(crateTypes[0]?.id || '');
  const [notes, setNotes] = useState('');
  const [photo, setPhoto] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (isOpen) {
      setCustomerTypes(
        defaultCustomerTypes && defaultCustomerTypes.length > 0
          ? normalizeCustomerTypes(defaultCustomerTypes)
          : []
      );
      setTypeError('');
      setAccountNo1Error('');
      setIsSubmitting(false);
    }
  }, [isOpen, defaultCustomerTypes]);

  if (!isOpen) return null;

  const toggleCustomerType = (type: CustomerType) => {
    setTypeError('');
    setCustomerTypes((prev) => {
      const exists = prev.includes(type);
      const next = exists ? prev.filter((t) => t !== type) : [...prev, type];
      return normalizeCustomerTypes(next);
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !name.trim()) return;

    const normalizedTypes = normalizeCustomerTypes(customerTypes);
    if (normalizedTypes.length === 0) {
      setTypeError('Please select at least one Customer Type (Cash Sale, Credit Sale, or Sale Proceeds).');
      return;
    }

    const normalizedAccountNo1 = normalizeAccountNo1(accountNo1);
    if (normalizedAccountNo1 && !db.isAccountNo1Unique(normalizedAccountNo1)) {
      setAccountNo1Error(DUPLICATE_ACCOUNT_NO_1_ERROR);
      return;
    }

    const trimmedAlt1 = altMobile.trim();
    const trimmedAlt2 = alternate2Mobile.trim();

    const newCustomer: Customer = {
      id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      customerTypes: normalizedTypes,
      mobile: mobile.trim(),
      altMobile: trimmedAlt1 || undefined,
      alternate1Mobile: trimmedAlt1 || undefined,
      alternateNumber1: trimmedAlt1 || undefined,
      alternate2Mobile: trimmedAlt2 || undefined,
      alternateNumber2: trimmedAlt2 || undefined,
      address: address.trim() || undefined,
      city: city.trim() || undefined,
      state: state.trim() || undefined,
      aadhaarNo: aadhaarNo.trim() || undefined,
      accountNo1: normalizedAccountNo1,
      openingBalance: Number(openingBalance) || 0,
      openingBalanceType,
      openingCrateBalance: Number(openingCrateBalance) || 0,
      crateTypeId,
      notes: notes.trim() || undefined,
      photo,
      active: true,
      createdAt: new Date().toISOString(),
    };

    setIsSubmitting(true);
    try {
      db.saveCustomer(newCustomer);
    } catch (err: any) {
      setIsSubmitting(false);
      setAccountNo1Error(err?.message || DUPLICATE_ACCOUNT_NO_1_ERROR);
      return;
    }
    setIsSubmitting(false);
    onCustomerCreated(newCustomer);
    onClose();

    // Reset
    setName('');
    setCustomerTypes(
      defaultCustomerTypes && defaultCustomerTypes.length > 0
        ? normalizeCustomerTypes(defaultCustomerTypes)
        : []
    );
    setTypeError('');
    setMobile('');
    setAltMobile('');
    setAlternate2Mobile('');
    setAddress('');
    setCity('');
    setState('');
    setAadhaarNo('');
    setAccountNo1('');
    setAccountNo1Error('');
    setOpeningBalance(0);
    setOpeningCrateBalance(0);
    setNotes('');
    setPhoto(undefined);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs overflow-hidden overscroll-none">
      <div className="w-full max-w-lg flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[90vh] max-h-[90dvh] overflow-hidden">
        <div className="shrink-0 flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-emerald-600" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Add New Wholesale Customer
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 p-5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Customer / Firm Name <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              placeholder="e.g. ABC Customer, Ganesh Fruit Traders"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          {/* Customer Type Multi-Select */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Customer Type <span className="text-rose-500">*</span>
              </label>
              <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                Select one or multiple modules
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {CUSTOMER_TYPE_OPTIONS.map((opt) => {
                const isSelected = customerTypes.includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => toggleCustomerType(opt.value)}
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
                    <div className="min-w-0">
                      <div className="text-xs font-bold leading-tight">{opt.label}</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                        {opt.visibilityHint}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            {customerTypes.length > 0 && (
              <p className="mt-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                Visible in: <strong>{formatCustomerTypesLabel(customerTypes)}</strong>
              </p>
            )}
            {typeError && (
              <p className="mt-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                {typeError}
              </p>
            )}
          </div>

          {/* Customer Photo Upload */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <ImageUploader
              label="Customer Photo (Optional)"
              helperText="Upload buyer/vendor photo. Preview and replace anytime."
              currentValue={photo}
              onChange={setPhoto}
              previewShape="rounded"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Primary Mobile
              </label>
              <input
                type="tel"
                placeholder="10-digit mobile"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Alternate Number 1
              </label>
              <input
                type="tel"
                placeholder="Optional"
                value={altMobile}
                onChange={(e) => setAltMobile(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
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
              value={alternate2Mobile}
              onChange={(e) => setAlternate2Mobile(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              City / Market Yard
            </label>
            <input
              type="text"
              placeholder="e.g. Mumbai, Pune"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Aadhaar Number
            </label>
            <input
              type="text"
              placeholder="12-digit Aadhaar (e.g. 2345 6789 0123)"
              maxLength={14}
              value={aadhaarNo}
              onChange={(e) => setAadhaarNo(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Account No.
            </label>
            <input
              type="text"
              placeholder="Optional unique account number"
              value={accountNo1}
              onChange={(e) => {
                setAccountNo1(e.target.value);
                if (accountNo1Error) setAccountNo1Error('');
              }}
              aria-invalid={Boolean(accountNo1Error)}
              className={`w-full rounded-lg border px-3 py-2 text-sm text-slate-900 outline-none focus:ring-1 dark:bg-slate-800 dark:text-white ${
                accountNo1Error
                  ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500'
                  : 'border-slate-300 focus:border-emerald-500 focus:ring-emerald-500 dark:border-slate-700'
              }`}
            />
            {accountNo1Error && (
              <p role="alert" className="mt-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
                {accountNo1Error}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Address / Gala No.
            </label>
            <input
              type="text"
              placeholder="Shop / Gala / Stall address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Note (Optional)
            </label>
            <textarea
              rows={2}
              placeholder="Optional customer-specific note (shown next to address in Customer Ledger Statement)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white resize-y"
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 erp-dark-panel p-3">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Opening Balances (Money & Crate)
            </h4>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Opening Balance (₹)
                </label>
                <QuantityInput
                  step="any"
                  value={openingBalance}
                  onChange={(val) => setOpeningBalance(val)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Balance Type
                </label>
                <select
                  value={openingBalanceType}
                  onChange={(e) => setOpeningBalanceType(e.target.value as 'debit' | 'credit')}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="debit">Dr (Due from customer)</option>
                  <option value="credit">Cr (Advance payment)</option>
                </select>
              </div>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Opening Crate Balance (Qty)
                </label>
                <QuantityInput
                  step="any"
                  value={openingCrateBalance}
                  onChange={(val) => setOpeningCrateBalance(val)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Default Crate Type
                </label>
                <select
                  value={crateTypeId}
                  onChange={(e) => setCrateTypeId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {crateTypes.map((ct) => (
                    <option key={ct.id} value={ct.id}>
                      {ct.name} ({ct.defaultWeightKg} KG)
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" /> Save Customer
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
