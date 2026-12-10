import type { RepeatedWordHighlight, TextSpan } from '@/features/checks/checks.types';

import { carryPair, type RepeatedWordTracker } from './repeated-word-tracker';
import { domRange, readVerseTexts, type VerseTextInDom } from './verse-text-dom';

export type PairWord = 'first' | 'second';

const PAIR_WORDS: readonly PairWord[] = ['first', 'second'];

/** A flag the editor shows right now, its words found in the DOM. */
export interface HighlightInDom {
  highlight: RepeatedWordHighlight;
  /** The verse's text as the DOM shows it; `spans` are offsets in it. */
  verse: VerseTextInDom;
  spans: Record<PairWord, TextSpan>;
  words: Record<PairWord, Range>;
}

/**
 * The tracker's flags found in the editor's DOM. The DOM can be a step ahead of the document the
 * editor last committed (a composition in progress, say), so the words are carried across that
 * step too, with the same rules; a flag whose words can't be found whole there isn't shown.
 * `verses` is the DOM's reading, when the caller already has it.
 */
export function highlightsInDom(
  root: HTMLElement,
  tracker: RepeatedWordTracker,
  verses?: ReadonlyMap<number, VerseTextInDom>
): HighlightInDom[] {
  const placed = tracker.placed();
  if (placed.length === 0) return [];
  const read = verses ?? readVerseTexts(root);
  return placed.flatMap(({ highlight, first, second }) => {
    const verse = read.get(highlight.verseNumber);
    const committed = tracker.textOf(highlight.verseNumber);
    if (!verse || committed === undefined) return [];
    const spans = carryPair(committed, verse.text, { first, second });
    if (!spans) return [];
    const words = { first: domRange(verse, spans.first), second: domRange(verse, spans.second) };
    if (!words.first || !words.second) return [];
    return [{ highlight, verse, spans, words: { first: words.first, second: words.second } }];
  });
}

/** One line of one underlined word, in the layer's own coordinates. */
export interface UnderlineSegment {
  occurrenceKey: string;
  word: PairWord;
  /** Which line of the word, for a word the line wraps. */
  line: number;
  left: number;
  top: number;
  width: number;
  height: number;
  /** How far the text's baseline sits below `top`. */
  baseline: number;
}

const lineBoxes = (range: Range): DOMRect[] =>
  Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);

/** The wave's box: the line runs along its middle and stays inside it, stroke included. */
export const WAVE_HEIGHT = 6;
/** How far below the baseline the wave's box starts. */
export const WAVE_GAP = 1;
/** One rise and fall of the wave, in pixels. */
const WAVELENGTH = 6;
/**
 * Where the baseline goes when the font can't be measured (jsdom has no canvas): the wave then
 * sits as it did before #651's spacing fix, its box 2px above the bottom of the word's box.
 */
const FALLBACK_BASELINE_FROM_BOTTOM = 2 + WAVE_GAP;

const ascentByFont = new Map<string, number | null>();

/**
 * The ascent of an element's first available font, which is where a line's text sits: a word's
 * client rect starts that far above the baseline in Chromium and Firefox alike. The bottom of the
 * rect is no guide, because Firefox grows it to fit a fallback font's descent (Kannada,
 * Devanagari, Arabic), and an underline hung from it reached the line below (#651).
 */
function fontAscent(element: Element): number | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const style = getComputedStyle(element);
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const known = ascentByFont.get(font);
  if (known !== undefined) return known;
  const context = new OffscreenCanvas(1, 1).getContext('2d');
  let ascent: number | null = null;
  if (context) {
    context.font = font;
    const measured = context.measureText('x').fontBoundingBoxAscent;
    if (Number.isFinite(measured)) ascent = measured;
  }
  // Fonts still loading would measure as a fallback; the layer redraws once they're in.
  const fonts = element.ownerDocument.fonts as FontFaceSet | undefined;
  if (fonts?.status === 'loaded') ascentByFont.set(font, ascent);
  return ascent;
}

/** How far below the top of a word's box its baseline sits. */
function baselineIn(range: Range, rect: DOMRect): number {
  const node = range.startContainer;
  const element = node instanceof Element ? node : node.parentElement;
  const ascent = element ? fontAscent(element) : null;
  if (ascent === null) return rect.height - FALLBACK_BASELINE_FROM_BOTTOM;
  return Math.min(ascent, rect.height);
}

/** Where to draw each underlined word, line by line, relative to `layer` (which holds `root`). */
export function underlineSegments(
  root: HTMLElement,
  layer: HTMLElement,
  tracker: RepeatedWordTracker,
  verses?: ReadonlyMap<number, VerseTextInDom>
): UnderlineSegment[] {
  const found = highlightsInDom(root, tracker, verses);
  if (found.length === 0) return [];
  const origin = layer.getBoundingClientRect();
  return found.flatMap(({ highlight, words }) =>
    PAIR_WORDS.flatMap(word =>
      lineBoxes(words[word]).map((rect, line) => ({
        occurrenceKey: highlight.occurrenceKey,
        word,
        line,
        left: rect.left - origin.left + layer.scrollLeft - layer.clientLeft,
        top: rect.top - origin.top + layer.scrollTop - layer.clientTop,
        width: rect.width,
        height: rect.height,
        baseline: baselineIn(words[word], rect),
      }))
    )
  );
}

/** A wavy line across `width`, along the middle of a {@link WAVE_HEIGHT}-tall box. */
export function wavePath(width: number): string {
  const middle = WAVE_HEIGHT / 2;
  const half = WAVELENGTH / 2;
  const turns = Math.max(1, Math.ceil(width / half));
  let path = `M0 ${middle} Q${half / 2} ${middle - 2.5} ${half} ${middle}`;
  for (let turn = 2; turn <= turns; turn++) path += ` T${turn * half} ${middle}`;
  return path;
}

/**
 * How far below a word's box a pointer still counts as on it: the underline is part of it. The
 * wave now sits inside the box under the baseline, so this only covers a box the browser drew
 * short; it keeps the reach the menu had when the wave hung from the bottom of the box.
 */
const UNDERLINE_REACH = 4;

/** Whether a point is on a line of the editor's text, not just near one. */
function isOnText(root: HTMLElement, x: number, y: number): boolean {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- jsdom has no elementFromPoint
  const element = root.ownerDocument.elementFromPoint?.(x, y);
  const leaf = element?.closest('[data-lexical-text]');
  if (!leaf || !root.contains(leaf)) return false;
  return Array.from(leaf.getClientRects()).some(
    rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
  );
}

interface WordHit {
  found: HighlightInDom;
  word: PairWord;
}

/**
 * The flagged word under a pointer, for the right-click menu (#652). A word box that holds the
 * point wins; the strip under a word, where its underline is drawn, counts only when the point is
 * on no text at all, so a word on the next line is never mistaken for the one above it. A word
 * that is the second of one pair and the first of the next ("the the the") answers for the pair it
 * ends, so removing the repeated word removes the word that was clicked.
 */
export function repeatedWordAt(
  root: HTMLElement,
  tracker: RepeatedWordTracker,
  x: number,
  y: number
): WordHit | null {
  const candidates = highlightsInDom(root, tracker).flatMap(found =>
    PAIR_WORDS.map(word => ({ found, word, boxes: lineBoxes(found.words[word]) }))
  );
  let hit: WordHit | null = null;
  let distance = Infinity;
  for (const { found, word, boxes } of candidates) {
    for (const rect of boxes) {
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      // Line boxes can overlap when the lines are set tight: the nearest middle is the line meant.
      const fromMiddle = Math.abs(y - (rect.top + rect.bottom) / 2);
      if (fromMiddle < distance || (fromMiddle === distance && word === 'second')) {
        hit = { found, word };
        distance = fromMiddle;
      }
    }
  }
  if (hit || isOnText(root, x, y)) return hit;
  for (const { found, word, boxes } of candidates) {
    const under = boxes.some(
      rect =>
        x >= rect.left && x <= rect.right && y > rect.bottom && y <= rect.bottom + UNDERLINE_REACH
    );
    if (under && (!hit || word === 'second')) hit = { found, word };
  }
  return hit;
}
