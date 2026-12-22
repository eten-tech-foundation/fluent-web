import React, { useCallback, useMemo } from 'react';

import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import type { SuggestionStatus } from '@/features/bible/hooks/useAiSuggestions';
import type { ActiveVerseChangeHandler } from '@/features/bible/hooks/useDrafting';
import {
  canSetPericopeTitle,
  getPericopeTitle,
  restorePericopeTitle,
  withoutPericopeTitle,
} from '@/features/bible/lib/pericope-title';
import { PericopeEditor } from '@/features/rte/components/PericopeEditor';
import { paragraphOpenBefore, type PericopeVerseText } from '@/features/rte/lib/pericope-usj';
import type { VerseCaretRequest } from '@/features/rte/lib/verse-caret';
import { type Source, type TargetVerse, type VerseMarkers } from '@/lib/types';

interface PericopeRteGroupProps {
  hasTitle?: boolean;
  beforeContent?: React.ReactNode;
  afterContent?: React.ReactNode;
  groupVerses: Source[];
  verses: TargetVerse[];
  /** Identifies the chapter being drafted, so the editor reloads when the assignment changes. */
  chapterAssignmentId: number;
  bookCode: string;
  chapterNumber: number;
  activeVerseId: number;
  readOnly: boolean;
  /** Whether a pericope follows this one in the chapter, i.e. whether there is anywhere to go. */
  hasNextPericope: boolean;
  isTranslationComplete: boolean;
  handleTextChange: (verseNumber: number, text: string, markers?: VerseMarkers | null) => void;
  handleActiveVerseChange: ActiveVerseChangeHandler;
  handleNextPericopeClick: () => Promise<void>;
  /** Next Pericope's request for the caret in the first verse it moved to (#479). */
  caretRequest?: VerseCaretRequest | null;
  aiSuggestions: Record<number, string>;
  isAiThresholdMet: boolean;
  isAiActive: boolean;
  suggestionStatus: SuggestionStatus;
  commentCountsByVerse?: Partial<Record<string, number>>;
  onSelectVerseBadge?: (verseNumber: number) => void;
}

/**
 * One pericope as a single rich text editing surface (#314), replacing the column of per-verse
 * textareas in `TargetVersesGroup`.
 *
 * The per-verse affordances the drafting flow relies on move below the editor, since there are no
 * longer verse rows to hang them on: the AI suggestion notice follows the verse the cursor is in,
 * and the "Next Verse" button becomes a "Next Pericope" button at the bottom of the surface
 * (chadw-eten on #400). Enter is left to the editor as a paragraph break and advances nothing.
 */
export const PericopeRteGroup: React.FC<PericopeRteGroupProps> = ({
  hasTitle = false,
  beforeContent,
  afterContent,
  groupVerses,
  verses,
  chapterAssignmentId,
  bookCode,
  chapterNumber,
  activeVerseId,
  readOnly,
  hasNextPericope,
  isTranslationComplete,
  handleTextChange,
  handleActiveVerseChange,
  handleNextPericopeClick,
  caretRequest,
  aiSuggestions,
  isAiThresholdMet,
  isAiActive,
  suggestionStatus,
  commentCountsByVerse,
  onSelectVerseBadge,
}) => {
  const { t } = useTranslation();

  const editorVerses = useMemo<PericopeVerseText[]>(
    () =>
      groupVerses.map(source => {
        const target = verses.find(candidate => candidate.verseNumber === source.verseNumber);
        return {
          verseNumber: source.verseNumber,
          text: target?.content ?? '',
          markers:
            hasTitle && source.verseNumber === groupVerses[0]?.verseNumber
              ? withoutPericopeTitle(target?.markers)
              : (target?.markers ?? null),
        };
      }),
    [groupVerses, verses, hasTitle]
  );

  // Reload only when the pericope's identity changes, not on every keystroke: the editor owns the
  // document while it is focused. The assignment is part of that identity — chapter 1 verses 1-2
  // exist in every book, so without it a different book could reuse the loaded document.
  const contentKey = useMemo(
    () =>
      `${chapterAssignmentId}/${chapterNumber}:${groupVerses.map(v => v.verseNumber).join(',')}`,
    [chapterAssignmentId, chapterNumber, groupVerses]
  );

  // Each pericope is a document of its own. When its first verse doesn't open a paragraph, it
  // continues the one the chapter has open there, so Chapter and Pericope View agree (#530). Only
  // the verses before the pericope count: an edit inside it must not change this.
  const continuedParagraph = useMemo(() => {
    const first = groupVerses.at(0)?.verseNumber;
    if (first === undefined) return undefined;
    return paragraphOpenBefore(
      verses.map(verse => ({
        verseNumber: verse.verseNumber,
        text: verse.content,
        markers: verse.markers ?? null,
      })),
      first
    );
  }, [groupVerses, verses]);

  const titleVerseNumber = groupVerses[0]?.verseNumber;
  const hiddenTitle = hasTitle
    ? getPericopeTitle(verses.find(verse => verse.verseNumber === titleVerseNumber)?.markers)
    : undefined;
  const reservedHeadingSlots =
    hiddenTitle && groupVerses.length > 0 ? { [titleVerseNumber]: 1 } : undefined;

  const handleVersesChange = useCallback(
    (changed: PericopeVerseText[]) => {
      changed.forEach(verse => {
        handleTextChange(
          verse.verseNumber,
          verse.text,
          hasTitle && verse.verseNumber === groupVerses[0]?.verseNumber
            ? restorePericopeTitle(
                verse.markers,
                verses.find(target => target.verseNumber === verse.verseNumber)?.markers
              )
            : verse.markers
        );
      });
    },
    [handleTextChange, hasTitle, groupVerses, verses]
  );

  const isGroupActive = groupVerses.some(gv => gv.verseNumber === activeVerseId);

  // A click in the text of a pericope that isn't the active one makes it active, as a click on its
  // source does (#479). It waits for the click rather than the focus: making a pericope active
  // scrolls the page, which would move the words under a drag that is selecting them. Focus from
  // the keyboard has no drag under it, so Tab into a pericope makes it active the same way (#624).
  // Inside the active pericope a click changes nothing, so the page doesn't jump with every click.
  const handleVerseClick = useCallback(
    (verseNumber: number | undefined) => {
      if (readOnly) {
        if (
          onSelectVerseBadge &&
          groupVerses.some(v => v.verseNumber === verseNumber) &&
          verseNumber !== undefined
        )
          handleActiveVerseChange(verseNumber, { scroll: false });
        return;
      }
      if (isGroupActive) return;
      const clicked = groupVerses.find(gv => gv.verseNumber === verseNumber) ?? groupVerses.at(0);
      if (clicked) handleActiveVerseChange(clicked.verseNumber);
    },
    [readOnly, isGroupActive, groupVerses, handleActiveVerseChange, onSelectVerseBadge]
  );

  // Inside the active pericope the active verse follows the caret, so the resource panel shows the
  // verse being drafted (#624), as in Chapter View. The page stays where it is: the caret is
  // already in view. A caret landing in another box is left to the click above.
  const handleCaretVerseChange = useCallback(
    (verseNumber: number) => {
      if (readOnly || !isGroupActive || verseNumber === activeVerseId) return;
      if (!groupVerses.some(gv => gv.verseNumber === verseNumber)) return;
      handleActiveVerseChange(verseNumber, { scroll: false });
    },
    [readOnly, isGroupActive, activeVerseId, groupVerses, handleActiveVerseChange]
  );

  const isPericopeDrafted = groupVerses.every(gv =>
    verses.find(tv => tv.verseNumber === gv.verseNumber)?.content.trim()
  );
  const hasPendingTitle =
    !isPericopeDrafted &&
    hasTitle &&
    canSetPericopeTitle(
      verses.find(verse => verse.verseNumber === groupVerses[0]?.verseNumber)?.markers
    ) &&
    !getPericopeTitle(
      verses.find(verse => verse.verseNumber === groupVerses[0]?.verseNumber)?.markers
    );
  const hasPendingSuggestion =
    hasPendingTitle ||
    groupVerses.some(
      verse =>
        !aiSuggestions[verse.verseNumber] &&
        !verses.find(target => target.verseNumber === verse.verseNumber)?.content.trim()
    );

  const showNextPericopeButton =
    !readOnly && isGroupActive && !isTranslationComplete && hasNextPericope;

  const aiNotice =
    !readOnly && isGroupActive && isAiActive && isAiThresholdMet && hasPendingSuggestion
      ? suggestionStatus
      : undefined;

  return (
    <div className='flex w-full flex-col gap-2'>
      {beforeContent}
      <PericopeEditor
        bookCode={bookCode}
        caretRequest={caretRequest}
        chapterNumber={chapterNumber}
        commentCountsByVerse={commentCountsByVerse}
        contentKey={contentKey}
        continuedParagraph={continuedParagraph}
        readOnly={readOnly}
        reservedHeadingSlots={reservedHeadingSlots}
        verses={editorVerses}
        onActiveVerseChange={handleCaretVerseChange}
        onKeyboardFocus={handleVerseClick}
        onSelectVerseBadge={onSelectVerseBadge}
        onVerseClick={handleVerseClick}
        onVersesChange={handleVersesChange}
      />
      {afterContent}

      {/*
        The textarea path says this in the empty verse's placeholder. The editor holds a document
        rather than an input, so there is no placeholder to borrow and the wait would otherwise
        read as an empty verse nothing is coming for (#400 review).
      */}
      {aiNotice === 'generating' && (
        <p className='text-muted-foreground text-sm'>
          {t('generatingAiSuggestion', 'Generating...')}
        </p>
      )}

      {aiNotice === 'error' && (
        <p className='text-destructive text-sm font-medium'>
          {t('aiTranslationNotAvailable', 'AI translation not available.')}
        </p>
      )}
      {aiNotice === 'unavailable' && (
        <p className='text-destructive text-sm font-medium'>
          {t(
            'aiTranslationNotYetReady',
            'AI translation not yet ready. Please refresh the page to view the AI translation.'
          )}
        </p>
      )}

      {showNextPericopeButton && (
        <div className='flex justify-end'>
          <Button
            className='bg-primary hover:bg-primary-hover flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[10px] font-semibold text-white shadow-xs transition-all'
            disabled={!isPericopeDrafted}
            onClick={handleNextPericopeClick}
          >
            {t('nextPericope', 'Next Pericope')}
          </Button>
        </div>
      )}
    </div>
  );
};
