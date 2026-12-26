import React, { useState, useEffect, useRef } from 'react';
import { Bill, Customer, ExpenseItem, Fruit, SaleProceeds, SaleProceedsItem } from '../../types';
import { db } from '../../services/db';
import { formatCurrency, formatSequence, getTodayIso } from '../../utils/formatters';
import { getFruitEffectivePrice, getFruitSavedCrateType } from '../../utils/fruitUtils';
import { getSaleProceedsLedger } from '../../services/accounting';
import { DatePickerInput } from '../common/DatePickerInput';
import { AddFruitModal } from '../modals/AddFruitModal';
import { AddCustomerModal } from '../modals/AddCustomerModal';
import { CustomerAvatar } from '../common/CustomerAvatar';
import { FruitAutocomplete } from '../common/FruitAutocomplete';
import { CustomerAutocomplete } from '../common/CustomerAutocomplete';
import { VendorAutocomplete } from '../common/VendorAutocomplete';
import { QuantityInput } from '../common/QuantityInput';
import { calculateWholesaleItemAmount } from '../../utils/billingCalculations';
import { isCrateUnit } from '../../utils/crateUtils';
import { SaleProceedPrintModal } from '../print/SaleProceedPrintModal';
import { X, Plus, Trash2, Calculator, Printer, FileText, CheckCircle2, AlertCircle, UserPlus, Phone, MapPin, CreditCard } from 'lucide-react';

interface SaleProceedsModalProps {
  isOpen: boolean;
  onClose: () => void;
  editItem?: SaleProceeds | null;
  preselectedCustomerId?: string;
  onSaved: (item: SaleProceeds) => void;
  onSaveAndPrint?: (item: SaleProceeds) => void;
}

export interface FormSaleProceedItem {
  id: string;
  fruitId: string;
  fruitName: string;
  quantity: number | '';
  unit: string;
  weight: number | '';
  crateTypeId?: string;
  crateName?: string;
  rate: number | '';
  amount: number | '';
}

type FormExpenseItem = Omit<ExpenseItem, 'amount'> & { amount: number | '' };

const createDefaultSaleProceedsExpenses = (): FormExpenseItem[] => [
  { id: 'exp-default-hamali', name: 'Hamali', amount: '' },
  { id: 'exp-default-freight', name: 'Freight', amount: '' },
  { id: 'exp-default-transport', name: 'Transport', amount: '' },
  { id: 'exp-default-expenses', name: 'Expenses', amount: '' },
  { id: 'exp-default-other', name: 'Other', amount: '' },
];

const mergeSaleProceedsExpensesForEdit = (saved?: ExpenseItem[]): FormExpenseItem[] => {
  const defaults = createDefaultSaleProceedsExpenses();
  const existingList = Array.isArray(saved) ? saved : [];
  const consumed = new Set<number>();

  const merged: FormExpenseItem[] = defaults.map((def): FormExpenseItem => {
    const key = def.name.trim().toLowerCase();
    const matchIdx = existingList.findIndex(
      (e, i) => !consumed.has(i) && (e.name || '').trim().toLowerCase() === key
    );
    if (matchIdx === -1) return def;
    consumed.add(matchIdx);
    const e = existingList[matchIdx];
    return {
      id: e.id || def.id,
      name: e.name || def.name,
      amount:
        e.amount !== undefined && e.amount !== null && (e.amount as any) !== ''
          ? e.amount
          : '',
    };
  });

  existingList.forEach((e, idx) => {
    if (consumed.has(idx)) return;
    merged.push({
      id: e.id || `exp-${Date.now()}-${idx}`,
      name: e.name || 'Other',
      amount:
        e.amount !== undefined && e.amount !== null && (e.amount as any) !== ''
          ? e.amount
          : '',
    });
  });

  return merged;
};

export const SaleProceedsModal: React.FC<SaleProceedsModalProps> = ({
  isOpen,
  onClose,
  editItem,
  preselectedCustomerId,
  onSaved,
  onSaveAndPrint,
}) => {
  const fruits = db.getFruits();
  const vendors = db.getVendors();
  const customers = db.getActiveCustomers();
  const crateTypes = db.getCrateTypes();

  const [date, setDate] = useState(getTodayIso());
  const [challanDate, setChallanDate] = useState(getTodayIso());
  const [billNumber, setBillNumber] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [notes, setNotes] = useState('');
  const [savedProceedsForPrint, setSavedProceedsForPrint] = useState<SaleProceeds | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);

  const selectedVendor = vendors.find((v) => v.id === vendorId);
  const selectedCustomer =
    customers.find((c) => c.id === customerId) ||
    (customerId ? db.getCustomerById(customerId) : undefined);

  // Multi-item rows support
  const [items, setItems] = useState<FormSaleProceedItem[]>([]);

  // Expenses: Hamali, Freight, Transport, Other blank by default
  const [expenses, setExpenses] = useState<FormExpenseItem[]>(createDefaultSaleProceedsExpenses);

  const [isAddFruitOpen, setIsAddFruitOpen] = useState(false);
  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(false);
  const [generateCustomerBill, setGenerateCustomerBill] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [activeFruitRowIndex, setActiveFruitRowIndex] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const lastInitializedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      lastInitializedIdRef.current = null;
      return;
    }

    const currentEditId = editItem ? editItem.id : '__new__';
    if (lastInitializedIdRef.current === currentEditId) {
      return; // Protect user's in-progress manual edits from being overwritten
    }
    lastInitializedIdRef.current = currentEditId;

    if (editItem) {
      setDate(editItem.date);
      setChallanDate(editItem.challanDate || editItem.date);
      setBillNumber(editItem.billNumber || '');
      setVendorId(editItem.vendorId || '');
      setCustomerId(editItem.customerId || '');
      setNotes(editItem.notes || '');
      setGenerateCustomerBill(Boolean(editItem.billId));
      setErrorMessage(null);
      setSuccessMessage(null);

      // Load items from editItem (preserve existing item rows or map fallback)
      if (editItem.items && editItem.items.length > 0) {
        const loadedItems: FormSaleProceedItem[] = editItem.items.map((it, idx) => {
          const trimmedCrateName = String(it.crateName || '').trim().toLowerCase();
          const ctMatch = it.crateTypeId
            ? crateTypes.find((c) => c.id === it.crateTypeId)
            : trimmedCrateName
            ? crateTypes.find((c) => c.name.toLowerCase().includes(trimmedCrateName))
            : undefined;
          const q = it.quantity !== undefined && it.quantity !== null && (it.quantity as any) !== '' ? it.quantity : '';
          const u = it.unit || '';
          const itemWeight = it.weight !== undefined && it.weight !== null
            ? it.weight
            : (it.kg !== undefined && it.kg !== null
              ? it.kg
              : (editItem.items?.length === 1 && editItem.weight !== undefined && editItem.weight !== null
                ? editItem.weight
                : (editItem.items?.length === 1 && editItem.kg !== undefined && editItem.kg !== null
                  ? editItem.kg
                  : 0)));
          const w = typeof itemWeight === 'number' ? itemWeight : (Number(itemWeight) || 0);
          const r = it.rate !== undefined ? it.rate : 0;
          const a =
            it.amount !== undefined && it.amount !== null
              ? it.amount
              : calculateWholesaleItemAmount(
                  Number(q) || 0,
                  u,
                  Number(w) || 0,
                  Number(r) || 0
                );
          return {
            id: it.id || `spi-${Date.now()}-${idx}`,
            fruitId: it.fruitId || '',
            fruitName: it.fruitName || '',
            quantity: q,
            unit: u,
            weight: w,
            crateTypeId: it.crateTypeId || (it.crateName && ctMatch ? ctMatch.id : ''),
            crateName:
              it.crateName !== undefined ? it.crateName : (ctMatch ? ctMatch.name.replace(/\s*crate$/i, '').trim() : ''),
            rate: r,
            amount: a,
          };
        });
        setItems(loadedItems);
      } else {
        const trimmedCrateName = String(editItem.crateName || '').trim().toLowerCase();
        const ctMatch = editItem.crateTypeId
          ? crateTypes.find((c) => c.id === editItem.crateTypeId)
          : trimmedCrateName
          ? crateTypes.find((c) => c.name.toLowerCase().includes(trimmedCrateName))
          : undefined;
        const q = editItem.quantity !== undefined && editItem.quantity !== null && (editItem.quantity as any) !== '' ? editItem.quantity : '';
        const u = editItem.unit || '';
        const itemWeight = editItem.weight !== undefined && editItem.weight !== null
          ? editItem.weight
          : (editItem.kg !== undefined && editItem.kg !== null ? editItem.kg : 0);
        const w = typeof itemWeight === 'number' ? itemWeight : (Number(itemWeight) || 0);
        const r = editItem.rate !== undefined ? editItem.rate : 0;
        const a =
          editItem.amount !== undefined && editItem.amount !== null
            ? editItem.amount
            : calculateWholesaleItemAmount(
                Number(q) || 0,
                u,
                Number(w) || 0,
                Number(r) || 0
              );
        setItems([
          {
            id: `spi-${Date.now()}-1`,
            fruitId: (editItem as any).fruitId || '',
            fruitName: (editItem as any).fruitName || '',
            quantity: q,
            unit: u,
            weight: w,
            crateTypeId: editItem.crateTypeId || (editItem.crateName && ctMatch ? ctMatch.id : ''),
            crateName:
              editItem.crateName !== undefined ? editItem.crateName : (ctMatch ? ctMatch.name.replace(/\s*crate$/i, '').trim() : ''),
            rate: r,
            amount: a,
          },
        ]);
      }

      // Load saved expenses merged with standard editable fields (Hamali, Freight, Transport, Expenses, Other)
      setExpenses(mergeSaleProceedsExpensesForEdit(editItem.expenses));
    } else {
      // Default new entry
      setDate(getTodayIso());
      setChallanDate(getTodayIso());
      setBillNumber('');
      setVendorId('');
      setCustomerId(preselectedCustomerId || '');
      setNotes('');
      setGenerateCustomerBill(false);
      setErrorMessage(null);
      setSuccessMessage(null);

      setItems([
        {
          id: `spi-${Date.now()}-1`,
          fruitId: '',
          fruitName: '',
          quantity: '',
          unit: '',
          weight: 0,
          crateTypeId: '',
          crateName: '',
          rate: '' as any,
          amount: 0,
        },
      ]);

      setExpenses(createDefaultSaleProceedsExpenses());
    }
  }, [editItem, isOpen, preselectedCustomerId]);

  if (!isOpen) return null;

  const resolveCrateTypeIdFromName = (rawName?: string, explicitId?: string): string => {
    const trimmed = (rawName || '').trim();
    if (trimmed) {
      const lower = trimmed.toLowerCase();
      const compact = lower.replace(/\s+/g, '');
      const exactMatch = crateTypes.find((c) => {
        const cLower = c.name.toLowerCase();
        const cStripped = cLower.replace(/\s*crate$/i, '').trim();
        return (
          cLower === lower ||
          cStripped === lower ||
          cLower.replace(/\s+/g, '') === compact ||
          cStripped.replace(/\s+/g, '') === compact
        );
      });
      if (exactMatch) return exactMatch.id;

      const weightMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*(?:kg)?$/i);
      if (weightMatch) {
        const w = Number(weightMatch[1]);
        const byWeight = crateTypes.find((c) => Number(c.defaultWeightKg) === w);
        if (byWeight) return byWeight.id;
      }

      const partialMatch = crateTypes.find((c) => c.name.toLowerCase().includes(lower));
      if (partialMatch) return partialMatch.id;
    }
    if (explicitId) {
      const byId = crateTypes.find((c) => c.id === explicitId);
      if (byId) return byId.id;
    }
    return '';
  };

  const handleFruitSelect = (index: number, target: Fruit | string) => {
    const fruit = typeof target === 'string' ? fruits.find((f) => f.id === target) : target;
    const updated = [...items];
    const current = { ...updated[index] };

    if (fruit) {
      current.fruitId = fruit.id;
      current.fruitName = fruit.name;
      // 1. Auto-fill Unit from Fruit / Item Master (exact saved value or blank)
      current.unit = fruit.unit !== undefined && fruit.unit !== null ? fruit.unit : (fruit.defaultUnit || '');
      // 2. Rate must be blank by default: user must manually enter it
      current.rate = '' as any;
      // 3. Crate Type: automatically fetched from Fruit / Item Master (exact value or blank)
      const fruitCrate = getFruitSavedCrateType(fruit);
      current.crateName = fruitCrate;
      current.crateTypeId = fruitCrate ? resolveCrateTypeIdFromName(fruitCrate, fruit.crateTypeId) : '';
      // 4. Weight defaults to 0
      if (current.weight === '') {
        current.weight = 0;
      }
      // Live amount calculation: 0 until valid rate is entered
      current.amount = 0;
    } else {
      current.fruitId = '';
      current.fruitName = typeof target === 'string' ? target : '';
      current.crateName = '';
      current.crateTypeId = '';
      current.rate = '' as any;
      current.amount = 0;
    }

    updated[index] = current;
    setItems(updated);
  };

  const handleItemChange = (index: number, field: keyof FormSaleProceedItem, val: any) => {
    const updated = [...items];
    const current = { ...updated[index] };

    if (field === 'fruitId') {
      current.fruitId = val;
      const fr = fruits.find((f) => f.id === val);
      if (fr) {
        current.fruitName = fr.name;
        current.unit = fr.unit !== undefined && fr.unit !== null ? fr.unit : (fr.defaultUnit || '');
        // Rate must remain completely blank by default: user must manually enter it
        current.rate = '' as any;
        const fruitCrate = getFruitSavedCrateType(fr);
        current.crateName = fruitCrate;
        current.crateTypeId = fruitCrate ? resolveCrateTypeIdFromName(fruitCrate, fr.crateTypeId) : '';
      } else {
        current.crateName = '';
        current.crateTypeId = '';
        current.rate = '' as any;
      }
    } else if (field === 'fruitName') {
      current.fruitName = val;
      const fr = fruits.find((f) => f.name.toLowerCase() === String(val).toLowerCase());
      if (fr) {
        current.fruitId = fr.id;
        const fruitCrate = getFruitSavedCrateType(fr);
        current.crateName = fruitCrate;
        current.crateTypeId = fruitCrate ? resolveCrateTypeIdFromName(fruitCrate, fr.crateTypeId) : '';
        current.rate = '' as any;
      } else {
        current.fruitId = '';
        current.crateName = '';
        current.crateTypeId = '';
        current.rate = '' as any;
      }
    } else if (field === 'quantity') {
      const q = val === '' ? '' : Number(val);
      current.quantity = (q === '' || isNaN(q as number)) ? (val === '' ? '' : 0) as any : q;
    } else if (field === 'unit') {
      current.unit = String(val);
    } else if (field === 'weight') {
      const w = val === '' ? '' : Number(val);
      current.weight = (w === '' || isNaN(w as number)) ? (val === '' ? '' : 0) as any : w;
    } else if (field === 'crateName') {
      current.crateName = val;
      current.crateTypeId = resolveCrateTypeIdFromName(String(val));
    } else if (field === 'crateTypeId') {
      current.crateTypeId = val;
      const ct = crateTypes.find((c) => c.id === val);
      current.crateName = ct ? ct.name.replace(/\s*crate$/i, '').trim() : '';
    } else if (field === 'rate') {
      const r = val === '' ? '' : Number(val);
      current.rate = (r === '' || isNaN(r as number)) ? ('' as any) : r;
    } else if (field === 'amount') {
      current.amount = val === '' ? '' : Number(val);
    }

    if (field !== 'amount') {
      const numQ = current.quantity === '' ? 0 : (Number(current.quantity) || 0);
      const numW = current.weight === '' ? 0 : (Number(current.weight) || 0);
      const numR = current.rate === '' || current.rate === undefined ? 0 : (Number(current.rate) || 0);
      current.amount = calculateWholesaleItemAmount(numQ, current.unit, numW, numR);
    }

    updated[index] = current;
    setItems(updated);
  };

  const handleAddRow = () => {
    setItems((prev) => [
      ...prev,
      {
        id: `spi-${Date.now()}-${prev.length + 1}`,
        fruitId: '',
        fruitName: '',
        quantity: '',
        unit: '',
        weight: 0,
        crateTypeId: '',
        crateName: '',
        rate: '' as any,
        amount: 0,
      },
    ]);
  };

  const handleRemoveRow = (index: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const calculateAutoAllAmounts = () => {
    setItems((prev) =>
      prev.map((it) => {
        const q = it.quantity === '' ? 0 : Number(it.quantity);
        const w = it.weight === '' ? 0 : Number(it.weight);
        const r = it.rate === '' ? 0 : Number(it.rate);
        return {
          ...it,
          amount: calculateWholesaleItemAmount(q, it.unit, w, r),
        };
      })
    );
  };

  const handleExpenseChange = (index: number, field: 'name' | 'amount', val: any) => {
    const updated = [...expenses];
    if (field === 'amount') {
      const nextAmt = val === '' || val === null || val === undefined ? '' : Number(val);
      updated[index] = {
        ...updated[index],
        amount: nextAmt === '' || isNaN(nextAmt) ? '' : nextAmt,
      };
    } else {
      updated[index] = { ...updated[index], name: val };
    }
    setExpenses(updated);
  };

  const handleAddExpense = () => {
    setExpenses((prev) => {
      const nextRow: FormExpenseItem = {
        id: `exp-${Date.now()}-${prev.length + 1}`,
        name: '',
        amount: '',
      };
      const otherIdx = prev.findIndex((e) => e.name.trim().toLowerCase() === 'other');
      if (otherIdx >= 0) {
        const updated = [...prev];
        updated.splice(otherIdx, 0, nextRow);
        return updated;
      }
      const transportIdx = prev.findIndex((e) => e.name.trim().toLowerCase() === 'transport');
      if (transportIdx >= 0) {
        const updated = [...prev];
        updated.splice(transportIdx + 1, 0, nextRow);
        return updated;
      }
      return [...prev, nextRow];
    });
  };

  const handleRemoveExpense = (index: number) => {
    setExpenses(expenses.filter((_, i) => i !== index));
  };

  const handleFruitCreated = (newFruit: Fruit) => {
    handleFruitSelect(activeFruitRowIndex, newFruit);
  };

  // Calculations
  const preparedExpenses: ExpenseItem[] = expenses
    .filter((e) => {
      if (e.amount === '' || e.amount === null || e.amount === undefined) return false;
      const num = Number(e.amount);
      return !isNaN(num) && num > 0;
    })
    .map((e, idx) => ({
      id: e.id || `exp-${Date.now()}-${idx}`,
      name: (e.name || '').trim() || 'Other',
      amount: Number(e.amount),
    }));
  const totalProductAmount = items.reduce((sum, it) => sum + (Number(it.amount) || 0), 0);
  const totalQuantity = items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
  const totalWeight = items.reduce((sum, it) => sum + (Number(it.weight) || 0), 0);
  const totalExpense = preparedExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const netAmount = totalProductAmount - totalExpense;
  const difference = netAmount - totalProductAmount; // = -totalExpense

  const currentProceedsRecord: SaleProceeds = {
    id: editItem ? editItem.id : `sp-${Date.now()}`,
    proceedsNo: editItem ? editItem.proceedsNo : billNumber || 'SP-001',
    sequenceNumber: editItem ? editItem.sequenceNumber : 1,
    date,
    challanDate,
    billNumber: billNumber || '001',
    billId: editItem?.billId,
    items: items.map((it, idx) => ({
      id: it.id || `spi-${idx}`,
      fruitId: it.fruitId,
      fruitName: it.fruitName,
      quantity: it.quantity === '' || it.quantity === undefined || it.quantity === null ? (undefined as any) : Number(it.quantity),
      unit: it.unit || '',
      kg: Number(it.weight) || 0,
      weight: Number(it.weight) || 0,
      rate: Number(it.rate) || 0,
      amount: Number(it.amount) || 0,
      crateTypeId: it.crateTypeId,
      crateName: it.crateName,
    })),
    quantity: items.some((it) => it.quantity !== '' && it.quantity !== undefined && it.quantity !== null) ? totalQuantity : (undefined as any),
    unit: items[0]?.unit || '',
    kg: totalWeight,
    weight: totalWeight,
    rate: items.length === 1 ? (Number(items[0]?.rate) || 0) : 0,
    amount: totalProductAmount,
    expenses: preparedExpenses,
    totalExpense,
    netAmount,
    difference,
    vendorId: vendorId || undefined,
    vendorName: selectedVendor?.name,
    customerId: customerId || undefined,
    customerName: selectedCustomer?.name,
    customerMobile: selectedCustomer?.mobile,
    customerAddress: selectedCustomer?.address || selectedCustomer?.city,
    notes: notes.trim() || undefined,
    createdAt: editItem ? editItem.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const handleSubmit = (e: React.FormEvent, andPrint: boolean = false) => {
    e.preventDefault();
    if (isSubmitting) return;

    setErrorMessage(null);
    setSuccessMessage(null);

    // Validation 1: At least one item with fruit name
    const validItems = items.filter((it) => it.fruitName && it.fruitName.trim());
    if (validItems.length === 0) {
      setErrorMessage('Please enter at least one fruit item with a valid name.');
      return;
    }

    // Validation 2: If generating customer bill, customer must be selected
    if (generateCustomerBill && !customerId) {
      setErrorMessage('Please select a Customer in order to generate a linked Customer Bill.');
      return;
    }

    setIsSubmitting(true);

    try {
      const seq = editItem ? editItem.sequenceNumber : db.getNextSaleProceedsNumber();
      const proceedsNo = editItem
        ? editItem.proceedsNo
        : `Sale Proceeds No. ${formatSequence(seq, 3)}`;

      const selectedVendor = vendors.find((v) => v.id === vendorId);
      const selectedCustomer =
        customers.find((c) => c.id === customerId) ||
        (customerId ? db.getCustomerById(customerId) : undefined);

      const saleItems: SaleProceedsItem[] = validItems.map((it, idx) => {
        const itemWeight = it.weight === '' ? 0 : Number(it.weight) || 0;
        const hasQty = it.quantity !== '' && it.quantity !== undefined && it.quantity !== null;
        const itemQtyForCalc = hasQty ? (Number(it.quantity) || 0) : 0;
        const itemRate = it.rate === '' ? 0 : Number(it.rate) || 0;
        const calculatedAmount = calculateWholesaleItemAmount(itemQtyForCalc, it.unit, itemWeight, itemRate);
        const itemAmount = it.amount !== '' && it.amount !== undefined ? Number(it.amount) : calculatedAmount;

        return {
          id: it.id || `spi-${Date.now()}-${idx}`,
          fruitId: it.fruitId,
          fruitName: it.fruitName || 'Fruit',
          quantity: hasQty ? itemQtyForCalc : (undefined as any),
          unit: it.unit || '',
          kg: itemWeight,
          weight: itemWeight,
          crateTypeId: it.crateName ? (resolveCrateTypeIdFromName(it.crateName, it.crateTypeId) || undefined) : undefined,
          crateName: it.crateName || undefined,
          rate: itemRate,
          amount: itemAmount,
        };
      });

      const primaryItem = saleItems[0] || {
        id: `spi-${Date.now()}`,
        fruitId: '',
        fruitName: 'Fruit',
        quantity: undefined as any,
        unit: '',
        kg: 0,
        weight: 0,
        rate: 0,
        amount: 0,
      };

      const calculatedTotalProductAmount = saleItems.reduce((sum, it) => sum + (Number(it.amount) || 0), 0);
      const calculatedTotalQty = saleItems.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
      const calculatedTotalWeight = saleItems.reduce((sum, it) => sum + (Number(it.weight) || 0), 0);
      const calculatedTotalExpense = preparedExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      const calculatedNetAmount = calculatedTotalProductAmount - calculatedTotalExpense;
      const calculatedDifference = calculatedNetAmount - calculatedTotalProductAmount;

      const saleRecordId = editItem ? editItem.id : `sp-${Date.now()}`;
      let finalBillNumber = billNumber.trim() || (editItem ? editItem.billNumber : undefined);
      let finalBillId = editItem ? editItem.billId : undefined;

      // If user requested Customer Bill generation or bill already exists, create / update the linked Bill
      if (generateCustomerBill && selectedCustomer) {
        const defaultProfile = db.getDefaultProfile() || db.getCompanyProfiles()[0];
        const nextBillSeq = finalBillId
          ? (db.getBills().find((b) => b.id === finalBillId)?.sequenceNumber || db.getNextBillNumber())
          : db.getNextBillNumber();
        const generatedBillNo = finalBillNumber || `BILL-${formatSequence(nextBillSeq, 3)}`;
        finalBillNumber = generatedBillNo;
        finalBillId = finalBillId || `bill-${Date.now()}`;

        const linkedCustomerBill: Bill = {
          id: finalBillId,
          billNo: generatedBillNo,
          sequenceNumber: nextBillSeq,
          companyProfileId: defaultProfile.id,
          companyProfileSnapshot: defaultProfile,
          customerId: selectedCustomer.id,
          customerName: selectedCustomer.name,
          customerMobile: selectedCustomer.mobile,
          customerAddress: selectedCustomer.address || selectedCustomer.city,
          customerGstin: selectedCustomer.gstin,
          customerAadhaarNo: selectedCustomer.aadhaarNo,
          date,
          challanNumber: finalBillNumber || proceedsNo,
          challanDate: challanDate || date,
          items: saleItems.map((it) => ({
            id: it.id,
            fruitId: it.fruitId,
            fruitName: it.fruitName,
            quantity: it.quantity,
            unit: it.unit,
            kg: it.weight,
            rate: it.rate,
            amount: it.amount,
            crateSize: it.crateName,
          })),
          expenses: preparedExpenses,
          subtotal: calculatedTotalProductAmount,
          expenseTotal: calculatedTotalExpense,
          totalAmount: calculatedTotalProductAmount + calculatedTotalExpense,
          notes: notes.trim() || undefined,
          status: 'Unpaid',
          sourceTransactionId: saleRecordId,
          sourceTransactionNo: proceedsNo,
          sourceType: 'saleProceeds',
          createdAt: editItem ? editItem.createdAt : new Date().toISOString(),
        };

        db.saveBill(linkedCustomerBill);
      }

      const firstCrateItem =
        saleItems.find((it) => isCrateUnit(it.unit) && (Number(it.quantity) || 0) > 0) ||
        saleItems.find((it) => isCrateUnit(it.unit));

      const saleRecord: SaleProceeds = {
        id: saleRecordId,
        proceedsNo,
        sequenceNumber: seq,
        date,
        challanDate,
        billNumber: finalBillNumber,
        billId: finalBillId,
        crateTypeId: firstCrateItem?.crateTypeId,
        crateName: firstCrateItem?.crateName,
        items: saleItems,
        quantity: saleItems.some((it) => it.quantity !== undefined && it.quantity !== null && (it.quantity as any) !== '') ? calculatedTotalQty : (undefined as any),
        unit: primaryItem.unit || '',
        kg: calculatedTotalWeight,
        weight: calculatedTotalWeight,
        rate: saleItems.length === 1 ? primaryItem.rate : 0,
        amount: calculatedTotalProductAmount,
        expenses: preparedExpenses,
        totalExpense: calculatedTotalExpense,
        netAmount: calculatedNetAmount,
        difference: calculatedDifference,
        vendorId: vendorId || undefined,
        vendorName: selectedVendor?.name,
        customerId: customerId || undefined,
        customerName: selectedCustomer?.name,
        customerMobile: selectedCustomer?.mobile,
        customerAddress: selectedCustomer?.address || selectedCustomer?.city,
        customerAadhaarNo: selectedCustomer?.aadhaarNo,
        notes: notes.trim() || undefined,
        createdAt: editItem ? editItem.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      db.saveSaleProceeds(saleRecord);
      onSaved(saleRecord);
      if (andPrint) {
        if (onSaveAndPrint) {
          onSaveAndPrint(saleRecord);
          setIsSubmitting(false);
          onClose();
        } else {
          setSavedProceedsForPrint(saleRecord);
          setIsSubmitting(false);
        }
      } else {
        setIsSubmitting(false);
        onClose();
      }
    } catch (err: any) {
      console.error('Error saving sale proceeds:', err);
      setErrorMessage(err?.message || 'An error occurred while saving. Your data has been retained.');
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 sm:p-4 backdrop-blur-xs overflow-hidden overscroll-none">
        <div className="w-full max-w-4xl flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900 max-h-[92vh] max-h-[92dvh] overflow-hidden min-w-0 mx-2 sm:mx-auto">
          {/* Header */}
          <div className="shrink-0 flex items-center justify-between border-b border-slate-100 px-4 sm:px-6 py-4 dark:border-slate-800">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {editItem ? `Edit ${editItem.proceedsNo}` : 'New Sale Proceeds Entry'}
              </h3>
              <p className="text-xs text-slate-500">
                Direct wholesale mandi consignment sale & proceeds calculation
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 sm:space-y-5 p-4 sm:p-6">
            {errorMessage && (
              <div className="flex items-center gap-2 rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs font-medium text-rose-700 dark:bg-rose-950/40 dark:border-rose-900 dark:text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                <span>{errorMessage}</span>
              </div>
            )}
            {successMessage && (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-900 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>{successMessage}</span>
              </div>
            )}

            {/* Row 1: Dates & Bill Reference */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <DatePickerInput
                label="Date"
                required
                value={date}
                onChange={setDate}
              />
              <DatePickerInput
                label="Challan Date"
                value={challanDate}
                onChange={setChallanDate}
              />
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Bill No. / Challan No.
                </label>
                <input
                  type="text"
                  placeholder="e.g. BILL-001 (auto if blank)"
                  value={billNumber}
                  onChange={(e) => setBillNumber(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>

            {/* Consignor and Customer Information Card */}
            <div className="rounded-lg border border-slate-200 bg-white erp-dark-panel p-3.5 sm:p-4 shadow-2xs dark:border-slate-700 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Consignor / Vendor */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Wholesale Consignor / Vendor
                    </label>
                    <span className="text-[11px] text-slate-400">Supplier of fruit</span>
                  </div>
                  <VendorAutocomplete
                    valueVendorId={vendorId}
                    onChange={(v) => setVendorId(v ? v.id : '')}
                    placeholder="Search vendor / consignor name..."
                  />
                </div>

                {/* Customer / Buyer */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Customer / Buyer
                    </label>
                    <button
                      type="button"
                      onClick={() => setIsAddCustomerOpen(true)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 cursor-pointer"
                    >
                      <UserPlus className="h-3.5 w-3.5" /> + New Customer
                    </button>
                  </div>
                  <CustomerAutocomplete
                    valueCustomerId={customerId}
                    onChange={(c) => {
                      setCustomerId(c ? c.id : '');
                      if (c && !generateCustomerBill) {
                        setGenerateCustomerBill(true);
                      }
                    }}
                    customerType="sale_proceeds"
                    placeholder="Select Sale Proceeds customer for billing & profile..."
                  />
                </div>
              </div>

              {/* Selected Customer Details Card */}
              {customerId && (
                (() => {
                  const cust =
                    customers.find((c) => c.id === customerId) ||
                    (customerId ? db.getCustomerById(customerId) : undefined);
                  const spLedger = cust ? getSaleProceedsLedger({ customerId: cust.id }) : null;
                  return (
                    <div className="erp-dark-card mt-2 rounded-lg border border-emerald-100 bg-emerald-50/60 p-3 dark:border-emerald-800/60">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-3">
                          <CustomerAvatar photo={cust?.photo} name={cust?.name || 'Customer'} size="md" />
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-sm text-slate-900 dark:text-white">
                                {cust?.name}
                              </span>
                              {cust?.aadhaarNo && (
                                <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                  <CreditCard className="h-3 w-3" />
                                  UID: •••• {cust.aadhaarNo.slice(-4)}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                              {cust?.mobile && (
                                <span className="flex items-center gap-1">
                                  <Phone className="h-3 w-3 text-slate-400" />
                                  {cust.mobile}
                                </span>
                              )}
                              {(cust?.address || cust?.city) && (
                                <span className="flex items-center gap-1">
                                  <MapPin className="h-3 w-3 text-slate-400" />
                                  {[cust.address, cust.city].filter(Boolean).join(', ')}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {spLedger && (
                          <div className="text-right sm:border-l sm:border-emerald-200 sm:pl-3 dark:border-emerald-800">
                            <span className="text-[10px] uppercase font-bold text-slate-500 block">
                              Sale Proceeds Balance
                            </span>
                            <span className={`text-sm font-bold font-mono-numbers ${spLedger.closingBalance > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300'}`}>
                              {formatCurrency(spLedger.closingBalance)}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Linked Bill Toggle */}
                      <div className="mt-3 pt-2.5 border-t border-emerald-200/60 dark:border-emerald-900/60 flex items-center justify-between">
                        <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-200 select-none">
                          <input
                            type="checkbox"
                            checked={generateCustomerBill}
                            onChange={(e) => setGenerateCustomerBill(e.target.checked)}
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                          />
                          <span className="flex items-center gap-1.5">
                            <FileText className="h-3.5 w-3.5 text-emerald-600" />
                            Generate Linked Customer Bill & Ledger Posting
                          </span>
                        </label>
                        <span className="text-[11px] text-slate-500 hidden sm:inline">
                          Creates/syncs official Customer Bill with items & totals
                        </span>
                      </div>
                    </div>
                  );
                })()
              )}
            </div>

            {/* Product Section: Table Format */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 erp-dark-panel p-3 sm:p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Sale Product / Consignment
                  </span>
                  <p className="text-[11px] text-slate-500">
                    Exact column layout: No., Item Name, Qty, Unit, Weight, Crate Type, Rate, Amount
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                    Total Qty: <strong className="font-mono text-emerald-900 dark:text-emerald-200">{totalQuantity}</strong>
                    <span className="mx-1 opacity-50">·</span>
                    Total Weight: <strong className="font-mono text-emerald-900 dark:text-emerald-200">{totalWeight} Kg</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFruitRowIndex(items.length - 1 >= 0 ? items.length - 1 : 0);
                      setIsAddFruitOpen(true);
                    }}
                    className="flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> + Add New Fruit
                  </button>
                  <button
                    type="button"
                    onClick={handleAddRow}
                    className="flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> + Add Row
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-100/60 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
                      <th className="py-2.5 px-2 text-center w-8">No.</th>
                      <th className="py-2.5 px-2 min-w-[170px]">Item Name *</th>
                      <th className="py-2.5 px-2 w-20 text-right">Qty</th>
                      <th className="py-2.5 px-2 w-20 text-center">Unit</th>
                      <th className="py-2.5 px-2 w-20 text-right">Weight</th>
                      <th className="py-2.5 px-2 w-24 text-center">Crate Type</th>
                      <th className="py-2.5 px-2 w-24 text-right">Rate (₹) *</th>
                      <th className="py-2.5 px-2 w-28 text-right">Amount (₹)</th>
                      <th className="py-2.5 px-1 text-center w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                    {items.map((it, idx) => (
                      <tr key={it.id || idx}>
                        {/* 1. No. */}
                        <td className="py-2 px-2 text-center font-mono text-slate-500 font-bold">
                          {idx + 1}
                        </td>

                        {/* 2. Item Name */}
                        <td className="py-2 px-2 min-w-[170px]">
                          <FruitAutocomplete
                            valueFruitId={it.fruitId}
                            valueFruitName={it.fruitName}
                            onChange={(f, name) => {
                              if (f) {
                                handleFruitSelect(idx, f);
                              } else {
                                setItems((prev) => {
                                  const updated = [...prev];
                                  const current = { ...updated[idx] };
                                  const nextName = name || '';
                                  current.fruitName = nextName;
                                  const fr = fruits.find(
                                    (item) => item.name.toLowerCase() === nextName.toLowerCase()
                                  );
                                  if (fr) {
                                    current.fruitId = fr.id;
                                    const fruitCrate = getFruitSavedCrateType(fr);
                                    current.crateName = fruitCrate;
                                    current.crateTypeId = fruitCrate
                                      ? resolveCrateTypeIdFromName(fruitCrate, fr.crateTypeId)
                                      : '';
                                  } else {
                                    current.fruitId = '';
                                    current.crateName = '';
                                    current.crateTypeId = '';
                                  }
                                  updated[idx] = current;
                                  return updated;
                                });
                              }
                            }}
                            placeholder="Search fruit / item name..."
                          />
                        </td>

                        {/* 3. Qty */}
                        <td className="py-2 px-2 text-right">
                          <QuantityInput
                            min={0}
                            step="any"
                            placeholder="Qty"
                            value={it.quantity === '' || it.quantity === null || it.quantity === undefined ? '' : it.quantity}
                            onChange={(val) => handleItemChange(idx, 'quantity', val)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-right font-mono font-bold outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800"
                          />
                        </td>

                        {/* 4. Unit */}
                        <td className="py-2 px-2 text-center">
                          <input
                            type="text"
                            placeholder="Unit"
                            value={it.unit || ''}
                            onChange={(e) => handleItemChange(idx, 'unit', e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white text-center"
                          />
                        </td>

                        {/* 5. Weight (default 0) */}
                        <td className="py-2 px-2 text-right">
                          <QuantityInput
                            min={0}
                            step="any"
                            placeholder="0"
                            value={it.weight === 0 ? '' : it.weight}
                            onChange={(val) => handleItemChange(idx, 'weight', val)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-right font-mono outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800"
                          />
                        </td>

                        {/* 6. Crate Type */}
                        <td className="py-2 px-2 text-center">
                          <input
                            type="text"
                            list={`sp-crate-types-${idx}`}
                            placeholder={it.fruitName ? "e.g. 20kg" : "-"}
                            disabled={!it.fruitName}
                            value={it.crateName || ''}
                            onChange={(e) => handleItemChange(idx, 'crateName', e.target.value)}
                            className={`w-full rounded-lg border px-2 py-1.5 text-xs font-bold text-center outline-none ${
                              !it.fruitName
                                ? 'border-slate-200 bg-slate-100/70 text-slate-400 dark:border-slate-800 dark:bg-slate-800/40 cursor-not-allowed'
                                : 'border-sky-300 bg-sky-50/60 text-sky-800 dark:bg-slate-800 dark:text-sky-300 focus:border-sky-500 dark:border-slate-700'
                            }`}
                            title={it.fruitName ? "Crate Name is only a label for identification & balance tracking" : "Select a fruit item first"}
                          />
                          <datalist id={`sp-crate-types-${idx}`}>
                            <option value="20kg" />
                            <option value="10kg" />
                            <option value="15kg" />
                            <option value="24kg" />
                          </datalist>
                        </td>

                        {/* 7. Rate */}
                        <td className="py-2 px-2 text-right">
                          <QuantityInput
                            min={0}
                            step="any"
                            placeholder="0.00"
                            value={it.rate === '' || it.rate === undefined ? '' : it.rate}
                            onChange={(val) => handleItemChange(idx, 'rate', val)}
                            className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-mono font-bold text-slate-900 text-right outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                        </td>

                        {/* 8. Amount (Manually editable) */}
                        <td className="py-2 px-2 text-right">
                          <QuantityInput
                            step="any"
                            placeholder="0.00"
                            value={it.amount}
                            onChange={(val) => handleItemChange(idx, 'amount', val)}
                            className="w-full rounded-lg border-2 border-emerald-500 bg-white px-2 py-1.5 text-right font-mono font-bold text-xs text-slate-900 outline-none dark:bg-slate-900 dark:text-white"
                          />
                        </td>

                        {/* 9. Delete row */}
                        <td className="py-2 px-1 text-center">
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(idx)}
                              className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                              title="Delete Row"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-100/70 font-bold dark:border-slate-800 dark:bg-slate-800/60">
                      <td colSpan={2} className="py-2.5 px-2 text-right text-xs uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Total Qty:
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        {totalQuantity}
                      </td>
                      <td className="py-2.5 px-2 text-right text-xs uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Total Weight:
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        {totalWeight} Kg
                      </td>
                      <td colSpan={2} className="py-2.5 px-2 text-right text-xs uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Items Subtotal:
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-xs font-bold text-slate-900 dark:text-white">
                        {formatCurrency(totalProductAmount)}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Items Bottom Controls: + Add Row & Auto Recalculate */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="flex items-center gap-1.5 rounded-lg border border-dashed border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer transition-colors"
                >
                  <Plus className="h-4 w-4" /> + Add Row
                </button>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                  <span>
                    Total Items: <strong>{items.length}</strong> · Total Qty: <strong>{totalQuantity}</strong> · Total Weight: <strong>{totalWeight} Kg</strong>
                  </span>
                  <span>
                    (Rule: Weight &gt; 0 ? Weight × Rate : Qty × Rate; Crate type is label only)
                  </span>
                  <button
                    type="button"
                    onClick={calculateAutoAllAmounts}
                    title="Recalculate All Amounts (Weight > 0 ? Weight × Rate : Qty × Rate)"
                    className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 cursor-pointer font-medium"
                  >
                    <Calculator className="h-3 w-3" /> Auto Recalculate
                  </button>
                </div>
              </div>
            </div>

            {/* Expenses Section */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 erp-dark-panel p-4">
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Consignment Expenses
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Freight, Hamali, Postage and custom deductions
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddExpense}
                  className="flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> + Add Row
                </button>
              </div>

              <div className="space-y-2">
                {expenses.map((exp, idx) => (
                  <div key={exp.id || idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={exp.name}
                      placeholder="Expense Name"
                      onChange={(e) => handleExpenseChange(idx, 'name', e.target.value)}
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <div className="relative w-36">
                      <span className="absolute left-3 top-2 text-xs text-slate-400">₹</span>
                      <QuantityInput
                        min={0}
                        step="any"
                        value={exp.amount === '' || exp.amount === null || exp.amount === undefined ? '' : exp.amount}
                        placeholder=""
                        onChange={(val) => handleExpenseChange(idx, 'amount', val)}
                        className="w-full rounded-lg border border-slate-300 pl-6 pr-3 py-1.5 text-right font-mono-numbers text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                    {expenses.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveExpense(idx)}
                        className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleAddExpense}
                className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-dashed border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer transition-colors"
              >
                <Plus className="h-4 w-4" /> + Add Row
              </button>
            </div>

            {/* Calculations Summary Box */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 erp-dark-panel p-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
                <div className="erp-dark-card p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <span className="block text-[11px] font-medium text-slate-500">Total Amount</span>
                  <span className="text-base font-bold font-mono-numbers text-slate-900 dark:text-white">
                    {formatCurrency(totalProductAmount)}
                  </span>
                </div>
                <div className="erp-dark-card p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <span className="block text-[11px] font-medium text-slate-500">Total Expense</span>
                  <span className="text-base font-bold font-mono-numbers text-rose-600 dark:text-rose-400">
                    {formatCurrency(totalExpense)}
                  </span>
                </div>
                <div className="p-2 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-700/60">
                  <span className="block text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                    Net Credit
                  </span>
                  <span className="text-base font-bold font-mono-numbers text-emerald-700 dark:text-emerald-300">
                    {formatCurrency(netAmount)}
                  </span>
                </div>
                <div className="erp-dark-card p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <span className="block text-[11px] font-medium text-slate-500">Difference</span>
                  <span className="text-base font-bold font-mono-numbers text-slate-600 dark:text-slate-400">
                    {formatCurrency(difference)}
                  </span>
                </div>
              </div>
            </div>

            {/* Notes / Consignment Remarks */}
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Notes / Consignment Remarks
              </label>
              <input
                type="text"
                placeholder="e.g. Hill harvest quality, vehicle no., consignment details"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIsPrintModalOpen(true)}
                disabled={items.length === 0}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-600 px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/30 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Printer className="h-3.5 w-3.5" /> Preview / Print Bill
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSubmitting || items.length === 0}
                  onClick={(e) => handleSubmit(e, true)}
                  className="flex items-center gap-1.5 rounded-lg border border-blue-600 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100 dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50 cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <Printer className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  {isSubmitting ? 'Processing...' : editItem ? 'Update & Print' : 'Save & Print'}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="rounded-lg bg-emerald-600 px-5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isSubmitting
                    ? 'Saving...'
                    : generateCustomerBill && customerId
                    ? editItem ? 'Update Sale Proceeds & Bill' : 'Save & Generate Customer Bill'
                    : editItem ? 'Update Sale Proceeds' : 'Save Sale Proceeds'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <AddFruitModal
        isOpen={isAddFruitOpen}
        onClose={() => setIsAddFruitOpen(false)}
        onFruitCreated={handleFruitCreated}
      />

      <AddCustomerModal
        isOpen={isAddCustomerOpen}
        onClose={() => setIsAddCustomerOpen(false)}
        defaultCustomerTypes={['sale_proceeds']}
        onCustomerCreated={(newCust) => {
          setCustomerId(newCust.id);
          setGenerateCustomerBill(true);
          setIsAddCustomerOpen(false);
        }}
      />

      {(isPrintModalOpen || savedProceedsForPrint) && (
        <SaleProceedPrintModal
          isOpen={true}
          onClose={() => {
            setIsPrintModalOpen(false);
            if (savedProceedsForPrint) {
              setSavedProceedsForPrint(null);
              onClose();
            }
          }}
          proceeds={savedProceedsForPrint || currentProceedsRecord}
          isDraftPreview={!savedProceedsForPrint}
        />
      )}
    </>
  );
};
