import React from 'react';

const DEVANAGARI_TEST_REGEX = /[\u0900-\u097F\uA8E0-\uA8FF]/;
const DEVANAGARI_SEGMENT_REGEX =
  /([\u0900-\u097F\uA8E0-\uA8FF]+(?:[\u200C\u200D\u0900-\u097F\uA8E0-\uA8FF]+)*(?:\s+[\u0900-\u097F\uA8E0-\uA8FF]+(?:[\u200C\u200D\u0900-\u097F\uA8E0-\uA8FF]+)*)*)/g;

/**
 * Wraps only Devanagari (Hindi) word runs inside <span className="sp-hindi-text">
 * so CSS can increase Hindi readability without altering English text, numbers,
 * amounts, or headings.
 */
export function renderWithHindiTextBoost(
  text: string | null | undefined,
  enabled: boolean = true
): React.ReactNode {
  if (!text) return '';
  if (!enabled || !DEVANAGARI_TEST_REGEX.test(text)) return text;

  const parts = text.split(DEVANAGARI_SEGMENT_REGEX);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (/^[\u0900-\u097F\uA8E0-\uA8FF]/.test(part)) {
      return (
        <span key={idx} className="sp-hindi-text">
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}
