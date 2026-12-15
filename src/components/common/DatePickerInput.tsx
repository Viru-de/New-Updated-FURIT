import React, { useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { formatDate, toIsoDate, getTodayIso } from '../../utils/formatters';

interface DatePickerInputProps {
  value: string; // Accepts YYYY-MM-DD or DD-MM-YYYY
  onChange: (isoDate: string) => void;
  label?: string;
  required?: boolean;
  className?: string;
  disabled?: boolean;
  allowEmpty?: boolean;
  placeholder?: string;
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
}) => {
  const hiddenInputRef = useRef<HTMLInputElement>(null);
  const [draftText, setDraftText] = useState<string | null>(null);

  useEffect(() => {
    setDraftText(null);
  }, [value]);

  const normalizedIso = value && value.trim() ? toIsoDate(value.trim()) : '';
  const isoValue = allowEmpty ? normalizedIso : (normalizedIso || getTodayIso());
  const displayValue = isoValue ? formatDate(isoValue) : '';
  const inputValue = draftText !== null ? draftText : displayValue;
  const inputPlaceholder = placeholder || (allowEmpty ? 'All Time' : 'DD-MM-YYYY');

  const handleDisplayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    if (allowEmpty && text.trim() === '') {
      setDraftText(null);
      onChange('');
      return;
    }
    // If user enters DD-MM-YYYY format
    if (/^\d{2}-\d{2}-\d{4}$/.test(text)) {
      const parsedIso = toIsoDate(text);
      if (parsedIso) {
        setDraftText(null);
        onChange(parsedIso);
        return;
      }
    }
    setDraftText(text);
  };

  const handleBlur = () => {
    setDraftText(null);
  };

  const handleCalendarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setDraftText(null);
    if (e.target.value) {
      onChange(e.target.value);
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
          type="text"
          value={inputValue}
          placeholder={inputPlaceholder}
          onChange={handleDisplayChange}
          onBlur={handleBlur}
          disabled={disabled}
          className="neu-inset w-full px-3.5 py-2 text-sm font-mono-numbers text-slate-900 dark:text-slate-100 outline-none transition-all focus:ring-2 focus:ring-blue-500/40 disabled:opacity-60"
        />
        <button
          type="button"
          onClick={triggerCalendar}
          disabled={disabled}
          title="Open Calendar Picker (Select any date)"
          className="absolute right-2 rounded-lg p-1.5 text-slate-500 hover:text-blue-600 hover:bg-white/60 dark:text-slate-300 dark:hover:text-blue-400 dark:hover:bg-slate-700/60 transition-colors"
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
    </div>
  );
};
