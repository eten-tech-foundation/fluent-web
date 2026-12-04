import type { MouseEvent, RefObject } from 'react';

import type { RepeatedWordHighlight, TextSpan } from '@/features/checks/checks.types';
import { greekRoomWords } from '@/features/checks/highlight/repeated-pair';
import { Logger } from '@/lib/services/logger';

import { handleEditorContextMenu } from './editor-clipboard';
import { usjToPericopeVerses, type PericopeVerseText } from './pericope-usj';
import { sameCheck, type PairSpans, type RepeatedWordTracker } from './repeated-word-tracker';
import {
  documentRange,
  NOT_IN_DOCUMENT,
  usjVerseTexts,
  type UsjTextPoint,
  type UsjVerseText,
} from './usj-verse-text';
import { readVerseTexts, type DomPoint } from './verse-text-dom';

import type { HighlightInDom } from './repeated-word-layout';
import type { EditorRef, SelectionRange } from '@eten-tech-foundation/platform-editor';
import type { MarkerContent, Usj } from '@eten-tech-foundation/scripture-utilities';

/** Whitespace, caret hosts included, which a selection can take in at its edges. */
const BLANK = /^[\s\u200B]*$/u;

const blankBetween = (fromNode: Node, fromOffset: number, toNode: Node, toOffset: number) => {
  const gap = document.createRange();
  gap.setStart(fromNode, fromOffset);
  gap.setEnd(toNode, toOffset);
  return BLANK.test(gap.toString());
};

/** Whether the range takes in at least one character of the word, not just a point at its edge. */
const takesInPartOf = (range: Range, word: Range) =>
  range.compareBoundaryPoints(Range.END_TO_START, word) < 0 &&
  range.compareBoundaryPoints(Range.START_TO_END, word) > 0;

/**
 * Whether the selection leaves the Fluent menu in charge (#652): nothing selected, or a selection
 * of one or both words of the pair. Whitespace at its edges doesn't count, so the second word
 * selected by a double-click, which takes the space after it on Windows, still qualifies. A
 * selection of only what stands between the words, or of the whitespace beside them, takes in
 * neither word, so it doesn't. Firefox can hold a selection in several ranges (Ctrl and drag):
 * every one of them must stay on the pair, and one of them must take in part of a word.
 */
export function selectionWithinPair(found: HighlightInDom, selection: Selection | null): boolean {
  if (!selection) return true;
  const { first, second } = found.words;
  let selected = false;
  let onAWord = false;
  for (let index = 0; index < selection.rangeCount; index++) {
    const range = selection.getRangeAt(index);
    if (range.collapsed) continue;
    const startsInside =
      range.compareBoundaryPoints(Range.START_TO_START, first) >= 0 ||
      blankBetween(
        range.startContainer,
        range.startOffset,
        first.startContainer,
        first.startOffset
      );
    const endsInside =
      range.compareBoundaryPoints(Range.END_TO_END, second) <= 0 ||
      blankBetween(second.endContainer, second.endOffset, range.endContainer, range.endOffset);
    if (!startsInside || !endsInside) return false;
    selected = true;
    onAWord ||= takesInPartOf(range, first) || takesInPartOf(range, second);
  }
  return !selected || onAWord;
}

/** A letter, a mark or a digit: a word runs on through any of them. */
const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;

const characterBefore = (text: string, index: number): string =>
  index > 0 ? String.fromCodePoint(text.codePointAt(index - 1) ?? 0) : '';

const characterAt = (text: string, index: number): string =>
  index < text.length ? String.fromCodePoint(text.codePointAt(index) ?? 0) : '';

const lastCharacterBefore = (text: string, index: number): string => {
  const unit = text.charCodeAt(index - 1);
  return unit >= 0xdc00 && unit <= 0xdfff && index >= 2
    ? text.slice(index - 2, index)
    : characterBefore(text, index);
};

/** A span that is one whole word: a word as Greek Room reads it, no letter, mark or digit on either side. */
const isWholeWord = (text: string, words: readonly TextSpan[], span: TextSpan): boolean =>
  words.some(word => word.start === span.start && word.end === span.end) &&
  !WORD_CHARACTER.test(lastCharacterBefore(text, span.start)) &&
  !WORD_CHARACTER.test(characterAt(text, span.end));

/**
 * Whether "Remove repeated word" may delete a pair's second word from a verse's text: both words
 * whole, only whitespace between them, and the two reading the same the way Greek Room compares
 * them (lowercased, nothing else). A word edited since the check (letters typed against it, say)
 * fails this, and nothing is deleted.
 */
export function canRemoveSecondWord(text: string, pair: PairSpans): boolean {
  const { first, second } = pair;
  const words = greekRoomWords(text);
  return (
    first.end < second.start &&
    isWholeWord(text, words, first) &&
    isWholeWord(text, words, second) &&
    /^\s+$/u.test(text.slice(first.end, second.start)) &&
    text.slice(first.start, first.end).toLowerCase() ===
      text.slice(second.start, second.end).toLowerCase()
  );
}

/**
 * The stretch of a verse's text "Remove repeated word" deletes: the second word and the space
 * before it, when both are in the same paragraph of the document with nothing else between them.
 * At the start of a paragraph (the space before it is the paragraph break), the word and the space
 * after it, when only the break stands between the two words. Null when neither fits, so the item
 * is disabled: the word alone in its paragraph (deleting it would leave an empty line), or a note
 * or a verse number in the way, on the same line or at the end of the line before.
 */
export function removalSpan(verse: UsjVerseText, pair: PairSpans): TextSpan | null {
  const withSpaceBefore = { start: pair.first.end, end: pair.second.end };
  if (documentRange(verse, withSpaceBefore)) return withSpaceBefore;
  const paragraph = verse.paragraphs.find(
    candidate => candidate.start <= pair.second.start && pair.second.end <= candidate.end
  );
  if (paragraph?.start !== pair.second.start) return null;
  const firstEnds = verse.at[pair.first.end - 1];
  const secondStarts = verse.at[pair.second.start];
  if (
    firstEnds === NOT_IN_DOCUMENT ||
    verse.embeds.some(embed => firstEnds < embed && embed < secondStarts)
  ) {
    return null;
  }
  let end = pair.second.end;
  while (end < paragraph.end && /\s/u.test(verse.text[end])) end++;
  if (end === pair.second.end || end === paragraph.end) return null;
  const withSpaceAfter = { start: pair.second.start, end };
  return documentRange(verse, withSpaceAfter) ? withSpaceAfter : null;
}

/** Elements Editorial's delta counts as one character each (platform-editor `$isEmbedNode`). */
const EMBED = '.chapter, .verse, .note, .ms, unknown, unmatched';
/** Other elements the editor draws that hold no document text. */
const NO_TEXT = '[data-lexical-decorator], br';

const isCaretHost = (text: Text) => text.data !== '' && text.data.replaceAll('\u200B', '') === '';

/**
 * Where a DOM point is in Editorial's delta coordinates, counted the way `applyUpdate` walks the
 * document (platform-editor `$delete`): every text node's characters, one for each embed (chapter
 * and verse numbers, notes, milestones) and one for the end of each paragraph. A caret host can
 * be left out: the editor drops it when it loses focus to the menu. Null when the point isn't in
 * the editor's text.
 */
export function documentOffsetAt(
  root: HTMLElement,
  point: DomPoint,
  { withoutCaretHosts = false } = {}
): number | null {
  let offset = 0;
  let found: number | null = null;
  const visit = (node: Node): boolean => {
    if (node instanceof Text) {
      if (!node.parentElement?.closest('[data-lexical-text]')) return false;
      if (node === point.node) {
        found = offset + point.offset;
        return true;
      }
      if (!(withoutCaretHosts && isCaretHost(node))) offset += node.data.length;
      return false;
    }
    if (!(node instanceof Element)) return false;
    if (node.matches(EMBED)) {
      offset += 1;
      return false;
    }
    if (node.matches(NO_TEXT)) return false;
    for (const child of Array.from(node.childNodes)) if (visit(child)) return true;
    // A paragraph's end: the editor's own paragraphs, implied ones and the book line alike.
    if (node.parentElement === root && node.tagName === 'P') offset += 1;
    return false;
  };
  for (const block of Array.from(root.children)) if (visit(block)) break;
  return found;
}

/** What "Remove repeated word" will do: the characters it deletes, from the text and the document. */
export interface RemovalPlan {
  verseNumber: number;
  /** The verse's saved text before the removal. */
  text: string;
  /** What it deletes, in `text`. */
  span: TextSpan;
  /** The same characters in Editorial's delta coordinates. */
  range: TextSpan;
  /** The first character it deletes, as a point in USJ: the caret goes there first. */
  caret: UsjTextPoint;
}

/**
 * Works out exactly what removing a flag's second word deletes, or null when it can't be done
 * safely: the flag is no longer one of the active flags as it was, the words no longer qualify
 * ({@link canRemoveSecondWord}), there is no stretch to delete ({@link removalSpan}), or the
 * document, the saved text and the DOM disagree about where the words are. The delta offsets come
 * from USJ and must match the same point counted on the DOM, as `applyUpdate` counts it.
 */
export function planRemoval(
  root: HTMLElement,
  usj: Usj | undefined,
  tracker: RepeatedWordTracker,
  target: RepeatedWordHighlight,
  { whenMenuOpens = false } = {}
): RemovalPlan | null {
  const placed = tracker
    .placed()
    .find(candidate => candidate.highlight.occurrenceKey === target.occurrenceKey);
  const text = tracker.textOf(target.verseNumber);
  if (!placed || !sameCheck(placed.highlight, target) || !usj || text === undefined) return null;
  const pair = { first: placed.first, second: placed.second };
  const verse = usjVerseTexts(usj).get(target.verseNumber);
  if (verse?.text !== text || !canRemoveSecondWord(text, pair)) return null;
  const span = removalSpan(verse, pair);
  const range = span && documentRange(verse, span);
  const caret = span && verse.points[span.start];
  if (!span || !range || !caret) return null;

  const dom = readVerseTexts(root).get(target.verseNumber);
  const start = dom?.text === text ? dom.point(span.start, 'start') : null;
  const end = dom?.text === text ? dom.point(span.end, 'end') : null;
  const counting = { withoutCaretHosts: whenMenuOpens };
  if (
    !start ||
    !end ||
    documentOffsetAt(root, start, counting) !== range.start ||
    documentOffsetAt(root, end, counting) !== range.end
  ) {
    return null;
  }
  return { verseNumber: target.verseNumber, text, span, range, caret };
}

/** What a document holds, for the check after a removal: every saved row, paragraph and embed. */
interface DocumentShape {
  rows: PericopeVerseText[];
  /** Paragraphs, headings included. */
  paragraphs: number;
  /** Everything else that isn't text or a character marker: verse numbers, notes, milestones. */
  embeds: number;
}

function shapeOf(usj: Usj): DocumentShape {
  let paragraphs = 0;
  let embeds = 0;
  const count = (items: readonly MarkerContent[] | undefined) => {
    for (const item of items ?? []) {
      if (typeof item === 'string') continue;
      if (item.type === 'para') paragraphs++;
      else if (item.type !== 'char') embeds++;
      count(item.content);
    }
  };
  count(usj.content as MarkerContent[]);
  return { rows: usjToPericopeVerses(usj), paragraphs, embeds };
}

/** The document a plan leaves: its verse without the deleted stretch, its paragraphs moved up. */
function plannedShape(
  before: DocumentShape,
  { verseNumber, text, span }: RemovalPlan
): DocumentShape {
  const removed = span.end - span.start;
  const rows = before.rows.map(row => {
    if (row.verseNumber !== verseNumber) return row;
    const markers = row.markers && {
      ...row.markers,
      ...(row.markers.paragraphs
        ? {
            paragraphs: row.markers.paragraphs.map(paragraph =>
              paragraph.offset > span.start
                ? { ...paragraph, offset: paragraph.offset - removed }
                : paragraph
            ),
          }
        : {}),
    };
    return { ...row, text: text.slice(0, span.start) + text.slice(span.end), markers };
  });
  return { ...before, rows };
}

/** Whether the editor's selection is a caret at `point`, with nothing selected. */
function isCaretAt(selection: SelectionRange | undefined, point: UsjTextPoint): boolean {
  const at = (location: SelectionRange['start']) =>
    'offset' in location &&
    location.jsonPath === point.jsonPath &&
    location.offset === point.offset;
  return !!selection && at(selection.start) && (selection.end === undefined || at(selection.end));
}

/**
 * Where the caret goes once the stretch is gone, read off the document as it is now: before the
 * character that followed the stretch, or, at the end of a line or of the verse, just after the
 * character before it.
 */
function caretAfterRemoval(usj: Usj, { verseNumber, span }: RemovalPlan): UsjTextPoint | null {
  const verse = usjVerseTexts(usj).get(verseNumber);
  const next = verse?.points[span.start];
  if (next) return next;
  const previous = verse?.points[span.start - 1];
  return previous ? { jsonPath: previous.jsonPath, offset: previous.offset + 1 } : null;
}

/**
 * Where the page and every box around `element` are scrolled to, and a way to put them back. The
 * editor scrolls its caret into view whenever it moves it, and on the way the delta can take the
 * caret to the top of the document.
 */
function keepScroll(element: HTMLElement): () => void {
  const scrolled: Array<{ node: Element; top: number; left: number }> = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    scrolled.push({ node, top: node.scrollTop, left: node.scrollLeft });
  }
  const { scrollX, scrollY } = window;
  return () => {
    for (const { node, top, left } of scrolled) {
      if (node.scrollTop !== top) node.scrollTop = top;
      if (node.scrollLeft !== left) node.scrollLeft = left;
    }
    if (window.scrollX !== scrollX || window.scrollY !== scrollY) window.scrollTo(scrollX, scrollY);
  };
}

/**
 * The editor's document, once what is pending is committed: undo and redo commit later, and until
 * then `getUsj` still gives the document from before them.
 */
const documentNow = (editor: EditorRef) => {
  editor.getSelection();
  return JSON.stringify(editor.getUsj());
};

/**
 * Takes a change back with one undo, which leaves `before` again. Had the editor not recorded the
 * change (an error cutting its commit short), that undo would take back the translator's edit
 * before it instead; redo then puts that edit back, which leaves `before` too. True when the
 * document is `before` again.
 */
function takeBack(editor: EditorRef, before: Usj): boolean {
  const original = JSON.stringify(before);
  const changed = documentNow(editor);
  try {
    editor.undo();
    const undone = documentNow(editor);
    if (undone === original) return true;
    if (undone !== changed) {
      editor.redo();
      if (documentNow(editor) === original) return true;
    }
  } catch (error) {
    Logger.logException(error, { context: 'Remove repeated word: taking it back failed' });
  }
  return false;
}

/**
 * "Remove repeated word" (#652): deletes the flag's second word and the space before it through
 * one local delta (`applyUpdate`), so the editor keeps it in its undo history (one Ctrl+Z brings
 * it back) and reports it through `onUsjChange` like any edit, which saves it. The flags follow
 * the deletion exactly, so the pair's underline goes at once.
 *
 * The caret goes where the word starts first: the editor keeps its selection through a delta, and
 * one left inside or across the word (where the right-click or a double-click put it) would land
 * on the next word. If the editor can't put it there, nothing is deleted. After the delta the
 * caret is checked again, because at the start of a line the delta can leave it at the top of the
 * document (it does in jsdom; Chromium and Firefox kept it on the line). Neither move scrolls
 * anything: where the page and the boxes around the editor were scrolled is put back.
 *
 * True when the document then reads as planned (this verse without the stretch, its paragraphs
 * where they were, every other verse, paragraph, verse number and note unchanged) and the caret is
 * where the word was. Anything else is taken back ({@link takeBack}). That undo leaves the change
 * on the editor's redo stack, which Editorial 0.8.15 has no way to clear.
 */
export function removeRepeatedWord(
  editor: EditorRef,
  root: HTMLElement,
  tracker: RepeatedWordTracker,
  target: RepeatedWordHighlight
): boolean {
  const restoreScroll = keepScroll(root);
  try {
    return removeAtCaret(editor, root, tracker, target);
  } finally {
    restoreScroll();
  }
}

function removeAtCaret(
  editor: EditorRef,
  root: HTMLElement,
  tracker: RepeatedWordTracker,
  target: RepeatedWordHighlight
): boolean {
  // Flushes a pending update, so the document read here is the one the delta applies to.
  editor.getSelection();
  const first = planRemoval(root, editor.getUsj(), tracker, target);
  if (!first) return false;
  editor.setSelection({ start: first.caret });
  // setSelection does nothing with a point the editor can't map, which would leave the caret
  // where the right-click put it.
  if (!isCaretAt(editor.getSelection(), first.caret)) return false;
  const before = editor.getUsj();
  const plan = planRemoval(root, before, tracker, target);
  if (!before || plan?.range.start !== first.range.start || plan.range.end !== first.range.end) {
    return false;
  }

  const expected = plannedShape(shapeOf(before), plan);
  const { verseNumber, text, span, range } = plan;
  try {
    tracker.withExpectedChange(
      verseNumber,
      text,
      text.slice(0, span.start) + text.slice(span.end),
      { start: span.start, end: span.end, inserted: 0 },
      () =>
        editor.applyUpdate([{ retain: range.start }, { delete: range.end - range.start }], 'local')
    );
  } catch (error) {
    Logger.logException(error, { context: 'Remove repeated word: the delta failed' });
  }

  const after = editor.getUsj();
  const properties = { verseNumber: String(verseNumber) };
  if (after && JSON.stringify(shapeOf(after)) === JSON.stringify(expected)) {
    const caret = caretAfterRemoval(after, plan);
    if (caret && !isCaretAt(editor.getSelection(), caret)) editor.setSelection({ start: caret });
    if (caret && isCaretAt(editor.getSelection(), caret)) return true;
    // The next key would land wherever the editor left the caret, maybe out of sight.
    Logger.error('Remove repeated word could not put the caret where the word was.', properties);
  } else {
    // Something else happened: the delta went somewhere else, or failed partway, maybe without
    // reporting the change. Whatever the editor or its DOM now holds that differs is taken back.
    const unchanged =
      JSON.stringify(after) === JSON.stringify(before) &&
      readVerseTexts(root).get(verseNumber)?.text === text;
    if (unchanged) return false;
    Logger.error('Remove repeated word did not change the text as planned.', properties);
  }
  if (!takeBack(editor, before)) {
    Logger.error('Remove repeated word could not take its change back.', properties);
  }
  return false;
}

/** Asked first on every right-click in the editor: true when the Fluent menu took it. */
export type RepeatedWordMenuOpener = (event: MouseEvent<HTMLElement>) => boolean;

/**
 * The editor's `onContextMenuCapture`: the repeated-word menu when it takes the right-click,
 * otherwise the browser's menu (`handleEditorContextMenu`), and the browser's menu as well should
 * the repeated-word menu ever fail, so the clipboard items are never lost.
 */
export function handleRepeatedWordContextMenu(
  opener: RefObject<RepeatedWordMenuOpener | null>,
  event: MouseEvent<HTMLElement>
): void {
  let opened = false;
  try {
    opened = opener.current?.(event) ?? false;
  } catch (error) {
    Logger.logException(error, { context: 'Repeated-word menu failed to open' });
  }
  if (!opened) handleEditorContextMenu(event);
}
