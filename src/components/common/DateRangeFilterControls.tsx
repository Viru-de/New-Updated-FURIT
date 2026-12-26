import React from 'react';
import { DatePickerInput } from './DatePickerInput';
import { getTodayIso, parseStrictIsoDate } from '../../utils/formatters';

interface DateRangeFilterControlsProps {
  dateFrom: string;
  dateTo: string;
  onDateFromChange: (iso: string) => void;
  onDateToChange: (iso: string) => void;
  onResetAllTime: () => void;
  onSelectToday: () => void;
  className?: string;
}

export const DateRangeFilterControls: React.FC<DateRangeFilterControlsProps> = ({
  dateFrom,
  dateTo,
  onDateFromChange,
  onDateToChange,
  onResetAllTime,
  onSelectToday,
  className = '',
}) => {
  const todayIso = getTodayIso();
  const fromIso = parseStrictIsoDate(dateFrom);
  const toIso = parseStrictIsoDate(dateTo);
  const isAllTime = !fromIso && !toIso;
  const isToday = Boolean(fromIso && toIso && fromIso === todayIso && toIso === todayIso);
  const isInvalidRange = Boolean(fromIso && toIso && fromIso > toIso);

  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-[138px] sm:w-[144px] shrink-0">
          <DatePickerInput
            label="Date From"
            value={dateFrom}
            allowEmpty
            displayFormat="DD-MM-YY"
            placeholder="DD-MM-YY"
            onChange={(iso) => onDateFromChange(parseStrictIsoDate(iso))}
          />
        </div>
        <div className="w-[138px] sm:w-[144px] shrink-0">
          <DatePickerInput
            label="Date To"
            value={dateTo}
            allowEmpty
            displayFormat="DD-MM-YY"
            placeholder="DD-MM-YY"
            onChange={(iso) => onDateToChange(parseStrictIsoDate(iso))}
          />
        </div>
        <div className="flex items-center gap-1.5 pb-[2px] shrink-0">
          <button
            type="button"
            onClick={onSelectToday}
            aria-pressed={isToday}
            className={`rounded-lg px-3 py-2 text-xs font-bold border cursor-pointer transition-colors whitespace-nowrap ${
              isToday
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                : 'border-slate-300 text-slate-700 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
            title="Set Date From and Date To to today"
          >
            Today
          </button>
          <button
            type="button"
            onClick={onResetAllTime}
            aria-pressed={isAllTime}
            className={`rounded-lg px-3 py-2 text-xs font-bold border cursor-pointer transition-colors whitespace-nowrap ${
              isAllTime
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                : 'border-slate-300 text-slate-700 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
            title="Show all historical records"
          >
            All Time
          </button>
        </div>
      </div>
      {isInvalidRange && (
        <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
          Date From cannot be after Date To.
        </p>
      )}
    </div>
  );
};
