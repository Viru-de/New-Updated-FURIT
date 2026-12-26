import React, { useState, useRef } from 'react';
import { db, isRemovedCrateType } from '../../services/db';
import { CrateType, GeneralSettings, Unit } from '../../types';
import { CompanyBillProfilesView } from '../billing/CompanyBillProfilesView';
import { ImageUploader } from '../common/ImageUploader';
import { ExcelActionBar } from '../common/ExcelActionBar';
import { exportAllErpDataZip, exportUnitsAndCrates } from '../../utils/excelEngine';
import { QuantityInput } from '../common/QuantityInput';
import {
  Settings,
  Building2,
  Box,
  Scale,
  Database,
  Download,
  Upload,
  RefreshCw,
  Plus,
  Trash2,
  CheckCircle,
  AlertTriangle,
  Sparkles,
  Eye,
  KeyRound,
} from 'lucide-react';
import { HfcLogoExportModal } from '../modals/HfcLogoExportModal';
import { UserPasswordManagementPanel } from './UserPasswordManagementPanel';

interface SettingsViewProps {
  initialTab?: 'general' | 'profiles' | 'units' | 'crates' | 'backup' | 'users';
}

export const SettingsView: React.FC<SettingsViewProps> = ({ initialTab = 'general' }) => {
  const isAdmin = db.getActiveUser()?.role === 'admin';
  const safeInitialTab = initialTab === 'users' && !isAdmin ? 'general' : initialTab;
  const [activeTab, setActiveTab] = useState<'general' | 'profiles' | 'units' | 'crates' | 'backup' | 'users'>(safeInitialTab);

  React.useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab === 'users' && !isAdmin ? 'general' : initialTab);
    }
  }, [initialTab, isAdmin]);
  const [settings, setSettings] = useState<GeneralSettings>(db.getSettings());
  const [units, setUnits] = useState<Unit[]>(db.getUnits());
  const [crateTypes, setCrateTypes] = useState<CrateType[]>(db.getSettingsCrateTypes());
  const [crateTypeError, setCrateTypeError] = useState<string | null>(null);
  const [isLogoModalOpen, setIsLogoModalOpen] = useState(false);

  // Unit modal
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitSymbol, setNewUnitSymbol] = useState('');

  // Crate modal
  const [newCrateName, setNewCrateName] = useState('');
  const [newCrateWeight, setNewCrateWeight] = useState<number | ''>(20);
  const [newCrateDesc, setNewCrateDesc] = useState('');

  const isDesktopMode = db.isDesktopMode();
  // Import file
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importStatusType, setImportStatusType] = useState<'success' | 'error'>('success');
  const [isBackupBusy, setIsBackupBusy] = useState(false);
  const [settingsSaveStatus, setSettingsSaveStatus] = useState<string | null>(null);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);
  const [zipProgress, setZipProgress] = useState<string | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    db.saveSettings(settings);
    setSettingsSaveStatus('General settings saved successfully.');
    setTimeout(() => setSettingsSaveStatus(null), 3500);
  };

  const handleAddUnit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUnitName.trim() || !newUnitSymbol.trim()) return;
    const u: Unit = {
      id: `u-${Date.now()}`,
      name: newUnitName.trim(),
      symbol: newUnitSymbol.trim(),
    };
    db.saveUnit(u);
    setUnits(db.getUnits());
    setNewUnitName('');
    setNewUnitSymbol('');
  };

  const handleDeleteUnit = (id: string) => {
    db.deleteUnit(id);
    setUnits(db.getUnits());
  };

  const handleAddCrateType = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCrateName.trim() || !newCrateWeight) return;
    if (isRemovedCrateType({ name: newCrateName.trim() })) {
      setCrateTypeError('15 KG Wooden Peti and 24 KG Heavy Crate have been removed and cannot be added.');
      return;
    }
    setCrateTypeError(null);
    const ct: CrateType = {
      id: `ct-${Date.now()}`,
      name: newCrateName.trim(),
      defaultWeightKg: Number(newCrateWeight),
      description: newCrateDesc.trim(),
    };
    db.saveCrateType(ct);
    setCrateTypes(db.getSettingsCrateTypes());
    setNewCrateName('');
    setNewCrateWeight(20);
    setNewCrateDesc('');
  };

  const handleDeleteCrateType = (id: string) => {
    db.deleteCrateType(id);
    setCrateTypes(db.getSettingsCrateTypes());
  };

  const handleExportAllZip = async () => {
    setIsExportingZip(true);
    setZipProgress('Starting full ERP export...');
    try {
      await exportAllErpDataZip((msg) => setZipProgress(msg));
      setZipProgress('Export completed! ZIP file downloaded.');
      setTimeout(() => setZipProgress(null), 4000);
    } catch (err: any) {
      setZipProgress('Failed to export ERP data: ' + err.message);
      setTimeout(() => setZipProgress(null), 5000);
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleExportBackup = async () => {
    if (isDesktopMode) {
      setIsBackupBusy(true);
      setImportStatus(null);
      try {
        const res = await db.createNativeDesktopBackup();
        if (!res.ok) {
          setImportStatusType('error');
          setImportStatus(res.error || 'Backup cancelled or failed.');
          return;
        }
        setImportStatusType('success');
        setImportStatus(
          `SQLite backup saved and verified (integrity: ${res.integrityCheck || 'ok'})${res.path ? ` — ${res.path}` : ''}.`
        );
      } finally {
        setIsBackupBusy(false);
      }
      return;
    }

    const json = db.exportDatabaseJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `HariKripa_FruitERP_Backup_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDesktopRestoreClick = async () => {
    setIsBackupBusy(true);
    setImportStatus(null);
    try {
      const res = await db.restoreNativeDesktopBackup();
      if (!res.ok) {
        setImportStatusType('error');
        setImportStatus(res.error || 'Restore cancelled or failed.');
        return;
      }
      setSettings(db.getSettings());
      setUnits(db.getUnits());
      setCrateTypes(db.getSettingsCrateTypes());
      setImportStatusType('success');
      setImportStatus(
        `Database restored and verified (integrity: ${res.integrityCheck || 'ok'}).${
          res.safetyBackupPath ? ` Safety backup created at ${res.safetyBackupPath}.` : ''
        }`
      );
    } finally {
      setIsBackupBusy(false);
    }
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      const success = db.importDatabaseJson(content);
      if (success) {
        setImportStatusType('success');
        setImportStatus('Database successfully restored from backup.');
        setSettings(db.getSettings());
        setUnits(db.getUnits());
        setCrateTypes(db.getSettingsCrateTypes());
      } else {
        setImportStatusType('error');
        setImportStatus('Failed to restore backup. Invalid JSON file.');
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmReset = () => {
    db.resetToDefaultData();
    setSettings(db.getSettings());
    setUnits(db.getUnits());
    setCrateTypes(db.getSettingsCrateTypes());
    setImportStatusType('success');
    setImportStatus('Sample test data loaded successfully.');
    setShowResetConfirmModal(false);
    setTimeout(() => setImportStatus(null), 4000);
  };

  return (
    <div className="space-y-6">
      {/* Title */}
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
          <Settings className="h-5 w-5 text-emerald-600" /> Settings & Master Configuration
        </h2>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setActiveTab('general')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeTab === 'general'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          General Settings
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('profiles')}
          className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeTab === 'profiles'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Building2 className="h-3.5 w-3.5" /> Company / Bill Profiles
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('units')}
          className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeTab === 'units'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Scale className="h-3.5 w-3.5" /> Units
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('crates')}
          className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeTab === 'crates'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Box className="h-3.5 w-3.5" /> Crate Types
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('backup')}
          className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeTab === 'backup'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Database className="h-3.5 w-3.5" /> Data Backup & Safety
        </button>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
              activeTab === 'users'
                ? 'bg-emerald-600 text-white'
                : 'text-emerald-700 hover:text-emerald-900 dark:text-emerald-300'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" /> User & Password Management
          </button>
        )}
      </div>

      {/* General Settings Tab */}
      {activeTab === 'general' && (
        <form onSubmit={handleSaveSettings} className="rounded-xl border border-slate-200 bg-white p-6 shadow-2xs dark:border-slate-800 dark:bg-slate-900 max-w-2xl space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Application Name (English)
              </label>
              <input
                type="text"
                value={settings.businessName}
                onChange={(e) => setSettings({ ...settings, businessName: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Application Name (Hindi) <span className="text-slate-400 font-normal">(Optional)</span>
              </label>
              <input
                type="text"
                placeholder="e.g. हरि कृपा फ्रूट ईआरपी"
                value={settings.businessNameHindi || ''}
                onChange={(e) => setSettings({ ...settings, businessNameHindi: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white font-devanagari"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Main Business / Account Name
            </label>
            <input
              type="text"
              value={settings.mainAccountName}
              onChange={(e) => setSettings({ ...settings, mainAccountName: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Financial Year
              </label>
              <input
                type="text"
                value={settings.financialYear}
                onChange={(e) => setSettings({ ...settings, financialYear: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Currency Symbol
              </label>
              <input
                type="text"
                value={settings.currencySymbol}
                onChange={(e) => setSettings({ ...settings, currencySymbol: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          {/* Business Logo Section for Primary Default Profile */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 erp-dark-panel p-4 space-y-2">
            <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider dark:text-slate-200 flex items-center justify-between">
              <span>Primary Business Logo</span>
              <span className="text-[11px] font-normal text-emerald-600">Default Mandi Profile</span>
            </h4>
            <p className="text-[11px] text-slate-500">
              Upload your company business logo. This logo appears in your business profile and documents.
            </p>
            <div className="pt-1">
              <ImageUploader
                label=""
                helperText="Upload JPG, PNG or WebP logo file. Stored securely for future sessions."
                currentValue={db.getDefaultProfile()?.logo}
                onChange={(logoUri) => {
                  const defaultProf = db.getDefaultProfile();
                  if (defaultProf) {
                    db.saveCompanyProfile({ ...defaultProf, logo: logoUri });
                    setSettings({ ...settings });
                  }
                }}
                previewShape="rounded"
              />
            </div>

            <div className="pt-2 flex items-center justify-between border-t border-slate-200 dark:border-slate-800">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Official HFC Emblem with Company Name & Slogan
              </span>
              <button
                type="button"
                onClick={() => setIsLogoModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200 cursor-pointer shadow-2xs transition-colors"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                <span>View & Export Official HFC Logo</span>
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Default Crate Weight (KG)
            </label>
            <QuantityInput
              step="any"
              min={0}
              value={settings.defaultCrateWeightKg}
              onChange={(val) => setSettings({ ...settings, defaultCrateWeightKg: val === '' ? 0 : Number(val) })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="submit"
              className="rounded-lg bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shadow-xs"
            >
              Save Configuration
            </button>
            {settingsSaveStatus && (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 animate-in fade-in">
                <CheckCircle className="h-4 w-4 text-emerald-600" />
                {settingsSaveStatus}
              </span>
            )}
          </div>
        </form>
      )}

      {/* Profiles Tab */}
      {activeTab === 'profiles' && <CompanyBillProfilesView />}

      {/* Units Tab */}
      {activeTab === 'units' && (
        <div className="space-y-6">
          <form onSubmit={handleAddUnit} className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900 flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Unit Name</label>
              <input
                type="text"
                required
                placeholder="e.g. Kilogram"
                value={newUnitName}
                onChange={(e) => setNewUnitName(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Symbol / Abbr</label>
              <input
                type="text"
                required
                placeholder="e.g. KG"
                value={newUnitSymbol}
                onChange={(e) => setNewUnitSymbol(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="flex items-center gap-1 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shadow-xs"
              >
                <Plus className="h-3.5 w-3.5" /> Add Unit
              </button>
              <ExcelActionBar
                module="units"
                moduleTitle="Units"
                onExportAll={exportUnitsAndCrates}
                totalCount={units.length}
                onImportComplete={() => setUnits(db.getUnits())}
              />
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold text-[11px] uppercase dark:border-slate-800 dark:bg-slate-800/60">
                <tr>
                  <th className="px-5 py-3">Unit Name</th>
                  <th className="px-5 py-3">Symbol</th>
                  <th className="px-5 py-3 text-center w-24">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {units.map((u) => (
                  <tr key={u.id}>
                    <td className="px-5 py-3 font-semibold text-xs text-slate-800 dark:text-slate-200">{u.name}</td>
                    <td className="px-5 py-3 font-mono-numbers text-xs text-slate-600">{u.symbol}</td>
                    <td className="px-5 py-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleDeleteUnit(u.id)}
                        className="p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Crate Types Tab */}
      {activeTab === 'crates' && (
        <div className="space-y-6">
          <form onSubmit={handleAddCrateType} className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Crate Type Name</label>
              <input
                type="text"
                required
                placeholder="e.g. 20 KG Crate"
                value={newCrateName}
                onChange={(e) => setNewCrateName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Default Weight (KG)</label>
              <QuantityInput
                required
                min={0.1}
                step={0.5}
                placeholder="20"
                value={newCrateWeight}
                onChange={(val) => setNewCrateWeight(val)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono-numbers text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Description</label>
              <input
                type="text"
                placeholder="e.g. Plastic crate"
                value={newCrateDesc}
                onChange={(e) => setNewCrateDesc(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                className="flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shadow-xs"
              >
                <Plus className="h-3.5 w-3.5" /> Add Crate Type
              </button>
              <ExcelActionBar
                module="crates"
                moduleTitle="Crate Types"
                onExportAll={exportUnitsAndCrates}
                totalCount={crateTypes.length}
                onImportComplete={() => setCrateTypes(db.getSettingsCrateTypes())}
              />
            </div>
            {crateTypeError && (
              <div className="sm:col-span-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
                {crateTypeError}
              </div>
            )}
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {crateTypes.map((ct) => (
              <div key={ct.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900 flex justify-between items-start">
                <div>
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white">{ct.name}</h4>
                  <div className="text-xs text-sky-700 dark:text-sky-300 font-semibold font-mono-numbers mt-1">
                    Standard Conversion: 1 Crate = {ct.defaultWeightKg} KG
                  </div>
                  {ct.description && (
                    <div className="text-[11px] text-slate-500 mt-1">{ct.description}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteCrateType(ct.id)}
                  className="p-1 text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Backup & Safety Tab */}
      {activeTab === 'backup' && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-2xs dark:border-slate-800 dark:bg-slate-900 space-y-6 max-w-2xl">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">Database Backup & Recovery</h3>
            <p className="text-xs text-slate-500">
              {isDesktopMode
                ? 'Create or restore a verified local SQLite (.db) backup. An automatic safety backup is created before every restore.'
                : 'Export complete business database to JSON file, or restore existing backup'}
            </p>
          </div>

          {importStatus && (
            <div
              role="status"
              className={`rounded-lg border p-3 text-xs flex items-center gap-2 ${
                importStatusType === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-900/60 dark:text-rose-200'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-900/60 dark:text-emerald-200'
              }`}
            >
              {importStatusType === 'error' ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              ) : (
                <CheckCircle className="h-4 w-4 shrink-0 text-emerald-600" />
              )}
              <span className="break-all">{importStatus}</span>
            </div>
          )}

          <div className="space-y-4">
            {/* Full ERP Excel ZIP Export */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30">
              <div>
                <span className="font-bold text-xs text-emerald-900 dark:text-emerald-200 block flex items-center gap-1.5">
                  <Database className="h-4 w-4 text-emerald-600" /> Export All ERP Data (Excel Workbooks ZIP)
                </span>
                <span className="text-[11px] text-emerald-700 dark:text-emerald-300 block mt-0.5">
                  Generates a single ZIP package containing separate genuine .xlsx workbooks for Fruit Master, Customers, Vendors, Cash Sales, Credit Sales, Sale Proceeds, Receipts, Expenses, and Ledgers.
                </span>
                {zipProgress && (
                  <div className="mt-2 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5 animate-pulse">
                    <RefreshCw className="h-3 w-3 animate-spin text-emerald-600" /> {zipProgress}
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={isExportingZip}
                onClick={handleExportAllZip}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 shrink-0 cursor-pointer shadow-xs disabled:opacity-50"
              >
                <Download className="h-4 w-4" /> {isExportingZip ? 'Packaging...' : 'Export All (ZIP)'}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg border border-slate-200 bg-slate-50 erp-dark-panel">
              <div>
                <span className="font-semibold text-xs text-slate-900 dark:text-white block">Export Database Backup</span>
                <span className="text-[11px] text-slate-500">
                  {isDesktopMode
                    ? 'Saves an atomic, integrity-checked SQLite (.db) backup of all customers, ledgers, proceeds, receipts, crates & bills.'
                    : 'Downloads all customers, ledgers, proceeds, receipts, crate balances & bills as a JSON file.'}
                </span>
              </div>
              <button
                type="button"
                disabled={isBackupBusy}
                onClick={() => void handleExportBackup()}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 shrink-0 disabled:opacity-60"
              >
                <Download className="h-4 w-4" /> {isDesktopMode ? 'Save SQLite Backup' : 'Download Backup'}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg border border-slate-200 bg-slate-50 erp-dark-panel">
              <div>
                <span className="font-semibold text-xs text-slate-900 dark:text-white block">Restore from Backup</span>
                <span className="text-[11px] text-slate-500">
                  {isDesktopMode
                    ? 'Select a verified SQLite (.db) backup file to restore. Current data is automatically backed up first.'
                    : 'Select a previously downloaded JSON backup file to restore database state.'}
                </span>
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json"
                  onChange={handleImportBackup}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isBackupBusy}
                  onClick={() =>
                    isDesktopMode ? void handleDesktopRestoreClick() : fileInputRef.current?.click()
                  }
                  className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-white shrink-0 disabled:opacity-60"
                >
                  <Upload className="h-4 w-4" /> {isDesktopMode ? 'Restore SQLite Backup' : 'Import Backup File'}
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg border border-amber-200 bg-amber-50/50 dark:border-amber-900/40 dark:bg-amber-950/20">
              <div>
                <span className="font-semibold text-xs text-amber-900 dark:text-amber-300 block">
                  Reset / Seed Sample Test Data
                </span>
                <span className="text-[11px] text-amber-700 dark:text-amber-400">
                  Restores clean test records: Sale Proceeds No. 001 (₹4,186 / net ₹4,070), Credit Sale No. 001, 20 KG crates and ledger balances.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(true)}
                className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 shrink-0 cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" /> Load Sample Data
              </button>
            </div>
          </div>
        </div>
      )}

      {/* User & Password Management Tab (Restricted strictly to Admin/Owner accounts) */}
      {isAdmin && activeTab === 'users' && (
        <UserPasswordManagementPanel
          onSessionInvalidated={() => {
            db.setActiveUser(null);
          }}
        />
      )}

      {/* In-app Reset Confirmation Modal */}
      {showResetConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2.5 rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Load Sample Test Data?</h3>
                <p className="text-[11px] text-slate-500">Restores standard demonstration records</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mb-4 leading-relaxed">
              This will reset sample bills, consignments, and customer accounts to default demo records. Do you wish to proceed?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReset}
                className="rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-amber-700 cursor-pointer shadow-xs"
              >
                Yes, Load Sample Data
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Official HFC Logo Modal */}
      <HfcLogoExportModal
        isOpen={isLogoModalOpen}
        onClose={() => setIsLogoModalOpen(false)}
        onLogoUpdated={() => setSettings({ ...db.getSettings() })}
      />
    </div>
  );
};
