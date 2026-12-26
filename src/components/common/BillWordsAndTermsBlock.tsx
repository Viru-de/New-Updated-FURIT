import React, { useEffect, useReducer } from 'react';
import { db } from '../../services/db';
import { numberToWordsIndian } from '../../utils/formatters';
import { BillPaperSize } from '../../utils/pdfAndShareEngine';

export interface BillWordsAndTermsBlockProps {
  amount: number;
  pageSize?: BillPaperSize;
  className?: string;
  termsEnabledOverride?: boolean;
  termsTextOverride?: string;
  companyNameRight?: string;
}

export const BillWordsAndTermsBlock: React.FC<BillWordsAndTermsBlockProps> = ({
  amount,
  pageSize = 'a5',
  className = '',
  termsEnabledOverride,
  termsTextOverride,
  companyNameRight,
}) => {
  const [, forceUpdate] = useReducer((x: number) => x + 1, 0);

  useEffect(() => {
    return db.subscribe(forceUpdate);
  }, []);

  const isB7 = pageSize === 'b7';
  const isB6 = pageSize === 'b6';
  const isA5 = pageSize === 'a5' || pageSize === 'compact';

  const globalConfig = db.getGlobalTermsConfig();
  const termsEnabled =
    termsEnabledOverride !== undefined ? termsEnabledOverride : globalConfig.enabled;
  const rawTerms =
    termsTextOverride !== undefined ? termsTextOverride : globalConfig.terms;
  const normalizedTerms = (rawTerms || '').replace(/\r\n/g, '\n');
  const hasTermsContent = normalizedTerms.trim().length > 0;
  const showTerms = Boolean(!isB7 && termsEnabled && hasTermsContent);

  const wordsText = numberToWordsIndian(amount);
  const trimmedRightName = (companyNameRight || '').trim();
  const showRightName = trimmedRightName.length > 0;

  const wordsSizeClass = isB7
    ? 'text-[7.5px] print:text-[8px] leading-[1.2]'
    : isB6
    ? 'text-[9px] print:text-[9.5px] leading-tight'
    : isA5
    ? 'text-[9.5px] print:text-[10px] leading-tight'
    : 'text-[11px] print:text-[11.5px] leading-snug';

  const termsHeadingClass = isB7
    ? 'text-[7px] print:text-[7.5px] leading-[1.15]'
    : isB6
    ? 'text-[8px] print:text-[8.5px] leading-tight'
    : isA5
    ? 'text-[8.5px] print:text-[9px] leading-tight'
    : 'text-[10px] print:text-[10.5px] leading-snug';

  const termsLineClass = isB7
    ? 'text-[6.8px] print:text-[7.2px] leading-[1.2]'
    : isB6
    ? 'text-[8px] print:text-[8.5px] leading-[1.25]'
    : isA5
    ? 'text-[8.5px] print:text-[9px] leading-[1.28]'
    : 'text-[10px] print:text-[10.5px] leading-[1.32]';

  const lines = showTerms ? normalizedTerms.split('\n') : [];

  return (
    <div className={`bill-words-and-terms w-full text-left ${className}`}>
      {showRightName ? (
        <div className="bill-amount-in-words-row flex items-start justify-between w-full box-border">
          <div
            className={`bill-amount-in-words flex-1 min-w-0 box-border ${
              pageSize === 'a4' ? 'pr-8 print:pr-8' : 'pr-6 print:pr-6'
            } text-slate-950 dark:text-slate-950 print:text-black break-words ${wordsSizeClass}`}
          >
            <span className="font-bold not-italic">Amount in Words:</span>{' '}
            <span className="font-bold italic">{wordsText}</span>
          </div>
          <div
            className={`bill-amount-company-name shrink-0 box-border text-right font-bold uppercase tracking-wide whitespace-nowrap text-slate-950 dark:text-slate-950 print:text-black ${wordsSizeClass}`}
          >
            {trimmedRightName}
          </div>
        </div>
      ) : (
        <div
          className={`bill-amount-in-words text-slate-950 dark:text-slate-950 print:text-black break-words ${wordsSizeClass}`}
        >
          <span className="font-bold not-italic">Amount in Words:</span>{' '}
          <span className="font-bold italic">{wordsText}</span>
        </div>
      )}

      {showTerms && (
        <div
          className={`bill-terms-and-conditions ${
            isB7 ? 'mt-0.5 pt-0.5' : 'mt-1 pt-0.5'
          } border-t border-black/25 text-slate-950 dark:text-slate-950 print:text-black`}
        >
          <div className={`font-bold uppercase tracking-wide ${termsHeadingClass}`}>
            Terms &amp; Conditions:
          </div>
          <div className={`bill-terms-lines font-medium ${termsLineClass}`}>
            {lines.map((line, idx) => (
              <div
                key={idx}
                className="bill-terms-line whitespace-pre-wrap break-words"
              >
                {line.length > 0 ? line : '\u00A0'}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
