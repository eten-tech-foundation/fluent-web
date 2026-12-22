import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent } from 'react';

import { Editorial } from '@eten-tech-foundation/platform-editor';

import { useEmptyHeadingKeys } from '../hooks/useEmptyHeadingKeys';
import { useForwardTextDeletion } from '../hooks/useForwardTextDeletion';
import { useHeadingEnter } from '../hooks/useHeadingEnter';
import { useNativeRtlSelection } from '../hooks/useNativeRtlSelection';
import { useProtectedVerseMarkers } from '../hooks/useProtectedVerseMarkers';
import { useRepeatedWordTracking } from '../hooks/useRepeatedWordTracking';
import { useVerseNumberCaret } from '../hooks/useVerseNumberCaret';
import { useVerseNumberKeys } from '../hooks/useVerseNumberKeys';
import { verseNumberFromEvent } from '../lib/active-verse';
import { handleEditorPaste } from '../lib/editor-clipboard';
import { EDITABLE_EDITOR_SELECTOR, EDITOR_SELECTOR } from '../lib/editor-dom';
import { useEditorShortcuts } from '../lib/editor-shortcuts';
import { headingErrorIn, type HeadingError } from '../lib/heading-markers';
import {
  changedVerses,
  continuedParagraphOf,
  pericopeVersesToUsj,
  usjToPericopeVerses,
  type PericopeVerseText,
} from '../lib/pericope-usj';
import {
  handleRepeatedWordContextMenu,
  type RepeatedWordMenuOpener,
} from '../lib/repeated-word-fixes';
import {
  placeCaretAtVerseEnd,
  verseAtCaret,
  verseAtSelectionAnchor,
  type VerseCaretRequest,
} from '../lib/verse-caret';

import { ActiveVerseOutline } from './ActiveVerseOutline';
import { DraftCommentBadges } from './DraftCommentBadges';
import { HeadingValidationMessage } from './HeadingValidationMessage';
import { RepeatedWordContextMenu } from './RepeatedWordContextMenu';
import { RepeatedWordUnderlines } from './RepeatedWordUnderlines';

import '../styles/usj-nodes.css';
import '../styles/fonts.css';
import '../styles/editor.css';
import '../styles/editor-shared.css';
import '../styles/pericope-editor.css';

import type { EditorRef } from '@eten-tech-foundation/platform-editor';
import type { Usj } from '@eten-tech-foundation/scripture-utilities';

export interface PericopeEditorProps {
  /** The pericope's target verses, in order. */
  verses: PericopeVerseText[];
  chapterNumber: number;
  bookCode?: string;
  readOnly?: boolean;
  /** Reloads the editor from `verses` when this changes, e.g. on chapter navigation. */
  contentKey: string;
  /** Heading slots held by content edited outside this surface, keyed by verse number. */
  reservedHeadingSlots?: Record<number, number>;
  /**
   * The paragraph the chapter has open where this pericope starts (`paragraphOpenBefore`). A first
   * verse that doesn't open a paragraph of its own continues it, and editing that verse doesn't
   * save it as a new paragraph (#530).
   */
  continuedParagraph?: string;
  /** Called with only the verses whose text or paragraph markers changed. */
  onVersesChange: (changed: PericopeVerseText[]) => void;
  /**
   * The verse the caret is in, for the drafting surface's active-verse tracking: called after every
   * caret move inside this editor that lands in a verse, by keyboard, pointer or code (#624).
   */
  onActiveVerseChange?: (verseNumber: number) => void;
  /**
   * Called after every click in the editor with the verse the caret is in, or undefined when it
   * isn't in a verse (a heading, say). A click is what makes a pericope box the active one (#479),
   * so it is reported on its own, apart from the caret moves `onActiveVerseChange` follows.
   */
  onVerseClick?: (verseNumber: number | undefined) => void;
  /**
   * Called when focus comes into the editor from the keyboard (Tab or Shift+Tab from outside it),
   * with the verse the caret lands in. It stands in for the click a keyboard user never makes, so
   * it can make the box the active one too. Focus from a press or a caret request isn't reported.
   */
  onKeyboardFocus?: (verseNumber: number | undefined) => void;
  /**
   * Focuses the editor with the caret at the end of this verse, when the verse is in this
   * pericope. Next Pericope asks for it (#479).
   */
  caretRequest?: VerseCaretRequest | null;
  commentCountsByVerse?: Partial<Record<string, number>>;
  onSelectVerseBadge?: (verseNumber: number) => void;
}

/**
 * Rich text editing for one pericope, replacing the per-verse textareas (#314).
 *
 * The editor is **uncontrolled**: it owns the document once loaded, and this component mirrors
 * edits back out as verse rows. Feeding every keystroke back in as a new `usj` prop would fight
 * the editor for the cursor, so it is written back into only in three cases: `contentKey`
 * changed, the parent filled a verse the editor holds empty (the AI suggestion path), or the
 * paragraph a continuing first verse sits in changed in the pericope before.
 *
 * Paragraph breaks the translator creates survive the trip out: `usjToPericopeVerses` derives a
 * `{marker, offset}` entry per paragraph, stored beside the verse (fluent-api#264), and stored
 * markers are rebuilt into the document on load.
 */
export function PericopeEditor({
  verses,
  chapterNumber,
  bookCode,
  readOnly = false,
  contentKey,
  reservedHeadingSlots,
  continuedParagraph,
  onVersesChange,
  onActiveVerseChange,
  onVerseClick,
  onKeyboardFocus,
  caretRequest,
  commentCountsByVerse,
  onSelectVerseBadge,
}: PericopeEditorProps) {
  const editorRef = useRef<EditorRef | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Marker protection must register first so a blocked deletion never reaches the forward-delete fix.
  useProtectedVerseMarkers(containerRef);
  useNativeRtlSelection(containerRef, readOnly);
  useForwardTextDeletion(containerRef, editorRef, readOnly);
  useVerseNumberCaret(containerRef, readOnly);
  const [headingError, setHeadingError] = useState<HeadingError>(null);
  const loadedKeyRef = useRef(contentKey);
  /** The `continuedParagraph` the loaded document was built with. */
  const loadedOpenRef = useRef(continuedParagraph);
  /**
   * The paragraph the loaded document's first verse continues, if it opens none of its own, so
   * commits are read the way it was built.
   */
  const continuedRef = useRef(continuedParagraphOf(verses, continuedParagraph));
  /**
   * What the editor's own document holds, to diff each commit against — kept in *document space*
   * (the rows re-derived from the document we built), never the raw props. The document makes a
   * legacy verse's opening paragraph explicit, so diffing raw rows against a derived commit would
   * report that upgrade as an edit on every mount.
   */
  const knownVersesRef = useRef<PericopeVerseText[]>(
    usjToPericopeVerses(
      pericopeVersesToUsj(verses, chapterNumber, bookCode, continuedParagraph),
      continuedRef.current
    )
  );
  const repeatedWords = useRepeatedWordTracking(knownVersesRef.current);
  const trackRepeatedWords = repeatedWords.track;
  /** USJ we pushed in ourselves; the editor echoes it straight back and that is not an edit. */
  const suppressedJsonRef = useRef('');
  /** A rebuild waiting for the translator to leave this box. */
  const pendingRebuildRef = useRef(false);

  const loadIntoEditor = useCallback(
    (next: PericopeVerseText[]) => {
      setHeadingError(null);
      pendingRebuildRef.current = false;
      loadedOpenRef.current = continuedParagraph;
      continuedRef.current = continuedParagraphOf(next, continuedParagraph);
      const usj = pericopeVersesToUsj(next, chapterNumber, bookCode, continuedParagraph);
      knownVersesRef.current = usjToPericopeVerses(usj, continuedRef.current);
      trackRepeatedWords(knownVersesRef.current);
      suppressedJsonRef.current = JSON.stringify(usj);
      editorRef.current?.setUsj(usj);
    },
    [bookCode, chapterNumber, continuedParagraph, trackRepeatedWords]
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

  /** True while the repeated-word menu or its dialog is open over this box (#652). */
  const menuOpenRef = useRef(false);

  // The pericope before changed the paragraph it leaves open (its last two lines joined into a
  // Poetry line, say) while this one stayed open. A first verse that continues that paragraph
  // follows it, as Chapter View shows it, and its next save is read against it. A rebuild resets
  // the caret and the undo history, so if a row update from outside lands while the translator is
  // in this box, or has the repeated-word menu open over it, it waits until they leave it; edits
  // meanwhile are read the way the box was built.
  useEffect(() => {
    if (contentKey !== loadedKeyRef.current || continuedParagraph === loadedOpenRef.current) return;
    loadedOpenRef.current = continuedParagraph;
    if (continuedRef.current === undefined) return;
    const inUse = menuOpenRef.current || containerRef.current?.contains(document.activeElement);
    if (inUse) pendingRebuildRef.current = true;
    else loadIntoEditor(knownVersesRef.current);
  }, [contentKey, continuedParagraph, loadIntoEditor]);

  const rebuildIfLeft = useCallback(() => {
    // Let focus settle: a move within the box, or the window losing focus, isn't leaving it.
    setTimeout(() => {
      if (
        !pendingRebuildRef.current ||
        menuOpenRef.current ||
        containerRef.current?.contains(document.activeElement)
      )
        return;
      loadIntoEditor(knownVersesRef.current);
    });
  }, [loadIntoEditor]);

  // Focus moving into the repeated-word menu isn't leaving the box: the rebuild waits until the
  // menu has closed and focus has gone somewhere else.
  const handleBlur = useCallback(() => {
    if (pendingRebuildRef.current && !menuOpenRef.current) rebuildIfLeft();
  }, [rebuildIfLeft]);
  const handleMenuOpenChange = useCallback(
    (open: boolean) => {
      menuOpenRef.current = open;
      if (!open && pendingRebuildRef.current) rebuildIfLeft();
    },
    [rebuildIfLeft]
  );

  // A request already there when this editor mounted was for an earlier one, e.g. before a view
  // switch. Every editor gets the request; the one holding the verse takes the caret.
  const answeredCaretRef = useRef(caretRequest);
  /** True while this editor takes the caret for a request, so that focus isn't the translator's. */
  const takingCaretRef = useRef(false);
  useEffect(() => {
    if (readOnly || !caretRequest || caretRequest === answeredCaretRef.current) return;
    answeredCaretRef.current = caretRequest;
    const root = containerRef.current?.querySelector<HTMLElement>(EDITABLE_EDITOR_SELECTOR);
    if (!root) return;
    takingCaretRef.current = true;
    try {
      placeCaretAtVerseEnd(root, caretRequest.verseNumber);
    } finally {
      takingCaretRef.current = false;
    }
  }, [caretRequest, readOnly]);

  // What the repeated-word menu runs may focus the editor: giving focus back, and Remove, during
  // which the editor focuses itself to show the caret it moved. That focus is code's, not the
  // translator's, so the box doesn't become the active one and the page doesn't scroll, as when
  // the browser's own menu closes.
  const withProgrammaticFocus = useCallback(<T,>(action: () => T): T => {
    takingCaretRef.current = true;
    try {
      return action();
    } finally {
      takingCaretRef.current = false;
    }
  }, []);

  const handleUsjChange = useCallback(
    (usj: Usj) => {
      const json = JSON.stringify(usj);
      if (json === suppressedJsonRef.current) return;
      suppressedJsonRef.current = json;

      const derived = usjToPericopeVerses(usj, continuedRef.current);
      // First, as the editor commits, ahead of the DOM observers that redraw the underlines, so
      // they are placed for the text about to show. It never throws, so it can't hold up the save.
      trackRepeatedWords(derived);
      const error = headingErrorIn(
        derived.map(verse => ({
          ...verse,
          reservedHeadingSlots: reservedHeadingSlots?.[verse.verseNumber],
        }))
      );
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
    [onVersesChange, reservedHeadingSlots, trackRepeatedWords]
  );

  // The verse is read off the DOM selection, as a click's is. Editorial reports caret moves only
  // through its scripture reference plugin, which it mounts only when `scrRef` comes with
  // `onScrRefChange`, so the callback alone was never called (#624). That plugin also moves the
  // caret to the start of the `scrRef` verse whenever its document is created or replaced, which
  // this page would do once per pericope box on load and again on every AI fill or rebuild.
  // It is the verse the selection starts in, as in Chapter View, where Editorial reads the anchor:
  // a drag or Shift+arrow into later verses leaves the active verse where it began, instead of
  // every verse the drag passes loading its resources. Ctrl+A starts before the first verse, so
  // it leaves the active verse alone.
  // The listener is added once and calls the newest callback, which changes with every edit.
  const onActiveVerseChangeRef = useRef(onActiveVerseChange);
  useLayoutEffect(() => {
    onActiveVerseChangeRef.current = onActiveVerseChange;
  });
  const reportsCaretVerse = onActiveVerseChange !== undefined;
  useEffect(() => {
    if (!reportsCaretVerse) return;
    const reportCaretVerse = () => {
      const root = containerRef.current?.querySelector<HTMLElement>(EDITABLE_EDITOR_SELECTOR);
      const selection = document.getSelection();
      if (!root || !selection?.anchorNode || !root.contains(selection.anchorNode)) return;
      const verseNumber = verseAtSelectionAnchor(root, selection);
      if (verseNumber !== undefined) onActiveVerseChangeRef.current?.(verseNumber);
    };
    document.addEventListener('selectionchange', reportCaretVerse);
    return () => document.removeEventListener('selectionchange', reportCaretVerse);
  }, [reportsCaretVerse]);

  // React handles the click after useVerseNumberCaret has moved the caret, so this reads where the
  // translator's click finally put it. In read-only mode, resolve clicked verse from DOM position.
  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!onVerseClick) return;
      if (readOnly) {
        const editor = containerRef.current?.querySelector<HTMLElement>(EDITOR_SELECTOR);
        onVerseClick(
          editor
            ? verseNumberFromEvent(editor, event.target, event.clientX, event.clientY)
            : undefined
        );
        return;
      }
      const root = containerRef.current?.querySelector<HTMLElement>(EDITABLE_EDITOR_SELECTOR);
      onVerseClick(root ? verseAtCaret(root, document.getSelection()) : undefined);
    },
    [onVerseClick, readOnly]
  );

  // The focus a press gives the editor comes before the press is let go. Its click reports itself
  // afterwards, and a drag may come first, so that focus isn't reported as keyboard focus.
  const pressingRef = useRef(false);
  const handlePointerDown = useCallback(() => {
    pressingRef.current = true;
  }, []);
  useEffect(() => {
    const release = () => {
      pressingRef.current = false;
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, []);

  // Tab or Shift+Tab from outside the box. The browser places the caret once focus has landed, so
  // it is read on the next frame.
  const handleFocus = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      if (!onKeyboardFocus || takingCaretRef.current || pressingRef.current) return;
      const root = containerRef.current?.querySelector<HTMLElement>(EDITABLE_EDITOR_SELECTOR);
      if (!root?.contains(event.target)) return;
      requestAnimationFrame(() => {
        if (!root.contains(document.activeElement)) return;
        onKeyboardFocus(verseAtCaret(root, document.getSelection()));
      });
    },
    [onKeyboardFocus]
  );

  const handleEditorKeys = useEditorShortcuts(editorRef);
  const handleHeadingEnter = useHeadingEnter(editorRef, readOnly);
  const handleEmptyHeadingKeys = useEmptyHeadingKeys(editorRef, readOnly);
  const verseKeys = useVerseNumberKeys(editorRef, readOnly);
  /** The repeated-word menu's opener (#652), asked first on every right-click. */
  const repeatedWordMenuRef = useRef<RepeatedWordMenuOpener | null>(null);

  return (
    <>
      <div
        ref={containerRef}
        className='pericope-editor rte-editor relative'
        data-testid='pericope-editor'
        onBlurCapture={handleBlur}
        onClick={handleClick}
        onContextMenuCapture={event => handleRepeatedWordContextMenu(repeatedWordMenuRef, event)}
        onFocus={handleFocus}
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
        onPointerDownCapture={handlePointerDown}
      >
        <HeadingValidationMessage error={headingError} />
        <Editorial
          ref={editorRef}
          defaultUsj={pericopeVersesToUsj(verses, chapterNumber, bookCode, continuedParagraph)}
          options={{
            isReadonly: readOnly,
            // The drafting page supplies its own controls; the built-in toolbar would repeat once
            // per pericope box.
            hasExternalUI: true,
            hasSpellCheck: false,
            textDirection: 'auto',
          }}
          onUsjChange={handleUsjChange}
        />
        {/* The verse the caret is in, by click or keyboard, outlined as in Chapter View (#648). Otherwise only the whole
            box shows it is active, and Firefox draws no caret after an empty verse's number. */}
        <ActiveVerseOutline contentKey={contentKey} readOnly={readOnly} surfaceRef={containerRef} />
        {commentCountsByVerse && (
          <DraftCommentBadges
            byVerse={commentCountsByVerse}
            contentKey={contentKey}
            surfaceRef={containerRef}
            onSelectVerseBadge={onSelectVerseBadge}
          />
        )}
        <RepeatedWordUnderlines layerRef={containerRef} tracker={repeatedWords.tracker} />
      </div>
      <RepeatedWordContextMenu
        containerRef={containerRef}
        editorRef={editorRef}
        openerRef={repeatedWordMenuRef}
        readOnly={readOnly}
        tracker={repeatedWords.tracker}
        withProgrammaticFocus={withProgrammaticFocus}
        onOpenChange={handleMenuOpenChange}
      />
    </>
  );
}
