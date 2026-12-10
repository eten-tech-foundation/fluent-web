import type { TextSpan } from '@/features/checks/checks.types';

import { VERSE_MARKER_SELECTOR } from './editor-dom';
import { isHeadingMarker } from './heading-markers';

const NBSP = '\u00A0';
const ZWSP = '\u200B';

/**
 * A text node the editor's USJ export leaves out (platform-editor `editor-usj.adaptor.ts`,
 * `recurseNodes`): a caret host (zero-width spaces only), the NBSP an empty character marker holds,
 * and a marker's attributes shown as text. A lone space is text like any other and stays.
 */
const isLeftOutOfUsj = (text: string): boolean =>
  text.replaceAll(ZWSP, '') === '' || text === NBSP || text.startsWith(`${NBSP}|`);

/**
 * Elements whose text isn't the verse's words: notes, milestones, chapter and verse numbers, and
 * every decorator the editor draws (verse numbers among them, read separately below).
 */
const NOT_VERSE_TEXT =
  '.note, .chapter, .book, .ms, unknown, unmatched, [data-lexical-decorator], [contenteditable="false"]';

/** Of those, the ones the export drops without a trace, so they don't split a marker's text. */
const NOT_IN_USJ = 'br, [data-text-type], .immutable-note-caller';

interface Piece {
  node: Text;
  /** Where the node's text starts in its run's buffer. */
  at: number;
  /** Characters at the start of the node the export leaves out: a character marker's NBSP. */
  skip: number;
}

/** One verse's text inside one paragraph, as the DOM holds it. */
interface Run {
  buffer: string;
  pieces: Piece[];
}

/** Inside a character marker: whether the next text starts one of its strings. */
interface MarkerString {
  starting: boolean;
}

interface Part {
  /** Where the run's trimmed text starts in the verse text. */
  start: number;
  run: Run;
  /** The trimmed text's bounds in the run's buffer. */
  from: number;
  to: number;
}

export interface DomPoint {
  node: Text;
  offset: number;
}

/** A verse's text as the editor's DOM shows it, with a way back from its offsets to the DOM. */
export interface VerseTextInDom {
  text: string;
  /** The DOM point at an offset of `text`; `edge` picks the side of a node boundary. */
  point: (offset: number, edge: 'start' | 'end') => DomPoint | null;
}

const pointInRun = (run: Run, index: number, edge: 'start' | 'end'): DomPoint | null => {
  for (const piece of run.pieces) {
    const end = piece.at + piece.node.data.length - piece.skip;
    if (edge === 'start' ? index < end : index <= end) {
      return { node: piece.node, offset: piece.skip + Math.max(0, index - piece.at) };
    }
  }
  const last = run.pieces.at(-1);
  return last ? { node: last.node, offset: last.node.data.length } : null;
};

const verseText = (runs: Run[]): VerseTextInDom => {
  const parts: Part[] = [];
  let text = '';
  for (const run of runs) {
    const trimmed = run.buffer.trim();
    if (trimmed === '') continue;
    if (text !== '') text += ' ';
    const from = run.buffer.length - run.buffer.trimStart().length;
    parts.push({ start: text.length, run, from, to: from + trimmed.length });
    text += trimmed;
  }
  return {
    text,
    point(offset, edge) {
      let part: Part | undefined;
      for (const candidate of parts) if (candidate.start <= offset) part = candidate;
      if (!part || offset > part.start + part.to - part.from) return null;
      return pointInRun(part.run, part.from + offset - part.start, edge);
    },
  };
};

/**
 * Every verse's text read off the editor's DOM, exactly as the save path gets it: the editor's USJ
 * export (`editor-usj.adaptor.ts`) flattened by `usjToPericopeVerses`. Only the editor's own
 * paragraphs count, each verse's words in a paragraph trimmed and joined with one space. Headings
 * own their words (but not a verse nested in one), notes aren't the verse's, and words before a
 * paragraph's first verse number belong to the verse that number starts.
 */
export function readVerseTexts(root: HTMLElement): Map<number, VerseTextInDom> {
  const runs = new Map<number, Run[]>();
  let pending: Run[] = [];
  let verse: number | undefined;

  for (const block of Array.from(root.children)) {
    // An implied paragraph (no `para` class) is lifted out of USJ's paragraphs, so the save path
    // never reads it.
    if (!(block instanceof HTMLParagraphElement) || !block.classList.contains('para')) continue;
    let nodes = Array.from(block.childNodes);
    if (isHeadingMarker(block.dataset.marker)) {
      verse = undefined;
      const firstVerse = nodes.findIndex(
        node => node instanceof Element && node.matches(VERSE_MARKER_SELECTOR)
      );
      if (firstVerse < 0) continue;
      nodes = nodes.slice(firstVerse);
    }
    let run: Run = { buffer: '', pieces: [] };
    const file = () => {
      if (verse === undefined) return;
      runs.get(verse)?.push(run);
      run = { buffer: '', pieces: [] };
    };
    const visit = (node: Node, marker: MarkerString | null): void => {
      if (node instanceof Text) {
        if (isLeftOutOfUsj(node.data)) return;
        const skip = marker?.starting && node.data.startsWith(NBSP) ? 1 : 0;
        if (marker) marker.starting = false;
        run.pieces.push({ node, at: run.buffer.length, skip });
        run.buffer += node.data.slice(skip);
        return;
      }
      if (!(node instanceof Element)) return;
      // A verse number starts a verse only in the paragraph itself, as in USJ.
      if (!marker && node.matches(VERSE_MARKER_SELECTOR)) {
        file();
        verse = Number.parseInt(node.getAttribute('data-number') ?? '0', 10);
        if (!runs.has(verse)) runs.set(verse, []);
        runs.get(verse)?.push(...pending);
        pending = [];
        return;
      }
      if (node.classList.contains('char')) {
        const own: MarkerString = { starting: true };
        node.childNodes.forEach(child => visit(child, own));
        if (marker) marker.starting = true;
        return;
      }
      if (node.matches(NOT_VERSE_TEXT)) {
        if (marker && !node.matches(NOT_IN_USJ)) marker.starting = true;
        return;
      }
      node.childNodes.forEach(child => visit(child, marker));
    };
    nodes.forEach(node => visit(node, null));
    if (verse === undefined) {
      if (run.buffer.trim() !== '') pending.push(run);
    } else file();
  }

  return new Map([...runs].map(([number, verseRuns]) => [number, verseText(verseRuns)]));
}

/** The DOM range of a span of a verse's text, or null when the DOM doesn't hold it. */
export function domRange(verse: VerseTextInDom, span: TextSpan): Range | null {
  const start = verse.point(span.start, 'start');
  const end = verse.point(span.end, 'end');
  if (!start || !end) return null;
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  return range;
}
