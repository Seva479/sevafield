import React from 'react';
import type { LucideIcon } from 'lucide-react';

export interface LauncherTabItem {
  id: string;
  label: string;
  badge?: number;
}

export interface LauncherTileItem {
  id: string;
  label: string;
  sublabel?: string;
  icon: LucideIcon;
  badge?: number | string;
  accent?: 'teal' | 'blue' | 'amber' | 'slate';
  onClick: () => void;
}

interface LauncherTabBarProps {
  tabs: LauncherTabItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
}

/**
 * Clean 5-tab segmented strip directly beneath the emerald app header
 * (zero red, crisp dividers, single-line labels, touch-friendly).
 */
export const LauncherTabBar: React.FC<LauncherTabBarProps> = ({
  tabs,
  activeTab,
  onSelectTab,
}) => {
  return (
    <div className="no-print bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="max-w-5xl mx-auto grid" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((tab, idx) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`relative min-h-[44px] sm:min-h-[48px] px-1.5 sm:px-3 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                idx > 0 ? 'border-l border-slate-200/90 dark:border-slate-800' : ''
              } ${
                isActive
                  ? 'bg-[#0F766E] dark:bg-teal-700 text-white'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-teal-50/70 dark:hover:bg-slate-800/80'
              }`}
            >
              <span className="truncate">{tab.label}</span>
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span
                  className={`text-[10px] font-mono tabular-nums font-bold px-1.5 py-0.5 rounded-md ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

interface IconLauncherGridProps {
  items: LauncherTileItem[];
  columnsClass?: string;
}

/**
 * Clean 3-column mobile / 4-column desktop icon-grid launcher with crisp teal outline icons
 * on an uncluttered white canvas (zero red).
 */
export const IconLauncherGrid: React.FC<IconLauncherGridProps> = ({
  items,
  columnsClass = 'grid-cols-3 sm:grid-cols-4 md:grid-cols-5',
}) => {
  const iconColor = (accent: LauncherTileItem['accent']) => {
    switch (accent) {
      case 'blue':
        return 'text-blue-700 dark:text-blue-400';
      case 'amber':
        return 'text-amber-700 dark:text-amber-400';
      case 'slate':
        return 'text-slate-600 dark:text-slate-300';
      default:
        return 'text-[#0F766E] dark:text-teal-400';
    }
  };

  return (
    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
      <div className={`grid ${columnsClass} divide-x divide-y divide-slate-100 dark:divide-slate-800/80`}>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="group relative min-h-[112px] sm:min-h-[126px] px-2.5 py-4 sm:py-5 flex flex-col items-center justify-center text-center gap-2.5 bg-white dark:bg-slate-900 hover:bg-teal-50/60 dark:hover:bg-teal-950/25 active:scale-[0.98] transition-all cursor-pointer"
            >
              {item.badge !== undefined && item.badge !== 0 && item.badge !== '' && (
                <span className="absolute top-2.5 right-2.5 min-w-[20px] h-5 px-1.5 rounded-md bg-teal-50 dark:bg-teal-950/70 border border-teal-200 dark:border-teal-800 text-[10px] font-mono tabular-nums font-bold text-teal-800 dark:text-teal-300 flex items-center justify-center">
                  {item.badge}
                </span>
              )}
              <div className="w-12 h-12 sm:w-13 sm:h-13 rounded-2xl bg-teal-50/70 dark:bg-teal-950/40 group-hover:bg-teal-100/80 dark:group-hover:bg-teal-900/50 flex items-center justify-center transition-colors">
                <Icon className={`w-7 h-7 sm:w-8 sm:h-8 stroke-[1.65] ${iconColor(item.accent)}`} />
              </div>
              <div className="space-y-0.5 max-w-full">
                <div className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100 leading-snug line-clamp-2">
                  {item.label}
                </div>
                {item.sublabel && (
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {item.sublabel}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
