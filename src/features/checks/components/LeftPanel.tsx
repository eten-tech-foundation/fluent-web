import { type ReactNode } from 'react';

import { Sparkle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { type LeftTab } from '@/features/bible/hooks/useResourceStatePersistence';
import { formatCommentBadgeCount } from '@/features/comments/lib/format-comment';
import { cn } from '@/lib/utils';

/**
 * Which tab of the drafting-page left panel is showing (persisted, W11).
 * Single source of truth lives in `useResourceStatePersistence`, where it is
 * the editor-state `activeLeftTab` field; re-exported here so consumers of the
 * panel's type surface can keep importing it from `LeftPanel`.
 */
export type { LeftTab };

export interface LeftPanelProps {
  /** Controlled active tab; lifted to `DraftingPage` so it can be persisted
   *  in the editor-state blob as `activeLeftTab` (W11, §6.6). */
  activeTab: LeftTab;
  /** Called when the translator switches tabs; the parent persists the value. */
  onTabChange: (tab: LeftTab) => void;
  /** Cascade-resolved active-finding count (§6.4). The notification dot shows
   *  iff this is > 0; the dot is visible from either tab. */
  activeFindingsCount: number;
  /** Body for the Resources tab (the existing `ResourcePanel`). */
  resourcesContent: ReactNode;
  /** Body for the Checks tab (the `ChecksPanel`, composed by the parent). */
  checksContent: ReactNode;
  commentsContent?: ReactNode;
  /** Body for the Assistant tab. It is mounted only while that tab is active. */
  assistantContent?: ReactNode;
  /**
   * Whether the "Checks" tab is shown at all. When the Repeated Word Check
   * feature is disabled (feature-flags proposal D6/D7), the tab — and its
   * notification dot — are hidden entirely so the panel looks as if Checks were
   * never implemented. The parent (`DraftingUI`) is responsible for also forcing
   * `activeTab` back to `'resources'` when this is false, so the shared panel
   * never tries to render an absent tab's body. Defaults to true.
   */
  showChecksTab?: boolean;
  openThreadCount?: number;
  /** Whether the dark-shipped Assistant tab is available. Defaults to false. */
  showAssistantTab?: boolean;
}

/**
 * Stable element ids wiring the tabs to the shared panel (W11, §6.6). The
 * tabs share a single body container; `aria-labelledby` on the panel points at
 * whichever tab is currently active, so screen readers announce the panel's
 * controlling tab. (CR-5: complete the ARIA tab/tabpanel relationship.)
 */
const TAB_IDS: Record<LeftTab, string> = {
  resources: 'left-panel-tab-resources',
  checks: 'left-panel-tab-checks',
  comments: 'left-panel-tab-comments',
  assistant: 'left-panel-tab-assistant',
};
const PANEL_ID = 'left-panel-tabpanel';

interface TabButtonProps {
  id: string;
  label: string;
  icon?: ReactNode;
  isActive: boolean;
  onClick: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  tooltip?: string;
  showDot?: boolean;
  badgeCount?: number;
}

const TabButton: React.FC<TabButtonProps> = ({
  id,
  label,
  icon,
  isActive,
  onClick,
  onKeyDown,
  tooltip,
  showDot = false,
  badgeCount,
}) => {
  const button = (
    <button
      aria-controls={PANEL_ID}
      aria-label={icon ? label : undefined}
      aria-selected={isActive}
      className={cn(
        'flex shrink-0 items-center gap-1.5 border-b-2 px-1 pb-2 font-bold whitespace-nowrap transition-colors',
        isActive
          ? 'border-primary text-foreground'
          : 'text-muted-foreground hover:text-foreground border-transparent'
      )}
      id={id}
      role='tab'
      tabIndex={isActive ? 0 : -1}
      type='button'
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {icon ?? label}
      {showDot && (
        <span
          aria-label='Active checks present'
          className='bg-primary inline-block h-2 w-2 shrink-0 rounded-full'
          data-testid='checks-notification-dot'
        />
      )}
      {badgeCount !== undefined && badgeCount > 0 && (
        <span
          className={cn(
            'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#0b50d0] text-xs leading-none font-semibold text-white',
            badgeCount > 9 && 'px-1.5'
          )}
          data-testid='comments-open-count-badge'
        >
          {formatCommentBadgeCount(badgeCount)}
        </span>
      )}
    </button>
  );
  if (!tooltip) return button;
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

export const LeftPanel: React.FC<LeftPanelProps> = ({
  activeTab,
  onTabChange,
  activeFindingsCount,
  resourcesContent,
  checksContent,
  commentsContent,
  assistantContent,
  showChecksTab = true,
  openThreadCount = 0,
  showAssistantTab = false,
}) => {
  const { t } = useTranslation();
  const hasActiveFindings = activeFindingsCount > 0;
  const hasCommentsTab = Boolean(commentsContent);
  const visibleTabs: LeftTab[] = [
    ...(showAssistantTab ? (['assistant'] as const) : []),
    'resources',
    ...(showChecksTab ? (['checks'] as const) : []),
    ...(hasCommentsTab ? (['comments'] as const) : []),
  ];
  const effectiveTab = visibleTabs.includes(activeTab) ? activeTab : 'resources';

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, tab: LeftTab) => {
    const index = visibleTabs.indexOf(tab);
    let next: LeftTab | undefined;
    if (event.key === 'ArrowRight') next = visibleTabs[(index + 1) % visibleTabs.length];
    if (event.key === 'ArrowLeft')
      next = visibleTabs[(index - 1 + visibleTabs.length) % visibleTabs.length];
    if (event.key === 'Home') next = visibleTabs[0];
    if (event.key === 'End') next = visibleTabs.at(-1);
    if (!next) return;
    event.preventDefault();
    onTabChange(next);
    document.getElementById(TAB_IDS[next])?.focus();
  };

  return (
    <div className={cn('flex h-full flex-col', hasCommentsTab && '@container')}>
      <div
        aria-label={hasCommentsTab ? t('comments.tools', 'Drafting tools') : 'Left panel'}
        className={cn(
          'flex items-center overflow-x-auto pt-4',
          hasCommentsTab
            ? [
                'gap-2 text-[clamp(0.875rem,5cqw,1.125rem)]',
                showAssistantTab && 'text-[clamp(0.875rem,4.5cqw,1.125rem)]',
              ]
            : ['px-1 text-xl', showAssistantTab ? 'gap-3' : 'gap-6']
        )}
        role='tablist'
      >
        {showAssistantTab && (
          <TabButton
            icon={
              <Sparkle
                aria-hidden='true'
                className={cn('h-5 w-5', effectiveTab === 'assistant' && 'text-primary')}
              />
            }
            id={TAB_IDS.assistant}
            isActive={effectiveTab === 'assistant'}
            label={t('assistant.tab', 'AI Assistant')}
            tooltip={t('assistant.tab', 'AI Assistant')}
            onClick={() => onTabChange('assistant')}
            onKeyDown={event => handleTabKeyDown(event, 'assistant')}
          />
        )}
        <TabButton
          id={TAB_IDS.resources}
          isActive={effectiveTab === 'resources'}
          label='Resources'
          onClick={() => onTabChange('resources')}
          onKeyDown={event => handleTabKeyDown(event, 'resources')}
        />
        {/* The notification dot sits to the right of the "Checks" label only,
            and is visible whatever tab is active (mock shows it while the
            Resources tab is active too) — §5.1, W11. The whole tab (and thus the
            dot) is hidden when the Checks feature is disabled (feature-flags
            proposal D6/D7), so it looks as if Checks were never implemented. */}
        {showChecksTab && (
          <TabButton
            id={TAB_IDS.checks}
            isActive={effectiveTab === 'checks'}
            label='Checks'
            showDot={hasActiveFindings}
            onClick={() => onTabChange('checks')}
            onKeyDown={event => handleTabKeyDown(event, 'checks')}
          />
        )}
        {hasCommentsTab && (
          <TabButton
            badgeCount={openThreadCount}
            id={TAB_IDS.comments}
            isActive={effectiveTab === 'comments'}
            label={t('comments.tab', 'Comments')}
            onClick={() => onTabChange('comments')}
            onKeyDown={event => handleTabKeyDown(event, 'comments')}
          />
        )}
      </div>

      {/* Single shared panel: `aria-labelledby` tracks the active tab so the
          tab/tabpanel relationship is complete for assistive tech (CR-5). */}
      <div
        aria-labelledby={TAB_IDS[effectiveTab]}
        className='min-h-0 flex-1'
        id={PANEL_ID}
        role='tabpanel'
      >
        {effectiveTab === 'resources'
          ? resourcesContent
          : effectiveTab === 'checks'
            ? checksContent
            : effectiveTab === 'comments'
              ? commentsContent
              : assistantContent}
      </div>
    </div>
  );
};

export default LeftPanel;
