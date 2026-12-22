import React, { lazy, Suspense, useMemo } from 'react';

import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import type { OpenVerseCommentsOptions } from '@/features/bible/components/DraftingGridVerse';
import { PericopeContextText } from '@/features/bible/components/PericopeContextText';
import { PericopeReferenceVerses } from '@/features/bible/components/PericopeReferenceVerses';
import { PericopeText } from '@/features/bible/components/PericopeText';
import type { SuggestionStatus } from '@/features/bible/hooks/useAiSuggestions';
import type { ActiveVerseChangeHandler } from '@/features/bible/hooks/useDrafting';
import type { PericopeContextChapter } from '@/features/bible/hooks/usePericopeContext';
import {
  chapterGroupSources,
  orderedPericopeRefs,
  pericopeHeading,
} from '@/features/bible/lib/pericope-display';
import { hasSourceBackedVerse } from '@/features/bible/lib/pericope-navigation';
import { canSetPericopeTitle, getPericopeTitle } from '@/features/bible/lib/pericope-title';
import { AddCommentButton } from '@/features/comments/components/AddCommentButton';
import { CommentIndicatorBadge } from '@/features/comments/components/CommentIndicatorBadge';
import type { VerseCaretRequest } from '@/features/rte/lib/verse-caret';
import {
  type SourceTtsPlaybackApi,
  type TtsServedFormat,
  PericopePlayer,
  ttsServingWashClass,
} from '@/features/tts';
import { config } from '@/lib/config';
import {
  type PericopeGroup,
  type ProjectItem,
  type Source,
  type TargetVerse,
  type VerseMarkers,
} from '@/lib/types';
import { useAppStore } from '@/store/store';

import { PericopeTitleInput } from './PericopeTitleInput';

import '../styles/source-fonts.css';

// Loaded only when the flag is on: the editor is ~180 KB gz, and users on the textarea path must
// not pay for it (see eten-tech-foundation/scripture-editors#516).
const PericopeRteGroup = lazy(() =>
  import('@/features/bible/components/PericopeRteGroup').then(module => ({
    default: module.PericopeRteGroup,
  }))
);

/** One paragraph of source scripture per chapter inside a pericope box. */
const SOURCE_TEXT_CLASS =
  'source-scripture text-base leading-relaxed text-slate-800 select-text dark:text-slate-200';

/**
 * Source-TTS wiring for the pericope grid (G3a answer (b)). The unit of
 * playback here is the GROUP: one control per card reads that pericope and
 * stops at its end, and the card is washed while any of its verses is playing.
 *
 * Deliberately a different prop shape from `DraftingGridVerseTts` — this
 * surface has no per-row control and no "play from here", so borrowing that
 * interface would advertise behaviour it does not offer. `verseRefFor` is
 * shared, keeping row identity a host decision (T3).
 */
export interface DraftingGridPericopeTts extends Pick<
  SourceTtsPlaybackApi,
  'status' | 'groupView' | 'playGroup' | 'restartGroup' | 'seekGroup' | 'showRecordedNotice'
> {
  activeVerseRef: SourceTtsPlaybackApi['activeVerseRef'];
  playGroup: SourceTtsPlaybackApi['playGroup'];
  playFromGroup: SourceTtsPlaybackApi['playFromGroup'];
  isGroupSpeaking: SourceTtsPlaybackApi['isGroupSpeaking'];
  /** Present only while verifying a deployment — see `ttsServingWashClass`. */
  servingFor?: (verseRef: string) => TtsServedFormat | undefined;
  verseRefFor: (verseNumber: number, chapterNumber?: number) => string;
}

interface DraftingGridPericopeProps {
  handleTitleChange?: (verseNumber: number, title: string) => void;
  fullPericopes?: PericopeGroup[];
  contextChapters?: Map<number, PericopeContextChapter>;
  resourceBibleId?: string;
  bibleContentLoading?: boolean;
  bibleContentError?: boolean;
  pericopes: PericopeGroup[];
  sourceVerses: Source[];
  verses: TargetVerse[];
  activeVerseId: number;
  readOnly: boolean;
  selectedPanel: 1 | 2;
  bibleVerseMap: Map<number, string>;
  globalNextUntouchedVerse: Source | null;
  projectItem: ProjectItem;
  isTranslationComplete: boolean;
  textareaRefs: React.MutableRefObject<Record<number, HTMLTextAreaElement | null>>;
  verseRefs: React.MutableRefObject<Record<number, HTMLDivElement | null>>;
  handleTextChange: (verseNumber: number, text: string, markers?: VerseMarkers | null) => void;
  handleActiveVerseChange: ActiveVerseChangeHandler;
  handleKeyDown: (e: React.KeyboardEvent) => void;
  handleNextClick: () => Promise<void>;
  handleNextPericopeClick: () => Promise<void>;
  /** Where Next Pericope asks for the caret, handed to the pericope editors (#479). */
  caretRequest?: VerseCaretRequest | null;
  aiSuggestions: Record<number, string>;
  isAiThresholdMet: boolean;
  isAiActive: boolean;
  suggestionStatus: SuggestionStatus;
  /** Undefined when the source-TTS flag is off — the grid renders as before. */
  tts?: DraftingGridPericopeTts;
  commentCountsByVerse?: Partial<Record<string, number>>;
  adjacentVerseCounts?: Partial<Record<string, number>>;
  pericopeOpenCounts?: Map<string, number>;
  canCommentOnChapter?: (chapterNumber: number) => boolean;
  onOpenPericopeComments?: (
    pericopeNumber: string,
    fallbackVerseNumber: number,
    options?: OpenVerseCommentsOptions
  ) => void;
  onOpenPericopeVerseBadge?: (
    pericopeNumber: string,
    chapterNumber: number,
    verseNumber: number
  ) => void;
}

interface TargetVersesGroupProps {
  beforeContent?: React.ReactNode;
  afterContent?: React.ReactNode;
  groupVerses: Source[];
  verses: TargetVerse[];
  activeVerseId: number;
  readOnly: boolean;
  globalNextUntouchedVerse: Source | null;
  lastSourceVerseNumber: number;
  isTranslationComplete: boolean;
  textareaRefs: React.MutableRefObject<Record<number, HTMLTextAreaElement | null>>;
  handleTextChange: (verseNumber: number, text: string, markers?: VerseMarkers | null) => void;
  handleActiveVerseChange: (verseNumber: number) => void;
  handleKeyDown: (e: React.KeyboardEvent) => void;
  handleNextClick: () => Promise<void>;
  aiSuggestions: Record<number, string>;
  isAiThresholdMet: boolean;
  isAiActive: boolean;
  suggestionStatus: SuggestionStatus;
  commentCountsByVerse?: Partial<Record<string, number>>;
  onSelectVerseBadge?: (verseNumber: number) => void;
}

export const TargetVersesGroup: React.FC<TargetVersesGroupProps> = ({
  beforeContent,
  afterContent,
  groupVerses,
  verses,
  activeVerseId,
  readOnly,
  globalNextUntouchedVerse,
  lastSourceVerseNumber,
  isTranslationComplete,
  textareaRefs,
  handleTextChange,
  handleActiveVerseChange,
  handleKeyDown,
  handleNextClick,
  aiSuggestions,
  isAiThresholdMet,
  isAiActive,
  suggestionStatus,
  commentCountsByVerse,
  onSelectVerseBadge,
}) => {
  const { t } = useTranslation();
  const roleChangeWarning = useAppStore(state => state.roleChangeWarning);
  const activeTargetVerse = verses.find(tv => tv.verseNumber === activeVerseId);
  const isActiveVerseEmpty = !activeTargetVerse?.content.trim();

  const activeIndex = groupVerses.findIndex(gv => gv.verseNumber === activeVerseId);
  const isAnyActive = activeIndex !== -1;

  let buttonVerseNumber: number | null = null;
  let showOutOfBoxButton = false;

  const isLastVerseOfChapter = activeVerseId === lastSourceVerseNumber;

  if (!isTranslationComplete && (!isLastVerseOfChapter || globalNextUntouchedVerse)) {
    if (isActiveVerseEmpty) {
      if (isAnyActive) {
        buttonVerseNumber = activeVerseId;
      }
    } else if (globalNextUntouchedVerse) {
      buttonVerseNumber = globalNextUntouchedVerse.verseNumber;
    } else if (isAnyActive) {
      showOutOfBoxButton = true;
    }
  }

  return (
    <>
      {beforeContent}
      {groupVerses.map(v => {
        const currentTargetVerse = verses.find(tv => tv.verseNumber === v.verseNumber);
        const isButtonRow = !readOnly && buttonVerseNumber === v.verseNumber;
        const verseCommentCount = commentCountsByVerse?.[String(v.verseNumber)] ?? 0;

        return (
          <div
            key={v.verseNumber}
            className='flex w-full items-start'
            onClick={e => {
              e.stopPropagation();
              if (readOnly) {
                handleActiveVerseChange(v.verseNumber);
                return;
              }
              const textarea = textareaRefs.current[v.verseNumber];
              if (textarea) {
                textarea.focus();
              }
            }}
          >
            <div className='mt-0.5 mr-3 flex shrink-0 items-center gap-1'>
              <span className='w-4 text-right text-base font-bold text-slate-900 select-none dark:text-slate-100'>
                {v.verseNumber}
              </span>
              {verseCommentCount > 0 && (
                <CommentIndicatorBadge
                  compact
                  ariaLabel={t('comments.onVerse', `Comments on verse ${v.verseNumber}`, {
                    verse: v.verseNumber,
                  })}
                  count={verseCommentCount}
                  variant='verse'
                  onClick={() => onSelectVerseBadge?.(v.verseNumber)}
                />
              )}
            </div>
            <div className='flex min-h-[24px] flex-1 flex-col items-start justify-center'>
              <div className='relative w-full'>
                {readOnly ? (
                  <p className='target-scripture w-full text-base leading-relaxed text-slate-800 select-text dark:text-slate-200'>
                    {currentTargetVerse?.content ?? ''}
                  </p>
                ) : (
                  <textarea
                    ref={el => {
                      textareaRefs.current[v.verseNumber] = el;
                    }}
                    aria-label={`Translation for verse ${v.verseNumber}`}
                    autoCapitalize='sentences'
                    autoCorrect='on'
                    className={`target-scripture text-foreground w-full resize-none overflow-hidden border-none bg-transparent py-0.5 text-base leading-relaxed outline-none placeholder:font-sans ${
                      isButtonRow ? 'pr-16' : ''
                    }`}
                    placeholder={
                      v.verseNumber === activeVerseId &&
                      isAiActive &&
                      isAiThresholdMet &&
                      !aiSuggestions[v.verseNumber] &&
                      !currentTargetVerse?.content.trim() &&
                      suggestionStatus === 'generating'
                        ? t('generatingAiSuggestion', 'Generating...')
                        : t('typeHere', 'Type here...')
                    }
                    rows={1}
                    spellCheck={true}
                    style={
                      {
                        fieldSizing: 'content',
                      } as React.CSSProperties
                    }
                    value={currentTargetVerse?.content ?? ''}
                    onChange={e => handleTextChange(v.verseNumber, e.target.value)}
                    onFocus={() => handleActiveVerseChange(v.verseNumber)}
                    onKeyDown={handleKeyDown}
                  />
                )}

                {isButtonRow && (
                  <Button
                    className='bg-primary hover:bg-primary-hover absolute top-1/2 right-0 z-10 flex h-6 -translate-y-1/2 cursor-not-allowed cursor-pointer items-center gap-1 rounded-md px-2 text-[10px] font-semibold text-white shadow-xs transition-all disabled:opacity-50'
                    disabled={isActiveVerseEmpty || roleChangeWarning}
                    onClick={handleNextClick}
                  >
                    {t('nextVerse', 'Next Verse')}
                  </Button>
                )}
              </div>

              {!readOnly &&
                v.verseNumber === activeVerseId &&
                isAiActive &&
                isAiThresholdMet &&
                !aiSuggestions[v.verseNumber] &&
                !currentTargetVerse?.content.trim() &&
                (() => {
                  switch (suggestionStatus) {
                    case 'error':
                      return (
                        <p className='text-destructive mt-1 text-sm font-medium'>
                          {t('aiTranslationNotAvailable', 'AI translation not available.')}
                        </p>
                      );
                    case 'unavailable':
                      return (
                        <p className='text-destructive mt-1 text-sm font-medium'>
                          {t(
                            'aiTranslationNotYetReady',
                            'AI translation not yet ready. Please refresh the page to view the AI translation.'
                          )}
                        </p>
                      );
                    default:
                      return null;
                  }
                })()}
            </div>
          </div>
        );
      })}
      {afterContent}
      {showOutOfBoxButton && (
        <div className='flex justify-end pt-2'>
          <Button
            className='bg-primary hover:bg-primary-hover flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[10px] font-semibold text-white shadow-xs transition-all'
            disabled={isActiveVerseEmpty}
            onClick={handleNextClick}
          >
            {t('nextVerse', 'Next Verse')}
          </Button>
        </div>
      )}
    </>
  );
};

interface PericopeTargetGroupProps {
  handleTitleChange?: (verseNumber: number, title: string) => void;
  fullGroup?: PericopeGroup;
  contextChapters?: Map<number, PericopeContextChapter>;
  pericopes: PericopeGroup[];
  groupIndex: number;
  sourceVerses: Source[];
  groupVerses: Source[];
  verses: TargetVerse[];
  activeVerseId: number;
  readOnly: boolean;
  globalNextUntouchedVerse: Source | null;
  isTranslationComplete: boolean;
  projectItem: ProjectItem;
  textareaRefs: React.MutableRefObject<Record<number, HTMLTextAreaElement | null>>;
  handleTextChange: (verseNumber: number, text: string, markers?: VerseMarkers | null) => void;
  handleActiveVerseChange: ActiveVerseChangeHandler;
  handleKeyDown: (e: React.KeyboardEvent) => void;
  handleNextClick: () => Promise<void>;
  handleNextPericopeClick: () => Promise<void>;
  caretRequest?: VerseCaretRequest | null;
  aiSuggestions: Record<number, string>;
  isAiThresholdMet: boolean;
  isAiActive: boolean;
  suggestionStatus: SuggestionStatus;
  commentCountsByVerse?: Partial<Record<string, number>>;
  adjacentVerseCounts?: Partial<Record<string, number>>;
  onOpenPericopeVerseBadge?: (
    pericopeNumber: string,
    chapterNumber: number,
    verseNumber: number
  ) => void;
}

/**
 * What a pericope box shows while the editor chunk is still on the wire.
 *
 * The chunk is fetched on demand and is ~180 KB, so on a slow connection the whole target column
 * would sit blank with nothing to say a surface is coming (#400 review). One bar per verse, so the
 * box is already the shape of what lands in it and the column does not jump when it does.
 */
const PericopeEditorSkeleton: React.FC<{ verseCount: number }> = ({ verseCount }) => (
  <div
    aria-hidden='true'
    className='animate-pulse space-y-2 py-1'
    data-testid='pericope-editor-loading'
  >
    {Array.from({ length: verseCount }, (_, index) => (
      <div key={index} className='bg-muted-foreground/20 h-4 rounded' />
    ))}
  </div>
);

/**
 * The editing surface for one pericope: the rich text editor behind the flag, the per-verse
 * textareas without it.
 *
 * Every place that renders a pericope's target column goes through here, so the two surfaces can
 * never disagree about which one is on — the drafting grid and the panel-two placeholder that
 * stands in for it while the resource panel loads render the same editor (#400 review).
 */
export const PericopeTargetGroup: React.FC<PericopeTargetGroupProps> = ({
  handleTitleChange,
  fullGroup,
  contextChapters,
  pericopes,
  groupIndex,
  sourceVerses,
  groupVerses,
  verses,
  activeVerseId,
  readOnly,
  globalNextUntouchedVerse,
  isTranslationComplete,
  projectItem,
  textareaRefs,
  handleTextChange,
  handleActiveVerseChange,
  handleKeyDown,
  handleNextClick,
  handleNextPericopeClick,
  caretRequest,
  aiSuggestions,
  isAiThresholdMet,
  isAiActive,
  suggestionStatus,
  commentCountsByVerse,
  adjacentVerseCounts,
  onOpenPericopeVerseBadge,
}) => {
  const { t } = useTranslation();
  const pericopeNumber = (fullGroup ?? pericopes.at(groupIndex))?.pericopeNumber ?? '';
  const hasContext = fullGroup?.verses.some(v => v.chapterNumber !== projectItem.chapterNumber);
  // The editable chapter's divider marks a chapter change, so it needs earlier verses above it.
  const hasEarlierChapter = fullGroup?.verses.some(
    v => v.chapterNumber < projectItem.chapterNumber
  );
  const beforeContent =
    hasEarlierChapter && fullGroup ? (
      <>
        <PericopeContextText
          adjacentVerseCounts={adjacentVerseCounts}
          chapters={contextChapters}
          currentChapter={projectItem.chapterNumber}
          group={fullGroup}
          side='before'
          onSelectVerseBadge={(chapter, verse) =>
            onOpenPericopeVerseBadge?.(pericopeNumber, chapter, verse)
          }
        />
        <p className='text-muted-foreground text-sm font-medium'>
          {t('pericopeCurrentChapter', {
            defaultValue: 'Chapter {{chapter}}',
            chapter: projectItem.chapterNumber,
          })}
        </p>
      </>
    ) : undefined;
  const afterContent =
    hasContext && fullGroup ? (
      <PericopeContextText
        adjacentVerseCounts={adjacentVerseCounts}
        chapters={contextChapters}
        currentChapter={projectItem.chapterNumber}
        group={fullGroup}
        side='after'
        onSelectVerseBadge={(chapter, verse) =>
          onOpenPericopeVerseBadge?.(pericopeNumber, chapter, verse)
        }
      />
    ) : undefined;
  const hasTitle = !!pericopes[groupIndex]?.pericopeTitle?.trim();
  const firstVerse = groupVerses[0];
  const firstTarget = verses.find(verse => verse.verseNumber === firstVerse.verseNumber);
  const title = getPericopeTitle(firstTarget?.markers)?.text ?? '';
  const titleContent =
    hasTitle && handleTitleChange ? (
      <PericopeTitleInput
        maxHeadingsReached={!canSetPericopeTitle(firstTarget?.markers)}
        readOnly={readOnly}
        value={title}
        verseNumber={firstVerse.verseNumber}
        onChange={handleTitleChange}
        onFocus={() => {
          if (!groupVerses.some(verse => verse.verseNumber === activeVerseId)) {
            handleActiveVerseChange(firstVerse.verseNumber);
          }
        }}
      />
    ) : undefined;
  const beforeContentWithTitle =
    beforeContent || titleContent ? (
      <>
        {beforeContent}
        {titleContent}
      </>
    ) : undefined;

  if (config.features.rtePericope) {
    return (
      <Suspense
        fallback={
          <>
            {beforeContentWithTitle}
            <PericopeEditorSkeleton verseCount={groupVerses.length} />
            {afterContent}
          </>
        }
      >
        <PericopeRteGroup
          activeVerseId={activeVerseId}
          afterContent={afterContent}
          aiSuggestions={aiSuggestions}
          beforeContent={beforeContentWithTitle}
          bookCode={projectItem.bookCode}
          caretRequest={caretRequest}
          chapterAssignmentId={projectItem.chapterAssignmentId}
          chapterNumber={projectItem.chapterNumber}
          commentCountsByVerse={commentCountsByVerse}
          groupVerses={groupVerses}
          handleActiveVerseChange={handleActiveVerseChange}
          handleNextPericopeClick={handleNextPericopeClick}
          handleTextChange={handleTextChange}
          hasNextPericope={pericopes
            .slice(groupIndex + 1)
            .some(later => hasSourceBackedVerse(later, sourceVerses))}
          hasTitle={hasTitle && !!handleTitleChange}
          isAiActive={isAiActive}
          isAiThresholdMet={isAiThresholdMet}
          isTranslationComplete={isTranslationComplete}
          readOnly={readOnly}
          suggestionStatus={suggestionStatus}
          verses={verses}
          onSelectVerseBadge={
            onOpenPericopeVerseBadge
              ? verseNumber =>
                  onOpenPericopeVerseBadge(pericopeNumber, projectItem.chapterNumber, verseNumber)
              : undefined
          }
        />
      </Suspense>
    );
  }

  return (
    <TargetVersesGroup
      activeVerseId={activeVerseId}
      afterContent={afterContent}
      aiSuggestions={aiSuggestions}
      beforeContent={beforeContentWithTitle}
      commentCountsByVerse={commentCountsByVerse}
      globalNextUntouchedVerse={globalNextUntouchedVerse}
      groupVerses={groupVerses}
      handleActiveVerseChange={handleActiveVerseChange}
      handleKeyDown={handleKeyDown}
      handleNextClick={handleNextClick}
      handleTextChange={handleTextChange}
      isAiActive={isAiActive}
      isAiThresholdMet={isAiThresholdMet}
      isTranslationComplete={isTranslationComplete}
      lastSourceVerseNumber={sourceVerses[sourceVerses.length - 1]?.verseNumber ?? 0}
      readOnly={readOnly}
      suggestionStatus={suggestionStatus}
      textareaRefs={textareaRefs}
      verses={verses}
      onSelectVerseBadge={verseNumber =>
        onOpenPericopeVerseBadge?.(pericopeNumber, projectItem.chapterNumber, verseNumber)
      }
    />
  );
};

export const DraftingGridPericope: React.FC<DraftingGridPericopeProps> = ({
  handleTitleChange,
  fullPericopes,
  contextChapters,
  resourceBibleId,
  bibleContentLoading = false,
  bibleContentError = false,
  pericopes,
  sourceVerses,
  verses,
  activeVerseId,
  readOnly,
  selectedPanel,
  bibleVerseMap,
  globalNextUntouchedVerse,
  projectItem,
  isTranslationComplete,
  textareaRefs,
  verseRefs,
  handleTextChange,
  handleActiveVerseChange,
  handleKeyDown,
  handleNextClick,
  handleNextPericopeClick,
  caretRequest,
  aiSuggestions,
  isAiThresholdMet,
  isAiActive,
  suggestionStatus,
  tts,
  commentCountsByVerse,
  adjacentVerseCounts,
  pericopeOpenCounts,
  canCommentOnChapter,
  onOpenPericopeComments,
  onOpenPericopeVerseBadge,
}) => {
  const { t } = useTranslation();
  const displayGroups = useMemo(() => {
    const fullGroups = new Map(fullPericopes?.map(group => [group.pericopeNumber, group]));
    return pericopes.map((group, groupIndex) => {
      const fullGroup = fullGroups.get(group.pericopeNumber) ?? group;
      const refs = orderedPericopeRefs(fullGroup);
      return {
        group,
        groupIndex,
        fullGroup,
        groupVerses: chapterGroupSources(group, sourceVerses, projectItem.chapterNumber),
        refs,
        chapters: [...new Set(refs.map(ref => ref.chapterNumber))],
        heading: pericopeHeading(fullGroup),
      };
    });
  }, [pericopes, fullPericopes, sourceVerses, projectItem.chapterNumber]);

  return (
    <>
      {displayGroups.map(
        ({ group, groupIndex, fullGroup, groupVerses, refs, chapters, heading }) => {
          if (groupVerses.length === 0) return null;
          const showResourcePlaceholder =
            selectedPanel === 2 &&
            chapters.length === 1 &&
            !refs.some(ref => bibleVerseMap.get(ref.verseNumber)?.trim());
          const isGroupActive = groupVerses.some(gv => gv.verseNumber === activeVerseId);
          const ttsGroupRefs = tts
            ? refs.map(ref => tts.verseRefFor(ref.verseNumber, ref.chapterNumber))
            : [];
          const isGroupSpeaking = tts?.isGroupSpeaking(ttsGroupRefs) ?? false;
          const groupServed =
            isGroupSpeaking && tts?.activeVerseRef != null
              ? tts.servingFor?.(tts.activeVerseRef)
              : undefined;
          const isVerseSpeaking = (chapter: number, verse: number) =>
            tts !== undefined && tts.verseRefFor(verse, chapter) === tts.activeVerseRef;
          // What the target's Section title box translates; without it that box reads as empty.
          const sourceTitle = group.pericopeTitle?.trim();

          return (
            <div
              key={group.pericopeNumber}
              ref={el => {
                groupVerses.forEach(gv => {
                  verseRefs.current[gv.verseNumber] = el;
                });
              }}
              className={`grid w-full items-start border-l-4 py-4 ${
                isGroupSpeaking
                  ? (ttsServingWashClass(groupServed) ?? 'border-l-primary bg-primary/5')
                  : 'border-l-transparent'
              }`}
              data-testid={isGroupSpeaking ? 'tts-active-group' : undefined}
              data-tts-served={isGroupSpeaking ? groupServed : undefined}
              style={{ gridTemplateColumns: '1fr 1fr' }}
            >
              <div
                className='flex w-full min-w-0 flex-col px-6'
                data-testid='pericope-source-column'
              >
                <div className='flex h-6 min-w-0 items-center gap-2'>
                  <h4 className='shrink-0 text-base font-bold text-slate-800 select-none dark:text-slate-200'>
                    {heading}
                  </h4>
                  {tts !== undefined && (
                    <PericopePlayer groupLabel={heading} playback={tts} verseRefs={ttsGroupRefs} />
                  )}
                </div>
                {showResourcePlaceholder ? (
                  <div className='bg-muted flex min-h-32 w-full items-center justify-center rounded-lg border-2 p-5'>
                    {bibleContentLoading ? (
                      <Loader2
                        aria-label={t('loading', 'Loading...')}
                        className='text-muted-foreground h-6 w-6 animate-spin'
                      />
                    ) : (
                      <PericopeText className='text-center' isError={bibleContentError} />
                    )}
                  </div>
                ) : (
                  <div
                    className={`focus-visible:ring-primary mt-2 w-full cursor-pointer rounded-[12px] border-2 p-5 shadow-xs transition-all focus:outline-hidden focus-visible:ring-2 ${isGroupSpeaking ? 'bg-primary/10 dark:bg-primary/20' : 'dark:bg-card bg-[#f0f4f9]'} ${
                      isGroupActive ? 'border-primary' : 'dark:border-border border-[#cfd8e3]'
                    }`}
                    role='button'
                    tabIndex={0}
                    onClick={() => {
                      const isGroupAlreadyActive = groupVerses.some(
                        gv => gv.verseNumber === activeVerseId
                      );
                      if (!isGroupAlreadyActive) {
                        handleActiveVerseChange(groupVerses[0].verseNumber);
                      }
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        const isGroupAlreadyActive = groupVerses.some(
                          gv => gv.verseNumber === activeVerseId
                        );
                        if (!isGroupAlreadyActive) {
                          handleActiveVerseChange(groupVerses[0].verseNumber);
                        }
                      }
                    }}
                  >
                    {sourceTitle ? (
                      <h5 className='source-scripture mb-2 text-base font-semibold text-slate-900 dark:text-slate-100'>
                        {sourceTitle}
                      </h5>
                    ) : null}
                    {chapters.map((chapter, chapterIndex) => {
                      const chapterRefs = refs.filter(ref => ref.chapterNumber === chapter);
                      // Plain verse numbers, as on the target side, with a divider where the
                      // chapter changes.
                      const divider =
                        chapterIndex > 0 ? (
                          <p className='text-muted-foreground py-2 text-sm font-medium'>
                            {t('pericopeCurrentChapter', {
                              defaultValue: 'Chapter {{chapter}}',
                              chapter,
                            })}
                          </p>
                        ) : null;
                      if (
                        selectedPanel === 2 &&
                        chapter !== projectItem.chapterNumber &&
                        resourceBibleId
                      ) {
                        return (
                          <React.Fragment key={chapter}>
                            {divider}
                            <p className={SOURCE_TEXT_CLASS}>
                              <PericopeReferenceVerses
                                bibleId={resourceBibleId}
                                bookCode={projectItem.bookCode}
                                chapterNumber={chapter}
                                verses={chapterRefs}
                              />
                            </p>
                          </React.Fragment>
                        );
                      }
                      const context = contextChapters?.get(chapter);
                      const isCurrentChapter = chapter === projectItem.chapterNumber;
                      const sources = isCurrentChapter ? sourceVerses : context?.sourceVerses;
                      return (
                        <React.Fragment key={chapter}>
                          {divider}
                          <p className={SOURCE_TEXT_CLASS}>
                            {chapterRefs.map(ref => {
                              const content =
                                selectedPanel === 1
                                  ? sources?.find(v => v.verseNumber === ref.verseNumber)?.text
                                  : isCurrentChapter
                                    ? bibleVerseMap.get(ref.verseNumber)
                                    : undefined;
                              const loading =
                                selectedPanel === 1
                                  ? !isCurrentChapter && context?.sourceIsLoading
                                  : bibleContentLoading;
                              const failed =
                                selectedPanel === 1
                                  ? !isCurrentChapter && context?.sourceIsError
                                  : isCurrentChapter && bibleContentError;
                              return (
                                <React.Fragment key={`${chapter}:${ref.verseNumber}`}>
                                  <span
                                    className={`mr-1.5 font-sans font-bold ${isVerseSpeaking(chapter, ref.verseNumber) ? 'text-primary' : 'text-slate-900 dark:text-slate-100'}`}
                                  >
                                    {ref.verseNumber}
                                  </span>
                                  <PericopeText
                                    className={`mr-3 ${isVerseSpeaking(chapter, ref.verseNumber) ? 'bg-primary/30 rounded-sm' : ''}`}
                                    content={content}
                                    isError={!!failed}
                                    isLoading={!!loading}
                                    testId={
                                      isVerseSpeaking(chapter, ref.verseNumber)
                                        ? 'tts-active-verse'
                                        : undefined
                                    }
                                  />
                                </React.Fragment>
                              );
                            })}
                          </p>
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className='group/pericope-draft flex w-full flex-col space-y-2 px-6'>
                <div className='flex items-center justify-between gap-2'>
                  <h4 className='text-base font-bold text-slate-800 select-none dark:text-slate-200'>
                    {heading}
                  </h4>
                  <div className='flex h-6 shrink-0 items-center gap-2'>
                    {onOpenPericopeComments &&
                      (!canCommentOnChapter || chapters.some(canCommentOnChapter)) && (
                        <AddCommentButton
                          className='opacity-0 group-hover/pericope-draft:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'
                          testId={`pericope-${group.pericopeNumber}-add-comment`}
                          onClick={() =>
                            onOpenPericopeComments(
                              group.pericopeNumber,
                              groupVerses[0].verseNumber,
                              {
                                focusComposer: true,
                              }
                            )
                          }
                        />
                      )}
                    {(pericopeOpenCounts?.get(group.pericopeNumber) ?? 0) > 0 && (
                      <CommentIndicatorBadge
                        ariaLabel={t('comments.onReference', `Comments on ${heading}`, {
                          ref: heading,
                        })}
                        count={pericopeOpenCounts?.get(group.pericopeNumber) ?? 0}
                        tooltip={t('comments.onReference', `Comments on ${heading}`, {
                          ref: heading,
                        })}
                        variant='verse'
                        onClick={() =>
                          onOpenPericopeComments?.(group.pericopeNumber, groupVerses[0].verseNumber)
                        }
                      />
                    )}
                  </div>
                </div>
                {/*
                  The selected pericope paints no colour of its own, so it shows the page behind
                  it, as the selected verse's box does in Verse View (#648). The others keep the
                  box colour.
                */}
                <div
                  className={`w-full cursor-pointer space-y-1 rounded-[12px] border-2 p-5 transition-all ${
                    isGroupActive
                      ? 'border-primary'
                      : 'dark:bg-card dark:border-border border-[#cfd8e3] bg-[#f0f4f9]'
                  }`}
                  onClick={e => {
                    if (e.target === e.currentTarget) {
                      const isGroupAlreadyActive = groupVerses.some(
                        gv => gv.verseNumber === activeVerseId
                      );
                      if (!isGroupAlreadyActive) {
                        handleActiveVerseChange(groupVerses[0].verseNumber);
                      }
                    }
                  }}
                >
                  <PericopeTargetGroup
                    activeVerseId={activeVerseId}
                    adjacentVerseCounts={adjacentVerseCounts}
                    aiSuggestions={aiSuggestions}
                    caretRequest={caretRequest}
                    commentCountsByVerse={commentCountsByVerse}
                    contextChapters={contextChapters}
                    fullGroup={fullGroup}
                    globalNextUntouchedVerse={globalNextUntouchedVerse}
                    groupIndex={groupIndex}
                    groupVerses={groupVerses}
                    handleActiveVerseChange={handleActiveVerseChange}
                    handleKeyDown={handleKeyDown}
                    handleNextClick={handleNextClick}
                    handleNextPericopeClick={handleNextPericopeClick}
                    handleTextChange={handleTextChange}
                    handleTitleChange={handleTitleChange}
                    isAiActive={isAiActive}
                    isAiThresholdMet={isAiThresholdMet}
                    isTranslationComplete={isTranslationComplete}
                    pericopes={pericopes}
                    projectItem={projectItem}
                    readOnly={readOnly}
                    sourceVerses={sourceVerses}
                    suggestionStatus={suggestionStatus}
                    textareaRefs={textareaRefs}
                    verses={verses}
                    onOpenPericopeVerseBadge={onOpenPericopeVerseBadge}
                  />
                </div>
              </div>
            </div>
          );
        }
      )}
    </>
  );
};
