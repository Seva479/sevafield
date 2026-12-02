import React from 'react';
import { Globe } from 'lucide-react';
import { Language } from '../types';
import { INDIAN_LANGUAGES } from '../lib/i18n';

interface LanguageSelectorProps {
  lang: Language;
  onChangeLang: (lang: Language) => void;
  compact?: boolean;
  fullWidth?: boolean;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = ({
  lang,
  onChangeLang,
  compact = false,
  fullWidth = false,
}) => {
  return (
    <label
      className={`relative inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-2.5 min-h-[36px] text-xs font-semibold cursor-pointer ${
        fullWidth ? 'w-full justify-between min-h-[42px] rounded-xl px-3.5 text-sm' : 'shrink-0'
      }`}
    >
      <Globe className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
      <select
        aria-label="Select App Language"
        value={lang}
        onChange={(e) => onChangeLang(e.target.value as Language)}
        className={`bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none cursor-pointer pr-1 ${
          compact ? 'max-w-[104px]' : fullWidth ? 'flex-1' : 'max-w-[150px]'
        }`}
      >
        {INDIAN_LANGUAGES.map((opt) => (
          <option
            key={opt.code}
            value={opt.code}
            className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          >
            {opt.code === 'en' ? opt.nativeName : `${opt.nativeName} (${opt.name})`}
          </option>
        ))}
      </select>
    </label>
  );
};
