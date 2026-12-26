import React, { useEffect, useState } from 'react';
import { db } from '../../services/db';
import { userAuthClient } from '../../services/userAuthClient';
import { devAuthClient } from '../../services/devAuthClient';
import { SafeUserSummary, User } from '../../types';
import {
  ShieldCheck,
  Sun,
  Moon,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Loader2,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  UserCheck,
  HelpCircle,
  Copy,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface LoginViewProps {
  onLoginSuccess: (user: User) => void;
}

type LoginScreenMode = 'login' | 'recovery' | 'setup' | 'setup-recovery-display';
type RecoveryChoice = 'staff' | 'owner';
type DesktopRecoveryTab = 'code' | 'klyia';

export const LoginView: React.FC<LoginViewProps> = ({ onLoginSuccess }) => {
  const { isDarkMode, toggleTheme } = useTheme();
  const isDesktop = userAuthClient.isDesktopMode();
  const [screenMode, setScreenMode] = useState<LoginScreenMode>('login');
  const [isCheckingSetup, setIsCheckingSetup] = useState(isDesktop);

  // Staff / Admin Login State
  const [username, setUsername] = useState(isDesktop ? '' : 'admin');
  const [pin, setPin] = useState(isDesktop ? '' : '1234');
  const [showPin, setShowPin] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Desktop First-Time Admin Setup State
  const [setupName, setSetupName] = useState('');
  const [setupUsername, setSetupUsername] = useState('admin');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');
  const [setupError, setSetupError] = useState<string | null>(null);
  const [isCompletingSetup, setIsCompletingSetup] = useState(false);
  const [pendingSetupUser, setPendingSetupUser] = useState<User | null>(null);
  const [onceRecoveryCode, setOnceRecoveryCode] = useState<string | null>(null);
  const [desktopInstallationId, setDesktopInstallationId] = useState('');
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);

  // Desktop Forgot Password State
  const [desktopRecoveryTab, setDesktopRecoveryTab] = useState<DesktopRecoveryTab>('code');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [recoveryTargetUsername, setRecoveryTargetUsername] = useState('');
  const [supportChallengeCode, setSupportChallengeCode] = useState('');
  const [supportSignedToken, setSupportSignedToken] = useState('');
  const [isLoadingChallenge, setIsLoadingChallenge] = useState(false);
  const [rotatedRecoveryCode, setRotatedRecoveryCode] = useState<string | null>(null);

  // Forgot Password / Recovery Flow State
  const [recoveryChoice, setRecoveryChoice] = useState<RecoveryChoice>('staff');
  const [staffLookupUsername, setStaffLookupUsername] = useState('');
  const [staffRecoveryInfo, setStaffRecoveryInfo] = useState<{
    checked: boolean;
    available: boolean;
    message: string;
    methodHint?: string;
  } | null>(null);
  const [isCheckingStaffRecovery, setIsCheckingStaffRecovery] = useState(false);

  // Owner Master Recovery State (never prefilled or hardcoded)
  const [ownerRecoveryId, setOwnerRecoveryId] = useState('');
  const [ownerMasterPassword, setOwnerMasterPassword] = useState('');
  const [showOwnerPassword, setShowOwnerPassword] = useState(false);
  const [isVerifyingOwner, setIsVerifyingOwner] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  // Step 2 of Owner Master Recovery (Reset selected staff password)
  const [recoveryToken, setRecoveryToken] = useState<string | null>(null);
  const [recoverableUsers, setRecoverableUsers] = useState<SafeUserSummary[]>([]);
  const [selectedTargetUserId, setSelectedTargetUserId] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetNewPassword, setShowResetNewPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [resetSuccessMessage, setResetSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    void userAuthClient
      .getDesktopSetupStatus()
      .then((status) => {
        if (!active || !status) return;
        setDesktopInstallationId(status.installationId);
        if (!status.initialized) {
          setScreenMode('setup');
        }
      })
      .finally(() => {
        if (active) setIsCheckingSetup(false);
      });
    return () => {
      active = false;
    };
  }, [isDesktop]);

  const copyTextSafe = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel((cur) => (cur === label ? null : cur)), 2000);
    } catch {
      // Clipboard may be restricted; user can select and copy manually.
    }
  };

  const loadDesktopChallenge = async () => {
    setIsLoadingChallenge(true);
    setRecoveryError(null);
    try {
      const challenge = await userAuthClient.getDesktopSupportChallenge();
      if (challenge) {
        setDesktopInstallationId(challenge.installationId);
        setSupportChallengeCode(challenge.challengeCode);
      }
    } finally {
      setIsLoadingChallenge(false);
    }
  };

  const resetRecoveryState = () => {
    setRecoveryChoice('staff');
    setDesktopRecoveryTab('code');
    setStaffLookupUsername('');
    setStaffRecoveryInfo(null);
    setOwnerRecoveryId('');
    setOwnerMasterPassword('');
    setShowOwnerPassword(false);
    setRecoveryCodeInput('');
    setRecoveryTargetUsername('');
    setSupportSignedToken('');
    setRotatedRecoveryCode(null);
    setRecoveryError(null);
    setRecoveryToken(null);
    setRecoverableUsers([]);
    setSelectedTargetUserId('');
    setResetNewPassword('');
    setResetConfirmPassword('');
    setShowResetNewPassword(false);
    setShowResetConfirmPassword(false);
    setResetSuccessMessage(null);
  };

  const handleOpenForgotPassword = () => {
    setError(null);
    resetRecoveryState();
    setScreenMode('recovery');
  };

  const handleBackToLogin = () => {
    resetRecoveryState();
    setError(null);
    setScreenMode('login');
  };

  const handleInitialSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSetupError(null);
    if (!setupName.trim() || !setupUsername.trim() || !setupPassword || !setupConfirmPassword) {
      setSetupError('Please fill in all fields to create the Admin account.');
      return;
    }
    if (setupPassword.length < 6) {
      setSetupError('Password must be at least 6 characters long.');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setSetupError('Password and confirmation do not match.');
      return;
    }

    setIsCompletingSetup(true);
    try {
      const res = await userAuthClient.completeDesktopInitialSetup({
        name: setupName.trim(),
        username: setupUsername.trim(),
        password: setupPassword,
        confirmPassword: setupConfirmPassword,
      });
      if (!res.ok || !res.user || !res.recoveryCode) {
        setSetupError(res.error || 'Failed to complete initial Admin setup.');
        return;
      }
      setSetupPassword('');
      setSetupConfirmPassword('');
      setPendingSetupUser(res.user);
      setOnceRecoveryCode(res.recoveryCode);
      if (res.installationId) {
        setDesktopInstallationId(res.installationId);
      }
      setScreenMode('setup-recovery-display');
    } finally {
      setIsCompletingSetup(false);
    }
  };

  const handleFinishSetupAndEnter = () => {
    const createdUser = pendingSetupUser;
    setOnceRecoveryCode(null);
    setPendingSetupUser(null);
    if (createdUser) {
      db.setActiveUser(createdUser);
      onLoginSuccess(createdUser);
    } else {
      setScreenMode('login');
    }
  };

  const handleDesktopRecoveryCodeReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setResetSuccessMessage(null);
    setIsResettingPassword(true);
    try {
      const res = await userAuthClient.resetDesktopWithRecoveryCode({
        recoveryCode: recoveryCodeInput.trim(),
        targetUsername: recoveryTargetUsername.trim(),
        newPassword: resetNewPassword,
        confirmPassword: resetConfirmPassword,
      });
      if (!res.ok) {
        setRecoveryError(res.error || 'Invalid recovery details. Please check and try again.');
        return;
      }
      setRecoveryCodeInput('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setRotatedRecoveryCode(res.newRecoveryCode || null);
      setResetSuccessMessage(
        res.message || 'Password reset successfully. Please sign in with your new password.'
      );
    } finally {
      setIsResettingPassword(false);
    }
  };

  const handleDesktopSupportTokenReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setResetSuccessMessage(null);
    setIsResettingPassword(true);
    try {
      const res = await userAuthClient.resetDesktopWithSupportToken({
        signedToken: supportSignedToken.trim(),
        targetUsername: recoveryTargetUsername.trim(),
        newPassword: resetNewPassword,
        confirmPassword: resetConfirmPassword,
      });
      if (!res.ok) {
        setRecoveryError(res.error || 'Invalid recovery token.');
        return;
      }
      setSupportSignedToken('');
      setSupportChallengeCode('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setRotatedRecoveryCode(res.newRecoveryCode || null);
      setResetSuccessMessage(
        res.message || 'Password reset successfully via Klyia Technology offline verification.'
      );
    } finally {
      setIsResettingPassword(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !pin) {
      setError('Please enter your username and password / PIN.');
      return;
    }

    setIsSubmitting(true);
    try {
      devAuthClient.clearClientToken();
      const result = await userAuthClient.login(username.trim(), pin);
      if (!result.ok || !result.user) {
        setError(result.error || 'Invalid username or password / PIN.');
        return;
      }
      setPin('');
      db.setActiveUser(result.user);
      onLoginSuccess(result.user);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStaffRecoveryCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setStaffRecoveryInfo(null);
    if (!staffLookupUsername.trim()) {
      setRecoveryError('Please enter your staff username to check recovery options.');
      return;
    }

    setIsCheckingStaffRecovery(true);
    try {
      const res = await userAuthClient.checkStaffRecovery(staffLookupUsername.trim());
      setStaffRecoveryInfo({
        checked: true,
        available: res.available,
        message: res.message,
        methodHint: res.methodHint,
      });
    } finally {
      setIsCheckingStaffRecovery(false);
    }
  };

  const handleVerifyOwnerRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setResetSuccessMessage(null);

    if (!ownerRecoveryId.trim() || !ownerMasterPassword) {
      setRecoveryError('Please enter both Owner Recovery ID and Owner Master Password.');
      return;
    }

    setIsVerifyingOwner(true);
    try {
      const res = await userAuthClient.verifyOwnerRecovery(
        ownerRecoveryId.trim(),
        ownerMasterPassword
      );
      if (!res.ok || !res.recoveryToken) {
        setRecoveryError(res.error || 'Invalid Owner Recovery ID or Owner Master Password.');
        return;
      }

      setOwnerMasterPassword('');
      const users = res.users || [];
      setRecoveryToken(res.recoveryToken);
      setRecoverableUsers(users);
      // Pre-select first non-admin staff account if available, otherwise first user
      const defaultTarget = users.find((u) => u.role === 'accountant') || users[0];
      setSelectedTargetUserId(defaultTarget?.id || '');
    } finally {
      setIsVerifyingOwner(false);
    }
  };

  const handleOwnerResetStaffPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setResetSuccessMessage(null);

    if (!recoveryToken) {
      setRecoveryError('Recovery authorization expired. Please verify Owner credentials again.');
      return;
    }
    if (!selectedTargetUserId) {
      setRecoveryError('Please select a staff or user account to reset.');
      return;
    }
    if (!resetNewPassword || !resetConfirmPassword) {
      setRecoveryError('Please enter and confirm the new password / PIN.');
      return;
    }
    if (resetNewPassword.length < 4) {
      setRecoveryError('New password / PIN must be at least 4 characters long.');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setRecoveryError('New Password and Confirm Password do not match.');
      return;
    }

    setIsResettingPassword(true);
    try {
      const res = await userAuthClient.resetPasswordWithOwnerRecovery(
        recoveryToken,
        selectedTargetUserId,
        resetNewPassword,
        resetConfirmPassword
      );
      if (!res.ok) {
        setRecoveryError(res.error || 'Failed to reset user password.');
        return;
      }

      setResetNewPassword('');
      setResetConfirmPassword('');
      setShowResetNewPassword(false);
      setShowResetConfirmPassword(false);
      setRecoveryToken(null);
      setResetSuccessMessage(
        res.message ||
          `Password reset successfully for @${res.targetUsername || 'user'}. You may now sign in with the new credentials.`
      );
    } finally {
      setIsResettingPassword(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-slate-100/85 dark:bg-[#0b1120] px-4 py-12 selection:bg-blue-100 selection:text-blue-900 transition-colors">
      <div className="absolute top-4 right-4">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          title={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          className="neu-btn p-2 text-slate-700 dark:text-slate-200"
        >
          {isDarkMode ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-600" />}
        </button>
      </div>

      <div className="w-full max-w-md space-y-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131d31] p-8 shadow-sm">
        {/* Brand Header */}
        <div className="text-center space-y-3">
          <div className="flex justify-center pb-1">
            <img
              src="/assets/hfc_circle_logo.png"
              alt="HariKripa Fruit Company"
              className="h-24 w-24 sm:h-28 sm:w-28 object-contain select-none"
            />
          </div>
          <div>
            <h1 className="font-black text-xl sm:text-2xl tracking-wide text-red-950 dark:text-amber-100 uppercase leading-snug">
              HariKripa Fruit Company
            </h1>
            <p className="text-xs sm:text-sm font-semibold text-emerald-700 dark:text-emerald-400 tracking-wider mt-1">
              Freshness. Quality. Trust.
            </p>
          </div>
        </div>

        {isCheckingSetup ? (
          <div className="flex flex-col items-center justify-center py-8 gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
            <span>Checking local desktop setup...</span>
          </div>
        ) : screenMode === 'setup' && isDesktop ? (
          <div className="space-y-4">
            <div className="border-b border-slate-200 dark:border-slate-700 pb-2.5 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                First-Time Admin Account Setup
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Create your local Administrator account for this computer. A unique offline recovery code will be generated once for password resets.
            </p>
            {setupError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{setupError}</span>
              </div>
            )}
            <form onSubmit={handleInitialSetupSubmit} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Admin Full Name
                </label>
                <input
                  type="text"
                  required
                  value={setupName}
                  onChange={(e) => setSetupName(e.target.value)}
                  placeholder="Enter owner / admin name"
                  className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Admin Username
                </label>
                <input
                  type="text"
                  required
                  value={setupUsername}
                  onChange={(e) => setSetupUsername(e.target.value)}
                  placeholder="e.g. admin"
                  className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Create Password (min 6 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                  placeholder="Create a strong password"
                  className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Confirm Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={setupConfirmPassword}
                  onChange={(e) => setSetupConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
              <button
                type="submit"
                disabled={isCompletingSetup}
                className="neu-btn-primary w-full py-3 text-sm font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {isCompletingSetup ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Creating Admin Account...</span>
                  </>
                ) : (
                  <span>Create Admin & Generate Recovery Code</span>
                )}
              </button>
            </form>
          </div>
        ) : screenMode === 'setup-recovery-display' && isDesktop ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 space-y-2">
              <div className="flex items-center gap-2 font-bold text-sm">
                <KeyRound className="h-4 w-4 shrink-0" />
                <span>Save Your Installation Recovery Code</span>
              </div>
              <p className="leading-relaxed">
                This code is displayed <strong>only once</strong> and is stored only as a secure hash. Save or print it now — you will need it if you ever forget your password.
              </p>
              <div className="rounded-lg border border-amber-400/70 bg-white dark:bg-slate-900 p-3 text-center font-mono text-base font-bold tracking-wider text-slate-900 dark:text-white select-all">
                {onceRecoveryCode}
              </div>
              {desktopInstallationId && (
                <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                  Installation ID: {desktopInstallationId}
                </p>
              )}
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onceRecoveryCode && void copyTextSafe(onceRecoveryCode, 'setup-code')}
                  className="neu-btn flex-1 py-2 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{copiedLabel === 'setup-code' ? 'Copied' : 'Copy Code'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="neu-btn flex-1 py-2 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print Code</span>
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={handleFinishSetupAndEnter}
              className="neu-btn-primary w-full py-3 text-sm font-bold cursor-pointer"
            >
              I Have Saved My Recovery Code — Continue
            </button>
          </div>
        ) : screenMode === 'login' ? (
          <>
            {error && (
              <div
                role="alert"
                className="neu-inset-sm p-3 text-xs text-rose-600 font-medium text-center border border-rose-300/40"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="login-username"
                  className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Username
                </label>
                <div className="relative flex items-center">
                  <input
                    id="login-username"
                    type="text"
                    required
                    autoComplete="username"
                    disabled={isSubmitting}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Username (e.g. admin or staff)"
                    className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Password / PIN Code
                  </label>
                  <button
                    type="button"
                    onClick={handleOpenForgotPassword}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 cursor-pointer hover:underline"
                  >
                    Forgot Password?
                  </button>
                </div>
                <div className="relative flex items-center">
                  <input
                    id="login-password"
                    type={showPin ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    disabled={isSubmitting}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="Enter password or 4-digit PIN"
                    className="neu-inset w-full px-4 py-2.5 pr-10 text-sm text-slate-900 dark:text-white font-mono-numbers outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((prev) => !prev)}
                    aria-label={showPin ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="neu-btn-primary w-full py-3 text-sm font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Signing In...</span>
                  </>
                ) : (
                  <span>Access Accounting System</span>
                )}
              </button>
            </form>
          </>
        ) : isDesktop ? (
          /* Desktop Offline Password Recovery Screen (within the existing Login interface) */
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-2.5">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Offline Password Recovery
                </h2>
              </div>
              <button
                type="button"
                onClick={handleBackToLogin}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Sign In</span>
              </button>
            </div>

            {!resetSuccessMessage && (
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800/70">
                <button
                  type="button"
                  onClick={() => {
                    setDesktopRecoveryTab('code');
                    setRecoveryError(null);
                  }}
                  className={`rounded-lg py-2 px-2 text-xs font-bold transition-all cursor-pointer ${
                    desktopRecoveryTab === 'code'
                      ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Recovery Code
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDesktopRecoveryTab('klyia');
                    setRecoveryError(null);
                    if (!supportChallengeCode) {
                      void loadDesktopChallenge();
                    }
                  }}
                  className={`rounded-lg py-2 px-2 text-xs font-bold transition-all cursor-pointer ${
                    desktopRecoveryTab === 'klyia'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Klyia Support Recovery
                </button>
              </div>
            )}

            {recoveryError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{recoveryError}</span>
              </div>
            )}

            {resetSuccessMessage ? (
              <div
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300 space-y-3"
              >
                <div className="flex items-start gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
                  <span>{resetSuccessMessage}</span>
                </div>
                {rotatedRecoveryCode && (
                  <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <p className="font-bold">New Installation Recovery Code (shown once):</p>
                    <div className="rounded bg-white dark:bg-slate-900 p-2 text-center font-mono text-sm font-bold tracking-wider select-all">
                      {rotatedRecoveryCode}
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyTextSafe(rotatedRecoveryCode, 'rotated-code')}
                      className="neu-btn w-full py-1.5 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>{copiedLabel === 'rotated-code' ? 'Copied' : 'Copy New Code'}</span>
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleBackToLogin}
                  className="neu-btn-primary w-full py-2.5 text-xs font-bold cursor-pointer"
                >
                  Return to Sign In
                </button>
              </div>
            ) : desktopRecoveryTab === 'code' ? (
              <form onSubmit={handleDesktopRecoveryCodeReset} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Installation Recovery Code
                  </label>
                  <input
                    type="text"
                    required
                    value={recoveryCodeInput}
                    onChange={(e) => setRecoveryCodeInput(e.target.value)}
                    placeholder="HKR-XXXX-XXXX-XXXX-XXXX"
                    className="neu-inset w-full px-4 py-2.5 text-sm font-mono text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={recoveryTargetUsername}
                    onChange={(e) => setRecoveryTargetUsername(e.target.value)}
                    placeholder="Enter username to reset"
                    className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    New Password (min 6 characters)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="Enter new password"
                    className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Confirm New Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={resetConfirmPassword}
                    onChange={(e) => setResetConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isResettingPassword}
                  className="neu-btn-primary w-full py-2.5 text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {isResettingPassword ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Verifying & Resetting...</span>
                    </>
                  ) : (
                    <span>Reset Password</span>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleDesktopSupportTokenReset} className="space-y-3">
                <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-200 space-y-2">
                  <p className="leading-relaxed">
                    Share this Installation ID and Challenge Code with Klyia Technology to receive a signed, single-use offline reset token.
                  </p>
                  <div className="space-y-1 font-mono text-[11px]">
                    <div className="flex items-center justify-between gap-2 rounded bg-white/80 dark:bg-slate-900 px-2 py-1">
                      <span className="truncate">ID: {desktopInstallationId || 'Loading...'}</span>
                      {desktopInstallationId && (
                        <button
                          type="button"
                          onClick={() => void copyTextSafe(desktopInstallationId, 'inst-id')}
                          className="text-blue-600 font-bold shrink-0 cursor-pointer"
                        >
                          {copiedLabel === 'inst-id' ? 'Copied' : 'Copy'}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded bg-white/80 dark:bg-slate-900 px-2 py-1">
                      <span className="truncate">
                        Challenge: {isLoadingChallenge ? 'Generating...' : supportChallengeCode || '—'}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        {supportChallengeCode && (
                          <button
                            type="button"
                            onClick={() => void copyTextSafe(supportChallengeCode, 'challenge')}
                            className="text-blue-600 font-bold cursor-pointer"
                          >
                            {copiedLabel === 'challenge' ? 'Copied' : 'Copy'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void loadDesktopChallenge()}
                          aria-label="Generate new challenge"
                          className="text-slate-500 hover:text-blue-600 cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Signed Klyia Reset Token
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={supportSignedToken}
                    onChange={(e) => setSupportSignedToken(e.target.value)}
                    placeholder="Paste signed offline reset token"
                    className="neu-inset w-full px-3 py-2 text-xs font-mono text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={recoveryTargetUsername}
                    onChange={(e) => setRecoveryTargetUsername(e.target.value)}
                    placeholder="Enter username to reset"
                    className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      New Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={resetNewPassword}
                      onChange={(e) => setResetNewPassword(e.target.value)}
                      placeholder="Min 6 chars"
                      className="neu-inset w-full px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Confirm
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={resetConfirmPassword}
                      onChange={(e) => setResetConfirmPassword(e.target.value)}
                      placeholder="Re-enter"
                      className="neu-inset w-full px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={isResettingPassword}
                  className="neu-btn-primary w-full py-2.5 text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {isResettingPassword ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Verifying Token...</span>
                    </>
                  ) : (
                    <span>Verify Token & Reset Password</span>
                  )}
                </button>
              </form>
            )}
          </div>
        ) : (
          /* Password Recovery Screen (within the existing Login interface) */
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-2.5">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Account Password Recovery
                </h2>
              </div>
              <button
                type="button"
                onClick={handleBackToLogin}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Sign In</span>
              </button>
            </div>

            {/* Two Recovery Choices */}
            {!recoveryToken && !resetSuccessMessage && (
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800/70">
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryChoice('staff');
                    setRecoveryError(null);
                  }}
                  className={`rounded-lg py-2 px-2 text-xs font-bold transition-all cursor-pointer ${
                    recoveryChoice === 'staff'
                      ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Staff Recovery
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryChoice('owner');
                    setRecoveryError(null);
                  }}
                  className={`rounded-lg py-2 px-2 text-xs font-bold transition-all cursor-pointer ${
                    recoveryChoice === 'owner'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Owner Master Recovery
                </button>
              </div>
            )}

            {recoveryError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{recoveryError}</span>
              </div>
            )}

            {resetSuccessMessage ? (
              <div
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300 space-y-3"
              >
                <div className="flex items-start gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
                  <span>{resetSuccessMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={handleBackToLogin}
                  className="neu-btn-primary w-full py-2.5 text-xs font-bold cursor-pointer"
                >
                  Return to Sign In
                </button>
              </div>
            ) : recoveryChoice === 'staff' && !recoveryToken ? (
              /* Choice 1: Normal Staff Password Recovery */
              <form onSubmit={handleStaffRecoveryCheck} className="space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Check whether a verified self-service recovery method (email/OTP) is configured for your staff account.
                </p>

                <div>
                  <label
                    htmlFor="recovery-staff-username"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Staff Username
                  </label>
                  <input
                    id="recovery-staff-username"
                    type="text"
                    required
                    value={staffLookupUsername}
                    onChange={(e) => setStaffLookupUsername(e.target.value)}
                    placeholder="Enter your username (e.g. staff)"
                    className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>

                {staffRecoveryInfo && (
                  <div
                    className={`rounded-xl border p-3 text-xs space-y-2 ${
                      staffRecoveryInfo.available
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <HelpCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{staffRecoveryInfo.message}</span>
                    </div>
                    {!staffRecoveryInfo.available && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecoveryChoice('owner');
                          setRecoveryError(null);
                        }}
                        className="text-xs font-bold text-blue-700 dark:text-blue-300 hover:underline cursor-pointer"
                      >
                        Proceed with Owner Master Recovery →
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isCheckingStaffRecovery}
                  className="neu-btn-primary w-full py-2.5 text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {isCheckingStaffRecovery ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Checking Recovery Status...</span>
                    </>
                  ) : (
                    <span>Check Recovery Availability</span>
                  )}
                </button>
              </form>
            ) : !recoveryToken ? (
              /* Choice 2 - Step 1: Verify Owner Master Recovery Credentials */
              <form onSubmit={handleVerifyOwnerRecovery} className="space-y-4">
                <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-800 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-300 flex items-start gap-2">
                  <Lock className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400 mt-0.5" />
                  <span>
                    Owner Master Recovery authorizes resetting a staff or admin password only. It never logs in as a staff user.
                  </span>
                </div>

                <div>
                  <label
                    htmlFor="owner-recovery-id"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Owner Recovery ID
                  </label>
                  <input
                    id="owner-recovery-id"
                    type="text"
                    required
                    autoComplete="off"
                    disabled={isVerifyingOwner}
                    value={ownerRecoveryId}
                    onChange={(e) => setOwnerRecoveryId(e.target.value)}
                    placeholder="Enter Owner Recovery ID"
                    className="neu-inset w-full px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>

                <div>
                  <label
                    htmlFor="owner-master-password"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Owner Master Password
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="owner-master-password"
                      type={showOwnerPassword ? 'text' : 'password'}
                      required
                      autoComplete="off"
                      disabled={isVerifyingOwner}
                      value={ownerMasterPassword}
                      onChange={(e) => setOwnerMasterPassword(e.target.value)}
                      placeholder="Enter Owner Master Password"
                      className="neu-inset w-full px-4 py-2.5 pr-10 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                    <button
                      type="button"
                      onClick={() => setShowOwnerPassword((prev) => !prev)}
                      aria-label={showOwnerPassword ? 'Hide master password' : 'Show master password'}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showOwnerPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isVerifyingOwner}
                  className="neu-btn-primary w-full py-2.5 text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {isVerifyingOwner ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Verifying Owner Credentials...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" />
                      <span>Verify Owner Recovery</span>
                    </>
                  )}
                </button>
              </form>
            ) : (
              /* Choice 2 - Step 2: Select Staff Account & Set New Password */
              <form onSubmit={handleOwnerResetStaffPassword} className="space-y-4">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300 flex items-center gap-2 font-semibold">
                  <UserCheck className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>Owner Verified. Select a user account to reset its password.</span>
                </div>

                <div>
                  <label
                    htmlFor="recovery-target-user"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Select Staff / User Account
                  </label>
                  <select
                    id="recovery-target-user"
                    value={selectedTargetUserId}
                    onChange={(e) => setSelectedTargetUserId(e.target.value)}
                    disabled={isResettingPassword}
                    className="neu-inset w-full px-3 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    {recoverableUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} (@{u.username}) — {u.role === 'admin' ? 'Admin' : 'Staff / Accountant'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="recovery-new-password"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    New Password / PIN
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="recovery-new-password"
                      type={showResetNewPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      autoComplete="new-password"
                      disabled={isResettingPassword}
                      value={resetNewPassword}
                      onChange={(e) => setResetNewPassword(e.target.value)}
                      placeholder="Enter new password or PIN (min 4 chars)"
                      className="neu-inset w-full px-4 py-2.5 pr-10 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetNewPassword((prev) => !prev)}
                      aria-label={showResetNewPassword ? 'Hide new password' : 'Show new password'}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showResetNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="recovery-confirm-password"
                    className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Confirm New Password / PIN
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="recovery-confirm-password"
                      type={showResetConfirmPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      autoComplete="new-password"
                      disabled={isResettingPassword}
                      value={resetConfirmPassword}
                      onChange={(e) => setResetConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password or PIN"
                      className="neu-inset w-full px-4 py-2.5 pr-10 text-sm text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetConfirmPassword((prev) => !prev)}
                      aria-label={
                        showResetConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                      }
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showResetConfirmPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isResettingPassword}
                  className="neu-btn-primary w-full py-2.5 text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {isResettingPassword ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Resetting Password...</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-4 w-4" />
                      <span>Reset Password</span>
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Klyia Technology Attribution below login form */}
        <div className="pt-4 border-t border-slate-300/50 text-center space-y-1">
          <p className="text-xs font-semibold text-slate-600">
            Software provided by <span className="font-bold text-slate-800">Klyia Technology</span>
          </p>
          <p className="text-xs font-medium text-slate-500 font-mono-numbers">
            Phn. 8296887643
          </p>
        </div>
      </div>
    </div>
  );
};
