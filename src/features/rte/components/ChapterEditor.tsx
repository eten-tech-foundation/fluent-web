import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';

import { Editorial } from '@eten-tech-foundation/platform-editor';

import type { PericopeBadgeInfo } from '@/features/comments/comments.types';

import { useEmptyHeadingKeys } from '../hooks/useEmptyHeadingKeys';
import { useForwardTextDeletion } from '../hooks/useForwardTextDeletion';
import { useHeadingEnter } from '../hooks/useHeadingEnter';
import { useNativeRtlSelection } from '../hooks/useNativeRtlSelection';
import { useProtectedVerseMarkers } from '../hooks/useProtectedVerseMarkers';
import { useRepeatedWordTracking } from '../hooks/useRepeatedWordTracking';
import { useVerseNumberCaret } from '../hooks/useVerseNumberCaret';
import { useVerseNumberKeys } from '../hooks/useVerseNumberKeys';
import { verseNumberFromEvent } from '../lib/active-verse';
import { PARAGRAPH_MARKER } from '../lib/block-types';
import { handleEditorPaste } from '../lib/editor-clipboard';
import { EDITABLE_EDITOR_SELECTOR, EDITOR_SELECTOR } from '../lib/editor-dom';
import { useEditorShortcuts } from '../lib/editor-shortcuts';
import { formatHeadingLevel, removeHeading, selectionSpansBlocks } from '../lib/format-heading';
import {
  headingErrorIn,
  isHeadingMarker,
  MAX_HEADINGS_PER_VERSE,
  type HeadingError,
} from '../lib/heading-markers';
import { insertParagraph } from '../lib/insert-paragraph';
import {
  changedVerses,
  pericopeVersesToUsj,
  usjToPericopeVerses,
  type PericopeVerseText,
} from '../lib/pericope-usj';
import {
  handleRepeatedWordContextMenu,
  type RepeatedWordMenuOpener,
} from '../lib/repeated-word-fixes';
import { scopeBlockFormatToVerse } from '../lib/scoped-block-format';
import {
  formatVerseBlock,
  insertSectionHeading,
  paragraphBeforePoetryLine,
} from '../lib/structural-edits';
import { blockIndex } from '../lib/usj-path';
import { placeCaretAtVerseEnd } from '../lib/verse-caret';
import { verseAtCaret } from '../lib/verse-numbers';

import { ActiveVerseOutline } from './ActiveVerseOutline';
import { DraftCommentBadges } from './DraftCommentBadges';
import { FormatBar } from './FormatBar';
import { HeadingValidationMessage } from './HeadingValidationMessage';
import { RepeatedWordContextMenu } from './RepeatedWordContextMenu';
import { RepeatedWordUnderlines } from './RepeatedWordUnderlines';
import { SectionHeadingDialog } from './SectionHeadingDialog';

import '../styles/usj-nodes.css';
import '../styles/fonts.css';
import '../styles/editor.css';
import '../styles/editor-shared.css';
import '../styles/chapter-editor.css';

import type {
  EditorRef,
  SelectionRange,
  StateChangeSnapshot,
} from '@eten-tech-foundation/platform-editor';
import type { Usj } from '@eten-tech-foundation/scripture-utilities';
import type { SerializedVerseRef } from '@sillsdev/scripture';

export interface ChapterEditorProps {
  /** Every verse of the chapter, in order. */
  verses: PericopeVerseText[];
  chapterNumber: number;
  targetLanguage: string;
  bookCode?: string;
  readOnly?: boolean;
  /** Reloads the editor from `verses` when this changes, e.g. on chapter navigation. */
  contentKey: string;
  /** Called with only the verses whose text or paragraph markers changed. */
  onVersesChange: (changed: PericopeVerseText[]) => void;
  /** The verse the cursor is in, for the drafting surface's active-verse tracking. */
  onActiveVerseChange?: (verseNumber: number) => void;
  /**
   * Places the editor in its parent's layout, replacing the default of filling the container.
   * The root always has two children, the header row and the body row, so Chapter view can lay
   * them on its own grid rows (CSS subgrid) next to the source column.
   */
  className?: string;
  /** Frames the body row (format errors and the scrolling text), e.g. its half of an outline. */
  bodyClassName?: string;
  commentCountsByVerse?: Partial<Record<string, number>>;
  pericopeStartComments?: Map<number, PericopeBadgeInfo>;
  externalVerseSelection?: { verseNumber: number; seq: number } | null;
  canAddComment?: boolean;
  onOpenVerseComments?: (
    verseNumber: number,
    options?: { focusComposer?: boolean; targetPericopeNumber?: string }
  ) => void;
}

/**
 * The whole chapter as one continuous editing surface (#397).
 *
 * Deliberately the same document pipeline as the pericope view: one editor, the chapter's verses
 * instead of a pericope's. The requirement that all three views read and write the same data is
 * met by construction rather than by keeping two conversions in step. The wrapper contract is the
 * same one `PericopeEditor` keeps, down to the AI suggestion path, for the same reason.
 *
 * What is new here is the format bar, and that the pane scrolls on its own — chapter view drops
 * the paired-row layout the other views scroll inside, so the source and target scrollbars are
 * independent (the drift that layout used to hide is answered by the two panes being separate
 * documents, not by pretending they line up).
 */
export function ChapterEditor({
  verses,
  chapterNumber,
  targetLanguage,
  bookCode,
  readOnly = false,
  contentKey,
  onVersesChange,
  onActiveVerseChange,
  className = 'flex h-full flex-col',
  bodyClassName = '',
  commentCountsByVerse,
  pericopeStartComments,
  externalVerseSelection,
  canAddComment = true,
  onOpenVerseComments,
}: ChapterEditorProps) {
  const editorRef = useRef<EditorRef | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Marker protection must register first so a blocked deletion never reaches the forward-delete fix.
  useProtectedVerseMarkers(containerRef);
  useNativeRtlSelection(containerRef, readOnly);
  useForwardTextDeletion(containerRef, editorRef, readOnly);
  useVerseNumberCaret(containerRef, readOnly);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [readOnlySelectedVerse, setReadOnlySelectedVerse] = useState<number | undefined>();
  const headingSelectionRef = useRef<SelectionRange | undefined>(undefined);
  const loadedKeyRef = useRef(contentKey);
  /**
   * What the editor's own document holds, to diff each commit against — kept in *document space*
   * (the rows re-derived from the document we built), never the raw props. The document makes a
   * legacy verse's opening paragraph explicit, so diffing raw rows against a derived commit would
   * report that upgrade as an edit on every mount.
   *
   * Built here rather than in an effect: the editor commits the document it was mounted with, and
   * a child's effects run before its parent's, so an effect would leave the first commit to be
   * diffed against nothing. The AI fill below reads this too, and it has the same problem.
   */
  const knownVersesRef = useRef<PericopeVerseText[]>(
    usjToPericopeVerses(pericopeVersesToUsj(verses, chapterNumber, bookCode))
  );
  const repeatedWords = useRepeatedWordTracking(knownVersesRef.current);
  const trackRepeatedWords = repeatedWords.track;
  /** USJ we pushed in ourselves; the editor echoes it straight back and that is not an edit. */
  const suppressedJsonRef = useRef('');
  const [blockMarker, setBlockMarker] = useState<string | undefined>();
  const [headingError, setHeadingError] = useState<HeadingError>(null);
  const [pendingHeading, setPendingHeading] = useState<{
    verseNumber: number;
    marker: string;
  } | null>(null);

  useEffect(() => {
    headingSelectionRef.current = undefined;
    setPendingHeading(null);
  }, [contentKey, readOnly]);

  const initialUsj = useMemo(
    () => pericopeVersesToUsj(verses, chapterNumber, bookCode),
    // Keyed on the chapter's identity, not `verses`: a new object every keystroke would be a new
    // document for the editor to fight the cursor over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contentKey]
  );

  const loadIntoEditor = useCallback(
    (next: PericopeVerseText[]) => {
      setHeadingError(null);
      const usj = pericopeVersesToUsj(next, chapterNumber, bookCode);
      knownVersesRef.current = usjToPericopeVerses(usj);
      trackRepeatedWords(knownVersesRef.current);
      suppressedJsonRef.current = JSON.stringify(usj);
      editorRef.current?.setUsj(usj);
      return usj;
    },
    [bookCode, chapterNumber, trackRepeatedWords]
  );

  // Text the parent wrote that the editor never held: the drafting surface fills an empty verse
  // with its AI suggestion. It has to reach the document, or the translator never sees it and the
  // next commit reports the verse as emptied and writes the suggestion away. Verses the editor
  // already has text in are left alone, since that text is what the translator is looking at.
  useEffect(() => {
    if (contentKey !== loadedKeyRef.current || headingError) return;

    const known = knownVersesRef.current;
    const merged = known.map(verse => {
      if (verse.text !== '') return verse;
      const incoming = verses.find(candidate => candidate.verseNumber === verse.verseNumber);
      return incoming && incoming.text !== '' ? { ...verse, text: incoming.text } : verse;
    });

    // Untouched entries come back by reference, so identity is the whole test.
    if (merged.some((verse, index) => verse !== known[index])) loadIntoEditor(merged);
  }, [contentKey, headingError, loadIntoEditor, verses]);

  useEffect(() => {
    if (contentKey === loadedKeyRef.current) return;
    loadedKeyRef.current = contentKey;
    loadIntoEditor(verses);
  }, [contentKey, loadIntoEditor, verses]);

  const handleUsjChange = useCallback(
    (usj: Usj) => {
      const json = JSON.stringify(usj);
      if (json === suppressedJsonRef.current) return;
      suppressedJsonRef.current = json;

      const derived = usjToPericopeVerses(usj);
      // First, as the editor commits, ahead of the DOM observers that redraw the underlines, so
      // they are placed for the text about to show. It never throws, so it can't hold up the save.
      trackRepeatedWords(derived);
      const error = headingErrorIn(derived);
      setHeadingError(error);
      if (error) return;
      const changed = changedVerses(knownVersesRef.current, derived);
      if (changed.length === 0) return;

      knownVersesRef.current = knownVersesRef.current.map(verse => {
        const update = changed.find(c => c.verseNumber === verse.verseNumber);
        return update ? { ...verse, text: update.text, markers: update.markers } : verse;
      });
      onVersesChange(changed);
    },
    [onVersesChange, trackRepeatedWords]
  );

  const activeVerseRef = useRef<number | undefined>(undefined);
  const [activeVerse, setActiveVerse] = useState<number | undefined>();
  /**
   * The editor's ScriptureReferencePlugin only mounts when `scrRef` is passed alongside
   * `onScrRefChange` — a callback alone is never called. Held as state so the pair forms the
   * controlled loop the editor expects (its plugin compares by value, so echoing the reported
   * ref back does not move the cursor).
   */
  const [scrRef, setScrRef] = useState<SerializedVerseRef>(() => ({
    book: bookCode ?? '',
    chapterNum: chapterNumber,
    verseNum: 1,
  }));

  useEffect(() => {
    activeVerseRef.current = undefined;
    setActiveVerse(undefined);
    setReadOnlySelectedVerse(undefined);
    setScrRef({ book: bookCode ?? '', chapterNum: chapterNumber, verseNum: 1 });
  }, [bookCode, chapterNumber, contentKey]);

  const trackActiveVerse = useCallback(
    (verseNumber: number | undefined) => {
      if (activeVerseRef.current === verseNumber) return;
      activeVerseRef.current = verseNumber;
      setActiveVerse(verseNumber);
      if (verseNumber !== undefined) onActiveVerseChange?.(verseNumber);
    },
    [onActiveVerseChange]
  );

  const selectVerseOnSurface = useCallback(
    (verseNumber: number) => {
      if (readOnly) {
        setReadOnlySelectedVerse(verseNumber);
      } else {
        const root = surfaceRef.current?.querySelector<HTMLElement>(EDITABLE_EDITOR_SELECTOR);
        if (root) {
          placeCaretAtVerseEnd(root, verseNumber);
        }
      }
      trackActiveVerse(verseNumber);
    },
    [readOnly, trackActiveVerse]
  );

  const lastSelection = useRef<typeof externalVerseSelection>(null);
  useEffect(() => {
    if (!externalVerseSelection || lastSelection.current === externalVerseSelection) return;
    lastSelection.current = externalVerseSelection;
    selectVerseOnSurface(externalVerseSelection.verseNumber);
    const marker = surfaceRef.current?.querySelector<HTMLElement>(
      `[data-marker="v"][data-number="${externalVerseSelection.verseNumber}"]`
    );
    if (marker && typeof marker.scrollIntoView === 'function')
      marker.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [externalVerseSelection, selectVerseOnSurface]);

  const handleScrRefChange = useCallback(
    (nextRef: SerializedVerseRef) => {
      setScrRef(nextRef);
      if (nextRef.verseNum > 0) trackActiveVerse(nextRef.verseNum);
    },
    [trackActiveVerse]
  );

  const handleStateChange = useCallback((snapshot: StateChangeSnapshot) => {
    setBlockMarker(snapshot.blockMarker);
  }, []);

  // The editor reports no block while its caret sits between two blocks, on the editor root, so
  // the bar would go on showing the last one: a heading that Delete just took away (#625 QA). No
  // caret in the editor at all, as while the bar's own buttons are used, leaves the block as is.
  const handleSelectionChange = useCallback((selection: SelectionRange | undefined) => {
    if (selection && blockIndex(selection.start.jsonPath) === undefined) setBlockMarker(undefined);
  }, []);

  const handleFormat = useCallback(
    (marker: string) => {
      const editor = editorRef.current;
      if (!editor || readOnly || headingError) return;
      if (selectionSpansBlocks(editor.getSelection())) return;
      // Headings own their text, so changing their level must never scope to the preceding
      // scripture reference. Body formats would fold those words into a verse on save.
      if (isHeadingMarker(blockMarker)) {
        if (isHeadingMarker(marker)) {
          const selection = formatHeadingLevel(editor, marker);
          if (selection) {
            setBlockMarker(marker);
          }
        }
        return;
      }
      if (isHeadingMarker(marker)) {
        const verseNumber = activeVerseRef.current;
        const verse = knownVersesRef.current.find(row => row.verseNumber === verseNumber);
        if (verse && (verse.markers?.headings?.length ?? 0) < MAX_HEADINGS_PER_VERSE) {
          setPendingHeading({ verseNumber: verse.verseNumber, marker });
        }
        return;
      }
      // A fresh chapter is one paragraph holding every verse, and the editor's own block
      // formatting restyles the whole block — one click would turn 31 verses into poetry (#427).
      // When the active verse's paragraph spans further than itself, the format is scoped to that
      // verse by inserting paragraph boundaries in one local history transaction. The outline's
      // verse follows the DOM selection, which a click in the source column takes away while the
      // editor keeps its caret; the verse then comes from that caret, so the click still formats
      // one verse and not the whole paragraph.
      const activeVerse = activeVerseRef.current ?? verseAtCaret(editor);
      // On a Poetry line, Paragraph starts a paragraph at the verse and keeps the line (#530).
      if (
        marker === PARAGRAPH_MARKER &&
        activeVerse !== undefined &&
        paragraphBeforePoetryLine(editor, activeVerse)
      )
        return;
      const scoped =
        activeVerse === undefined
          ? null
          : scopeBlockFormatToVerse(knownVersesRef.current, activeVerse, marker);
      if (scoped && activeVerse !== undefined) {
        formatVerseBlock(editor, activeVerse, marker);
      } else {
        editor.formatPara(marker);
      }
      // The editor reports the new block through onStateChange, but only once it has committed;
      // reflecting it now keeps the bar from lagging a click behind. Only where there was a block
      // to act on, though: with no cursor `formatPara` has nothing to format, and a bar that
      // claimed otherwise would keep claiming it until the next selection change.
      setBlockMarker(current => (current === undefined ? current : marker));
    },
    [blockMarker, readOnly, headingError]
  );

  const addHeading = (text: string) => {
    const editor = editorRef.current;
    if (!editor || !pendingHeading || readOnly || headingError) return;
    const { verseNumber, marker } = pendingHeading;
    headingSelectionRef.current = insertSectionHeading(editor, verseNumber, marker, text);
    setPendingHeading(null);
  };

  const restoreHeadingFocus = (event: Event) => {
    const selection = headingSelectionRef.current;
    headingSelectionRef.current = undefined;
    const editor = editorRef.current;
    if (!selection || !editor) return;
    // Restore after the dialog releases its focus trap; doing it during submit loses focus
    // to Radix's close handling in Firefox, so the user's next typed text never reaches the verse.
    event.preventDefault();
    editor.focus();
    editor.getSelection();
    editor.setSelection(selection);
    editor.getSelection();
  };

  const handleRemoveHeading = () => {
    const editor = editorRef.current;
    if (!editor || readOnly || headingError) return;
    removeHeading(
      editor,
      containerRef.current?.querySelector<HTMLElement>(EDITABLE_EDITOR_SELECTOR)
    );
  };

  const handleEditorKeys = useEditorShortcuts(editorRef);
  const handleHeadingEnter = useHeadingEnter(editorRef, readOnly);
  const handleEmptyHeadingKeys = useEmptyHeadingKeys(editorRef, readOnly);
  const verseKeys = useVerseNumberKeys(editorRef, readOnly);
  /** The repeated-word menu's opener (#652), asked first on every right-click. */
  const repeatedWordMenuRef = useRef<RepeatedWordMenuOpener | null>(null);
  // Chapter View has no box to make active, so what the menu runs as code just runs.
  const withProgrammaticFocus = useCallback(<T,>(action: () => T): T => action(), []);

  const handleSurfaceClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (!readOnly) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.draft-comment-badges') || target?.closest('button')) return;
      const editor = surfaceRef.current?.querySelector<HTMLElement>(EDITOR_SELECTOR);
      if (!editor) return;
      const verseNumber = verseNumberFromEvent(editor, event.target, event.clientX, event.clientY);
      setReadOnlySelectedVerse(verseNumber);
      trackActiveVerse(verseNumber);
    },
    [readOnly, trackActiveVerse]
  );

  return (
    <>
      {pendingHeading && !readOnly && (
        <SectionHeadingDialog
          verseNumber={pendingHeading.verseNumber}
          onAdd={addHeading}
          onClose={() => setPendingHeading(null)}
          onCloseAutoFocus={restoreHeadingFocus}
        />
      )}
      <div
        ref={containerRef}
        className={`chapter-editor min-h-0 min-w-0 ${className}`}
        data-testid='chapter-editor'
        onContextMenuCapture={event => handleRepeatedWordContextMenu(repeatedWordMenuRef, event)}
        onKeyDownCapture={event => {
          if (
            !handleHeadingEnter(event) &&
            !handleEmptyHeadingKeys(event) &&
            !verseKeys.handleKeyDown(event)
          )
            handleEditorKeys(event);
        }}
        onPasteCapture={event => {
          if (!verseKeys.handlePaste(event)) handleEditorPaste(event);
        }}
      >
        {/* Top-aligned with the source column's heading even when the row grows (chapter player). */}
        <div className='bg-background z-10 flex shrink-0 flex-wrap content-start items-start gap-2 px-6 py-3'>
          <h3
            className='dark:text-foreground line-clamp-2 min-w-0 flex-[1_1_10rem] text-left text-2xl font-bold [overflow-wrap:anywhere] text-slate-800'
            title={targetLanguage}
          >
            {targetLanguage}
          </h3>
          {!readOnly && (
            <FormatBar
              blockMarker={blockMarker}
              canAddHeading={
                activeVerse !== undefined &&
                (knownVersesRef.current.find(row => row.verseNumber === activeVerse)?.markers
                  ?.headings?.length ?? 0) < MAX_HEADINGS_PER_VERSE
              }
              disabled={Boolean(headingError)}
              focusEditor={() => editorRef.current?.focus()}
              onFormat={handleFormat}
              onInsertParagraph={() => {
                if (editorRef.current && !headingError) insertParagraph(editorRef.current);
              }}
              onRemoveHeading={handleRemoveHeading}
            />
          )}
        </div>
        <div className={`flex min-h-0 flex-1 flex-col ${bodyClassName}`}>
          <HeadingValidationMessage error={headingError} />
          <div
            ref={surfaceRef}
            className={`chapter-editor-surface rte-editor relative min-h-0 flex-1 overflow-y-auto py-4 ${canAddComment && onOpenVerseComments ? 'pr-10 pl-6' : 'px-6'}`}
            onClick={handleSurfaceClick}
          >
            <Editorial
              ref={editorRef}
              defaultUsj={initialUsj}
              options={{
                isReadonly: readOnly,
                hasExternalUI: true,
                hasSpellCheck: false,
                textDirection: 'auto',
              }}
              scrRef={scrRef}
              onScrRefChange={handleScrRefChange}
              onSelectionChange={handleSelectionChange}
              onStateChange={handleStateChange}
              onUsjChange={handleUsjChange}
            />
            <ActiveVerseOutline
              contentKey={contentKey}
              readOnly={readOnly}
              selectedVerseNumber={readOnly ? readOnlySelectedVerse : undefined}
              surfaceRef={surfaceRef}
              onActiveVerseChange={trackActiveVerse}
              onAddComment={
                canAddComment && onOpenVerseComments
                  ? verseNumber => onOpenVerseComments(verseNumber, { focusComposer: true })
                  : undefined
              }
            />
            {(commentCountsByVerse ?? pericopeStartComments) && (
              <DraftCommentBadges
                byVerse={commentCountsByVerse ?? {}}
                contentKey={contentKey}
                pericopeByStartVerse={pericopeStartComments}
                surfaceRef={surfaceRef}
                onSelectPericopeBadge={
                  onOpenVerseComments
                    ? (pericopeNumber, startVerseNumber) => {
                        selectVerseOnSurface(startVerseNumber);
                        onOpenVerseComments(startVerseNumber, {
                          targetPericopeNumber: pericopeNumber,
                        });
                      }
                    : undefined
                }
                onSelectVerseBadge={
                  onOpenVerseComments
                    ? verseNumber => {
                        selectVerseOnSurface(verseNumber);
                        onOpenVerseComments(verseNumber);
                      }
                    : undefined
                }
              />
            )}
            <RepeatedWordUnderlines layerRef={surfaceRef} tracker={repeatedWords.tracker} />
          </div>
        </div>
      </div>
      <RepeatedWordContextMenu
        containerRef={containerRef}
        editorRef={editorRef}
        openerRef={repeatedWordMenuRef}
        readOnly={readOnly}
        tracker={repeatedWords.tracker}
        withProgrammaticFocus={withProgrammaticFocus}
      />
    </>
  );
}
