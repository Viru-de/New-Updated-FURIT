import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import {
  formatDate,
  formatDateShort,
  parseStrictIsoDate,
  getTodayIso,
} from '../../utils/formatters';
import {
  parsePastedDateToShort,
  processDateInputChange,
} from '../../utils/dateInputMask';

interface DatePickerInputProps {
  value: string; // Accepts YYYY-MM-DD, DD-MM-YYYY, or DD-MM-YY
  onChange: (isoDate: string) => void;
  label?: string;
  required?: boolean;
  className?: string;
  disabled?: boolean;
  allowEmpty?: boolean;
  placeholder?: string;
  displayFormat?: 'DD-MM-YYYY' | 'DD-MM-YY';
}

export const DatePickerInput: React.FC<DatePickerInputProps> = ({
  value,
  onChange,
  label,
  required = false,
  className = '',
  disabled = false,
  allowEmpty = false,
  placeholder,
  displayFormat = 'DD-MM-YY',
}) => {
  const textInputRef = useRef<HTMLInputElement>(null);
  const hiddenInputRef = useRef<HTMLInputElement>(null);
  const pendingCursorRef = useRef<number | null>(null);

  const [draftText, setDraftText] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setDraftText(null);
    setValidationError(null);
  }, [value]);

  useLayoutEffect(() => {
    if (pendingCursorRef.current !== null && textInputRef.current) {
      const pos = pendingCursorRef.current;
      pendingCursorRef.current = null;
      if (document.activeElement === textInputRef.current) {
        try {
          textInputRef.current.setSelectionRange(pos, pos);
        } catch {
          // Ignore selection errors on unsupported inputs
        }
      }
    }
  });

  const normalizedIso = value && value.trim() ? parseStrictIsoDate(value.trim()) : '';
  const isoValue = allowEmpty ? normalizedIso : (normalizedIso || getTodayIso());
  const displayValue = isoValue
    ? displayFormat === 'DD-MM-YYYY'
      ? formatDate(isoValue)
      : formatDateShort(isoValue)
    : '';
  const inputValue = draftText !== null ? draftText : displayValue;
  const inputPlaceholder = placeholder || (displayFormat === 'DD-MM-YYYY' ? 'DD-MM-YYYY' : 'DD-MM-YY');

  const handleDisplayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const rawCursor = e.target.selectionStart;

    if (raw.trim() === '') {
      pendingCursorRef.current = 0;
      setValidationError(null);
      if (allowEmpty) {
        setDraftText(null);
        onChange('');
      } else {
        setDraftText('');
      }
      return;
    }

    const result = processDateInputChange(inputValue, raw, rawCursor);
    pendingCursorRef.current = result.nextCursor;
    setValidationError(result.error);

    if (result.isoDate) {
      setDraftText(result.formatted);
      onChange(result.isoDate);
    } else {
      setDraftText(result.formatted);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (!pasted) return;

    e.preventDefault();
    const result = parsePastedDateToShort(pasted);
    pendingCursorRef.current = result.nextCursor;
    setValidationError(result.error);

    if (result.digits.length === 0 && allowEmpty) {
      setDraftText(null);
      onChange('');
      return;
    }

    if (result.isoDate) {
      setDraftText(null);
      onChange(result.isoDate);
    } else {
      setDraftText(result.formatted);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && draftText !== null) {
      const trimmed = draftText.trim();
      if (trimmed === '' && allowEmpty) {
        setDraftText(null);
        setValidationError(null);
        onChange('');
        return;
      }
      const parsedIso = parseStrictIsoDate(trimmed);
      if (parsedIso && !validationError) {
        setDraftText(null);
        setValidationError(null);
        onChange(parsedIso);
      }
    }
  };

  const handleBlur = () => {
    if (draftText !== null) {
      const trimmed = draftText.trim();
      if (allowEmpty && trimmed === '') {
        setValidationError(null);
        setDraftText(null);
        onChange('');
        return;
      }

      const parsedIso = parseStrictIsoDate(trimmed);
      if (parsedIso && !validationError) {
        setValidationError(null);
        setDraftText(null);
        onChange(parsedIso);
        return;
      }

      // Discard incomplete/invalid draft cleanly without triggering filtering/calculations
      setDraftText(null);
      setValidationError(null);
    } else {
      setValidationError(null);
    }
  };

  const handleCalendarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setDraftText(null);
    setValidationError(null);
    if (e.target.value) {
      const parsedIso = parseStrictIsoDate(e.target.value);
      if (parsedIso) onChange(parsedIso);
    } else if (allowEmpty) {
      onChange('');
    }
  };

  const triggerCalendar = () => {
    if (hiddenInputRef.current && !disabled) {
      try {
        if ('showPicker' in HTMLInputElement.prototype) {
          hiddenInputRef.current.showPicker();
        } else {
          hiddenInputRef.current.focus();
        }
      } catch {
        hiddenInputRef.current.focus();
      }
    }
  };

  return (
    <div className={`relative ${className}`}>
      {label && (
        <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label} {required && <span className="text-rose-500">*</span>}
        </label>
      )}
      <div className="relative flex items-center">
        <input
          ref={textInputRef}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={inputValue}
          placeholder={inputPlaceholder}
          onChange={handleDisplayChange}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          disabled={disabled}
          aria-invalid={Boolean(validationError)}
          className={`neu-inset w-full pl-3 pr-9 py-2 text-xs sm:text-sm font-mono-numbers text-slate-900 dark:text-slate-100 outline-none transition-all disabled:opacity-60 ${
            validationError
              ? 'ring-2 ring-rose-500/70 focus:ring-rose-500'
              : 'focus:ring-2 focus:ring-blue-500/40'
          }`}
        />
        <button
          type="button"
          onClick={triggerCalendar}
          disabled={disabled}
          title="Open Calendar Picker (Select any date)"
          className="absolute right-1.5 rounded-lg p-1.5 text-slate-500 hover:text-blue-600 hover:bg-white/60 dark:text-slate-300 dark:hover:text-blue-400 dark:hover:bg-slate-700/60 transition-colors cursor-pointer"
        >
          <Calendar className="h-4 w-4" />
        </button>
        {/* Hidden native date input to trigger browser calendar */}
        <input
          ref={hiddenInputRef}
          type="date"
          value={isoValue}
          onChange={handleCalendarChange}
          tabIndex={-1}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0"
        />
      </div>
      {validationError && (
        <p className="mt-1 text-[10px] font-semibold text-rose-600 dark:text-rose-400 leading-tight">
          {validationError}
        </p>
      )}
    </div>
  );
};
