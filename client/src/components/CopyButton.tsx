import { useState } from 'react';
import type { ReactElement } from 'react';
import type { LanguageCode } from '../../../src/shared/languages.js';
import { tr } from '../i18n';

interface CopyButtonProps {
  lang: LanguageCode;
  /** The exact value copied to the clipboard. */
  value: string;
  /** Short label shown next to the value (already localized by the caller). */
  label: string;
}

export function CopyButton({ lang, value, label }: CopyButtonProps): ReactElement {
  const [copied, setCopied] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Clipboard API unavailable (older clients): fall back to a
      // temporary textarea + execCommand.
      const ta = document.createElement('textarea');
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        /* Copy unavailable — the value is still visible on screen. */
      }
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      type="button"
      className="copy-btn"
      onClick={() => void copy()}
      aria-label={label}
    >
      {copied ? tr(lang, 'common.copied') : label}
    </button>
  );
}
