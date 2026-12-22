import React, { useLayoutEffect } from 'react';

import { useTranslation } from 'react-i18next';

import type { SuggestionStatus } from '@/features/bible/hooks/useAiSuggestions';
import type { PericopeBadgeInfo } from '@/features/comments/comments.types';
import { AddCommentButton } from '@/features/comments/components/AddCommentButton';
import { CommentIndicatorBadge } from '@/features/comments/components/CommentIndicatorBadge';
import {
  type SourceTtsPlaybackApi,
  SourceVerseControl,
  type TtsServedFormat,
  ttsServingWashClass,
  VERSE_CONTROL_REVEAL_CLASS,
} from '@/features/tts';
import { type Source, type TargetVerse } from '@/lib/types';
import { cn } from '@/lib/utils';

import { PericopeText } from './PericopeText';

import '../styles/source-fonts.css';

export interface OpenVerseCommentsOptions {
  focusComposer?: boolean;
  targetPericopeNumber?: string;
}

/**
 * Source-TTS wiring for the grid (source-tts §5.1). The drafting page owns the
 * playback state and the panel-aware text selection; this component only
 * renders per-row controls and marks the row that is speaking.
 *
 * `verseRefFor` keeps the queue's row identity a host decision (T3) — the grid
 * never invents the ref format.
 */
export interface DraftingGridVerseTts extends Pick<
  SourceTtsPlaybackApi,
  'activeVerseRef' | 'status' | 'aiMarkedKeys' | 'verseKey' | 'playVerse' | 'restartVerse'
> {
  verseRefFor: (verseNumber: number) => string;
  /**
   * Present only while a deployment is being verified — DraftingUI gates this
   * on a force-on override, so the wash is untouched for everyone else. See
   * `ttsServingWashClass`.
   */
  servingFor?: (verseRef: string) => TtsServedFormat | undefined;
}

interface DraftingTargetColumnProps {
  verseNumber: number;
  readOnly: boolean;
  activeVerseId: number;
  verses: TargetVerse[];
  effectiveRevealedVerses: Set<number>;
  textareaRefs: React.MutableRefObject<Record<number, HTMLTextAreaElement | null>>;
  handleTextChange: (verseNumber: number, text: string) => void;
  handleActiveVerseChange: (verseNumber: number) => void;
  handleKeyDown: (e: React.KeyboardEvent) => void;
  aiSuggestions: Record<number, string>;
  isAiThresholdMet: boolean;
  isAiActive: boolean;
  suggestionStatus: SuggestionStatus;
  verseCommentCount?: number;
  pericopeStartComment?: PericopeBadgeInfo;
  canAddComment?: boolean;
  onOpenVerseComments?: (verseNumber: number, options?: OpenVerseCommentsOptions) => void;
}

export const DraftingTargetColumn: React.FC<DraftingTargetColumnProps> = ({
  verseNumber,
  readOnly,
  activeVerseId,
  verses,
  effectiveRevealedVerses,
  textareaRefs,
  handleTextChange,
  handleActiveVerseChange,
  handleKeyDown,
  aiSuggestions,
  isAiThresholdMet,
  isAiActive,
  suggestionStatus,
  verseCommentCount = 0,
  pericopeStartComment,
  canAddComment = true,
  onOpenVerseComments,
}) => {
  const isActive = !readOnly && activeVerseId === verseNumber;
  const currentTargetVerse = verses.find(v => v.verseNumber === verseNumber);
  const shouldShowTarget = readOnly || isActive || effectiveRevealedVerses.has(verseNumber);
  const { t } = useTranslation();

  const isAiActiveNoSuggestion =
    isActive &&
    isAiActive &&
    isAiThresholdMet &&
    !aiSuggestions[verseNumber] &&
    !currentTargetVerse?.content.trim();

  const commentControls = onOpenVerseComments &&
    (canAddComment || verseCommentCount > 0 || pericopeStartComment) && (
      <div className='col-start-2 row-start-1 ml-auto flex shrink-0 items-center gap-2 @max-[16rem]:col-start-1'>
        {canAddComment && (
          <AddCommentButton
            className='opacity-0 group-hover/draft:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'
            testId={`verse-${verseNumber}-add-comment`}
            onClick={() => onOpenVerseComments(verseNumber, { focusComposer: true })}
          />
        )}
        {pericopeStartComment && pericopeStartComment.count > 0 && (
          <CommentIndicatorBadge
            count={pericopeStartComment.count}
            tooltip={pericopeStartComment.tooltip}
            variant='pericope'
            onClick={() =>
              onOpenVerseComments(verseNumber, {
                focusComposer: false,
                targetPericopeNumber: pericopeStartComment.pericopeNumber,
              })
            }
          />
        )}
        {verseCommentCount > 0 && (
          <CommentIndicatorBadge
            ariaLabel={t('comments.onVerse', `Comments on verse ${verseNumber}`, {
              verse: verseNumber,
            })}
            count={verseCommentCount}
            variant='verse'
            onClick={() => onOpenVerseComments(verseNumber, { focusComposer: false })}
          />
        )}
      </div>
    );

  if (!shouldShowTarget) {
    return (
      <div
        className={cn(
          'group/draft min-w-0 px-9 pt-2',
          commentControls ? 'flex items-start' : 'hidden'
        )}
      >
        {commentControls}
      </div>
    );
  }

  return (
    <div className='group/draft @container flex min-w-0 px-6'>
      <div
        className={cn(
          'min-w-0 flex-1 rounded-lg border-2 pl-4 shadow-sm',
          readOnly ? 'py-3' : 'py-1 transition-all',
          isActive && 'border-primary',
          (readOnly || (!isActive && currentTargetVerse?.content.trim())) && 'bg-card',
          commentControls
            ? 'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 pr-2.5 @max-[16rem]:grid-cols-1'
            : 'pr-4'
        )}
        onClick={() => handleActiveVerseChange(verseNumber)}
      >
        {readOnly ? (
          <p className='target-scripture min-h-12 min-w-0 leading-snug'>
            {currentTargetVerse?.content ?? ''}
          </p>
        ) : (
          <>
            <textarea
              ref={el => {
                textareaRefs.current[verseNumber] = el;
              }}
              aria-label={`Translation for verse ${verseNumber}`}
              autoCapitalize='sentences'
              autoCorrect='on'
              className='target-scripture w-full resize-none border-none bg-transparent text-base leading-snug outline-none placeholder:font-sans'
              placeholder={
                isAiActiveNoSuggestion && suggestionStatus === 'generating'
                  ? t('generatingAiSuggestion', 'Generating...')
                  : t('enterTranslation', 'Enter translation...')
              }
              spellCheck={true}
              value={currentTargetVerse?.content ?? ''}
              onChange={e => handleTextChange(verseNumber, e.target.value)}
              onFocus={() => handleActiveVerseChange(verseNumber)}
              onKeyDown={handleKeyDown}
            />
            {isAiActiveNoSuggestion &&
              (() => {
                switch (suggestionStatus) {
                  case 'error':
                    return (
                      <p className='text-destructive col-span-full pb-1 text-sm font-medium'>
                        {t('aiTranslationNotAvailable', 'AI translation not available.')}
                      </p>
                    );
                  case 'unavailable':
                    return (
                      <p className='text-destructive col-span-full pb-1 text-sm font-medium'>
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
          </>
        )}
        {commentControls}
      </div>
    </div>
  );
};

interface DraftingGridVerseProps {
  sourceVerses: Source[];
  verses: TargetVerse[];
  activeVerseId: number;
  readOnly: boolean;
  selectedPanel: 1 | 2;
  bibleVerseMap: Map<number, string>;
  bibleContentLoading: boolean;
  bibleContentError: boolean;
  effectiveRevealedVerses: Set<number>;
  textareaRefs: React.MutableRefObject<Record<number, HTMLTextAreaElement | null>>;
  verseRefs: React.MutableRefObject<Record<number, HTMLDivElement | null>>;
  onLayoutChange: () => void;
  getPericopeStyle: (verseNumber: number, isActive: boolean, baseClass: string) => string;
  handleTextChange: (verseNumber: number, text: string) => void;
  handleActiveVerseChange: (verseNumber: number) => void;
  handleKeyDown: (e: React.KeyboardEvent) => void;
  aiSuggestions: Record<number, string>;
  isAiThresholdMet: boolean;
  isAiActive: boolean;
  suggestionStatus: SuggestionStatus;
  /** Absent when the source-TTS feature is off — the grid renders as before. */
  tts?: DraftingGridVerseTts;
  commentCountsByVerse?: Partial<Record<string, number>>;
  pericopeStartComments?: Map<number, PericopeBadgeInfo>;
  canAddComment?: boolean;
  onOpenVerseComments?: (verseNumber: number, options?: OpenVerseCommentsOptions) => void;
}

export const DraftingGridVerse: React.FC<DraftingGridVerseProps> = ({
  sourceVerses,
  verses,
  activeVerseId,
  readOnly,
  selectedPanel,
  bibleVerseMap,
  bibleContentLoading,
  bibleContentError,
  effectiveRevealedVerses,
  textareaRefs,
  verseRefs,
  onLayoutChange,
  getPericopeStyle,
  handleTextChange,
  handleActiveVerseChange,
  handleKeyDown,
  aiSuggestions,
  isAiThresholdMet,
  isAiActive,
  suggestionStatus,
  tts,
  commentCountsByVerse,
  pericopeStartComments,
  canAddComment = true,
  onOpenVerseComments,
}) => {
  useLayoutEffect(() => {
    if (readOnly) return;
    // Pericope loading/error/empty states can mount these rows without changing displayMode.
    onLayoutChange();
    if (typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(onLayoutChange);
    });
    // A change above the last revealed row also moves its bottom edge.
    sourceVerses.forEach(verse => {
      const row = verseRefs.current[verse.verseNumber];
      if (row) observer.observe(row);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [readOnly, sourceVerses, verseRefs, onLayoutChange]);

  return (
    <>
      {sourceVerses.map(verse => {
        const isActive = !readOnly && activeVerseId === verse.verseNumber;
        const ttsVerseRef = tts?.verseRefFor(verse.verseNumber);
        const isSpeaking = tts !== undefined && ttsVerseRef === tts.activeVerseRef;
        // Only the row being read has an answer worth showing.
        const ttsServed = isSpeaking ? tts.servingFor?.(ttsVerseRef) : undefined;
        return (
          <div
            key={verse.verseNumber}
            ref={el => {
              verseRefs.current[verse.verseNumber] = el;
            }}
            // The playback marker is a LEFT RAIL plus a wash, chosen so it
            // cannot be confused with the two highlights already on this page:
            // the active editor's `border-primary` box (target column) and the
            // repeated-word check's inline red text. The transparent rail on
            // every other row keeps the grid from shifting as playback moves.
            className={`grid items-start border-l-4 py-4 ${
              isSpeaking
                ? (ttsServingWashClass(ttsServed) ?? 'border-l-primary bg-primary/5')
                : 'border-l-transparent'
            }`}
            data-testid={isSpeaking ? 'tts-active-row' : undefined}
            data-tts-served={isSpeaking ? ttsServed : undefined}
            data-verse-number={verse.verseNumber}
            style={{ gridTemplateColumns: '2rem 1fr 1fr' }}
          >
            <div className='flex w-8 items-start px-4'>
              <span className='text-lg font-medium'>{verse.verseNumber}</span>
            </div>
            <div className='group/audio relative flex min-w-0 flex-col px-6'>
              {selectedPanel === 1 ? (
                <div className={getPericopeStyle(verse.verseNumber, isActive, 'bg-card')}>
                  <p className='source-scripture min-h-12 leading-relaxed'>{verse.text}</p>
                </div>
              ) : (
                <div className={getPericopeStyle(verse.verseNumber, false, 'bg-muted')}>
                  <p className='source-scripture min-h-12 leading-relaxed'>
                    <PericopeText
                      content={bibleVerseMap.get(verse.verseNumber)}
                      isError={bibleContentError}
                      isLoading={bibleContentLoading}
                    />
                  </p>
                </div>
              )}
              {tts !== undefined && ttsVerseRef !== undefined && (
                // Never conditionally mount on hover: tab focus must reveal it too.
                <div className={VERSE_CONTROL_REVEAL_CLASS}>
                  <SourceVerseControl playback={tts} verseRef={ttsVerseRef} />
                </div>
              )}
            </div>
            <DraftingTargetColumn
              activeVerseId={activeVerseId}
              aiSuggestions={aiSuggestions}
              canAddComment={canAddComment}
              effectiveRevealedVerses={effectiveRevealedVerses}
              handleActiveVerseChange={handleActiveVerseChange}
              handleKeyDown={handleKeyDown}
              handleTextChange={handleTextChange}
              isAiActive={isAiActive}
              isAiThresholdMet={isAiThresholdMet}
              pericopeStartComment={pericopeStartComments?.get(verse.verseNumber)}
              readOnly={readOnly}
              suggestionStatus={suggestionStatus}
              textareaRefs={textareaRefs}
              verseCommentCount={commentCountsByVerse?.[String(verse.verseNumber)]}
              verseNumber={verse.verseNumber}
              verses={verses}
              onOpenVerseComments={onOpenVerseComments}
            />
          </div>
        );
      })}
    </>
  );
};
