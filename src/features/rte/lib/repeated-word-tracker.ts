import type { RepeatedWordHighlight, TextSpan } from '@/features/checks/checks.types';
import { greekRoomWords } from '@/features/checks/highlight/repeated-pair';

/** One stretch two versions of a text differ in: `before[start, end)` became `inserted` UTF-16 units. */
export interface TextChange {
  start: number;
  end: number;
  inserted: number;
}

const isHighSurrogate = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * How far apart two texts may be for {@link textChanges} to work out each change. Past it the
 * texts have little in common, and their middle counts as one change.
 */
const MAX_EDIT_DISTANCE = 200;

const EQUAL = 0;
const DELETE = 1;
const INSERT = 2;
type Step = typeof EQUAL | typeof DELETE | typeof INSERT;

/**
 * The shortest way from `a` to `b`, one step per item (Myers' O(ND) diff), or null when they are
 * more than `limit` insertions and deletions apart.
 */
function shortestSteps(a: readonly string[], b: readonly string[], limit: number): Step[] | null {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  const furthest = new Int32Array(2 * max + 3);
  // What `furthest` held before each round, for diagonals -d-1 to d+1, to walk the path back.
  const trace: Int32Array[] = [];
  let rounds = -1;
  search: for (let d = 0; d <= max; d++) {
    if (d > limit) return null;
    trace.push(furthest.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && furthest[offset + k - 1] < furthest[offset + k + 1])
          ? furthest[offset + k + 1]
          : furthest[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      furthest[offset + k] = x;
      if (x >= n && y >= m) {
        rounds = d;
        break search;
      }
    }
  }

  const steps: Step[] = [];
  let x = n;
  let y = m;
  for (let d = rounds; d >= 0; d--) {
    const before = trace[d];
    const at = (k: number) => before[k + d + 1];
    const k = x - y;
    const previous = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const previousX = at(previous);
    const previousY = previousX - previous;
    while (x > previousX && y > previousY) {
      steps.push(EQUAL);
      x--;
      y--;
    }
    if (d > 0) steps.push(x === previousX ? INSERT : DELETE);
    x = previousX;
    y = previousY;
  }
  return steps.reverse();
}

/**
 * Where `after` differs from `before`, as separate changes in `before`'s offsets, in order. A
 * character diff, so edits made in several places (typing while a check runs, an undo that takes
 * back two edits) stay apart. Never splits a letter outside the BMP.
 */
export function textChanges(before: string, after: string): TextChange[] {
  if (before === after) return [];
  const shortest = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shortest && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix++;
  if (prefix > 0 && isHighSurrogate(before.charCodeAt(prefix - 1))) prefix--;
  let suffix = 0;
  while (
    suffix < shortest - prefix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  )
    suffix++;
  if (suffix > 0 && isLowSurrogate(before.charCodeAt(before.length - suffix))) suffix--;

  const removed = Array.from(before.slice(prefix, before.length - suffix));
  const added = Array.from(after.slice(prefix, after.length - suffix));
  const steps = shortestSteps(removed, added, MAX_EDIT_DISTANCE);
  if (!steps) {
    return [
      { start: prefix, end: before.length - suffix, inserted: after.length - suffix - prefix },
    ];
  }

  const changes: TextChange[] = [];
  let change: TextChange | null = null;
  let position = prefix;
  let fromRemoved = 0;
  let fromAdded = 0;
  for (const step of steps) {
    if (step === EQUAL) {
      if (change) changes.push(change);
      change = null;
      position += removed[fromRemoved].length;
      fromRemoved++;
      fromAdded++;
      continue;
    }
    change ??= { start: position, end: position, inserted: 0 };
    if (step === DELETE) {
      change.end += removed[fromRemoved].length;
      position += removed[fromRemoved].length;
      fromRemoved++;
    } else {
      change.inserted += added[fromAdded].length;
      fromAdded++;
    }
  }
  if (change) changes.push(change);
  return changes;
}

/**
 * A span carried through a text's changes. Text typed or deleted before or after it moves it
 * without changing what it covers; a change inside it changes it with its word. Null when a change
 * replaces all of it or reaches over one of its ends, so it can never grow over other words.
 */
export function mapSpan(span: TextSpan, changes: readonly TextChange[]): TextSpan | null {
  let startShift = 0;
  let endShift = 0;
  for (const change of changes) {
    const shift = change.inserted - (change.end - change.start);
    if (change.end <= span.start) {
      startShift += shift;
      endShift += shift;
    } else if (change.start >= span.end) {
      break;
    } else if (
      change.start >= span.start &&
      change.end <= span.end &&
      !(change.start === span.start && change.end === span.end)
    ) {
      endShift += shift;
    } else {
      return null;
    }
  }
  const mapped = { start: span.start + startShift, end: span.end + endShift };
  return mapped.end > mapped.start ? mapped : null;
}

/**
 * The whole word of `text` a carried span stands for, or null when it doesn't stand for exactly
 * one. A word that grew at an edge ("the" typed into "then") is followed whole; a span that now
 * holds a space or reaches into a second word has no word to follow.
 */
export function wholeWordAt(
  text: string,
  span: TextSpan,
  words = greekRoomWords(text)
): TextSpan | null {
  const touched = words.filter(word => word.start < span.end && span.start < word.end);
  return touched.length === 1 ? touched[0] : null;
}

/** Both words of a pair, as spans of one text. */
export interface PairSpans {
  first: TextSpan;
  second: TextSpan;
}

const sameSpan = (a: TextSpan, b: TextSpan) => a.start === b.start && a.end === b.end;

const samePair = (a: PairSpans, b: PairSpans) =>
  sameSpan(a.first, b.first) && sameSpan(a.second, b.second);

const isWord = (words: readonly TextSpan[], span: TextSpan) =>
  words.some(word => word.start === span.start && word.end === span.end);

/**
 * Whether a pair can be drawn on a text: each span exactly one whole word, the first before the
 * second. The last check before anything is underlined, whatever carried the spans there.
 */
export function isPlaceablePair(
  text: string,
  pair: PairSpans,
  words = greekRoomWords(text)
): boolean {
  return (
    pair.first.end <= pair.second.start && isWord(words, pair.first) && isWord(words, pair.second)
  );
}

/** Where the text each change inserted is, in the text after the changes. */
const insertedSpans = (changes: readonly TextChange[]): TextSpan[] => {
  let shift = 0;
  return changes.map(change => {
    const start = change.start + shift;
    shift += change.inserted - (change.end - change.start);
    return { start, end: start + change.inserted };
  });
};

/** Whether every character from `from` to `to` was inserted by the changes, not there before. */
const allInserted = (inserted: readonly TextSpan[], from: number, to: number): boolean => {
  let covered = from;
  for (const span of inserted) {
    if (covered >= to || span.start > covered) break;
    covered = Math.max(covered, span.end);
  }
  return covered >= to;
};

/**
 * Whether a change may start or end at an offset of a text: not inside a word as Greek Room splits
 * words, nor between the two halves of a letter outside the BMP.
 */
function boundaries(text: string): (offset: number) => boolean {
  const inside = new Uint8Array(text.length + 1);
  for (const word of greekRoomWords(text)) inside.fill(1, word.start + 1, word.end);
  for (let offset = 1; offset < text.length; offset++) {
    if (isHighSurrogate(text.charCodeAt(offset - 1)) && isLowSurrogate(text.charCodeAt(offset))) {
      inside[offset] = 1;
    }
  }
  return offset => inside[offset] === 0;
}

/**
 * The ways a diff can line up two versions of a text. Text typed or deleted next to the same text
 * reads the same anywhere along it: "the " pasted before "the the" could be any of the three. So
 * each typed or deleted stretch of {@link textChanges} goes as early and as late as it can without
 * cutting into a word, and one that can only cut into words stays where the diff put it. One
 * alignment when nothing could move. A change that both deletes and types never moves, so the same
 * text pasted right against another edit in one diff (an undo that takes back both) still goes where
 * the diff put it.
 */
function alignmentsOf(before: string, after: string): TextChange[][] {
  const changes = textChanges(before, after);
  let inBefore: ((offset: number) => boolean) | undefined;
  let inAfter: ((offset: number) => boolean) | undefined;
  const early: TextChange[] = [];
  const late: TextChange[] = [];
  let shift = 0;
  for (let index = 0; index < changes.length; index++) {
    const change = changes[index];
    const deleted = change.end - change.start;
    const { inserted } = change;
    const lower = index > 0 ? changes[index - 1].end : 0;
    const upper = index + 1 < changes.length ? changes[index + 1].start : before.length;
    // Where in `before` the change could start: typed or deleted text slides along the same text.
    let first = change.start;
    let last = change.start;
    if (deleted === 0) {
      const at = (offset: number) => after.charCodeAt(offset + shift);
      while (first > lower && at(first - 1) === at(first - 1 + inserted)) first--;
      while (last < upper && at(last) === at(last + inserted)) last++;
    } else if (inserted === 0) {
      const at = (offset: number) => before.charCodeAt(offset);
      while (first > lower && at(first - 1) === at(first - 1 + deleted)) first--;
      while (last + deleted < upper && at(last) === at(last + deleted)) last++;
    }
    // Of those starts, the first and the last that keep every word whole.
    let earliest = -1;
    let latest = -1;
    if (first < last) {
      const wordEdgeBefore = (inBefore ??= boundaries(before));
      const wordEdgeAfter = (inAfter ??= boundaries(after));
      for (let start = first; start <= last; start++) {
        const fits =
          wordEdgeBefore(start) &&
          wordEdgeBefore(start + deleted) &&
          wordEdgeAfter(start + shift) &&
          wordEdgeAfter(start + shift + inserted);
        if (!fits) continue;
        if (earliest < 0) earliest = start;
        latest = start;
      }
    }
    if (earliest < 0) earliest = latest = change.start;
    early.push({ start: earliest, end: earliest + deleted, inserted });
    late.push({ start: latest, end: latest + deleted, inserted });
    shift += inserted - deleted;
  }
  // Two changes moved past each other: keep the diff's own alignment.
  const inOrder = (alignment: TextChange[]) =>
    alignment.every((change, index) => index === 0 || alignment[index - 1].end <= change.start);
  if (!inOrder(early) || !inOrder(late)) return [changes];
  return early.every((change, index) => change.start === late[index].start)
    ? [late]
    : [late, early];
}

/**
 * A pair's words carried from one version of a verse to another, each still one whole word, or
 * null when either can't be followed exactly. A word may grow only by what was typed into it: one
 * joined to a neighbouring word ("In the" to "Inthe") would take in text that was there before,
 * so it ends the flag. So does the same text typed or deleted next to a word, when that leaves
 * which word is which unknown ("the " pasted before "the the"): each way of lining up the two
 * versions that keeps words whole has to carry the pair to the same place. `alignments` hold the
 * edit between the two versions when it is known exactly, rather than worked out with a diff.
 */
export function carryPair(
  before: string,
  after: string,
  pair: PairSpans,
  alignments: ReadonlyArray<readonly TextChange[]> = alignmentsOf(before, after)
): PairSpans | null {
  const words = greekRoomWords(after);
  let carried: PairSpans | null = null;
  for (const changes of alignments) {
    const next = carryThrough(after, words, pair, changes);
    if (!next || (carried && !samePair(carried, next))) return null;
    carried = next;
  }
  return carried;
}

/** A pair's words carried through one way of lining up two versions of a verse. */
function carryThrough(
  after: string,
  words: TextSpan[],
  pair: PairSpans,
  changes: readonly TextChange[]
): PairSpans | null {
  const inserted = insertedSpans(changes);
  const carry = (span: TextSpan) => {
    const mapped = mapSpan(span, changes);
    const word = mapped && wholeWordAt(after, mapped, words);
    if (!mapped || !word) return null;
    return allInserted(inserted, word.start, mapped.start) &&
      allInserted(inserted, mapped.end, word.end)
      ? word
      : null;
  };
  const first = carry(pair.first);
  const second = carry(pair.second);
  if (!first || !second) return null;
  const carried = { first, second };
  return isPlaceablePair(after, carried, words) ? carried : null;
}

/** One verse of the editor's document, as its save path derives it. */
export interface DocumentVerse {
  verseNumber: number;
  text: string;
}

/** A flag where the editor can draw it: both words, in the document's text for its verse. */
export interface PlacedHighlight {
  highlight: RepeatedWordHighlight;
  first: TextSpan;
  second: TextSpan;
}

/** An edit the editor is about to commit, known exactly. */
interface ExpectedChange {
  verseNumber: number;
  before: string;
  after: string;
  change: TextChange;
}

interface Tracked {
  highlight: RepeatedWordHighlight;
  /** Both words in the verse's current text; null once they can't be followed. */
  pair: PairSpans | null;
}

/** The same finding from the same check, whatever the cascade says about it now. */
export const sameCheck = (a: RepeatedWordHighlight, b: RepeatedWordHighlight) =>
  a.verseNumber === b.verseNumber &&
  a.checkedText === b.checkedText &&
  sameSpan(a.first, b.first) &&
  sameSpan(a.second, b.second);

/**
 * Follows repeated-word flags through the edits made after their check (#651).
 *
 * A check reports offsets in the text it ran on, which is behind the editor as soon as the
 * translator types again. Each flag's two words are carried through every change the editor
 * commits with a character diff, so typing elsewhere in the verse never moves an underline onto a
 * neighbouring word, and each stays one whole word: an edit at a word's edge makes it follow the
 * whole word, and a word that can't be followed exactly (deleted, replaced, split, joined to its
 * neighbour, or no longer told apart from the same word typed next to it) drops the flag until the
 * next check. When a verse is back to the text its check ran on (an undo, say), the flags take the
 * check's own offsets again, unless an edit known exactly took it there. Ignored flags are
 * followed too, so "Undo Ignore" puts the underline back where its words are now.
 */
export class RepeatedWordTracker {
  private readonly texts = new Map<number, string>();
  private tracked = new Map<string, Tracked>();
  private expected: ExpectedChange | null = null;

  constructor(verses: readonly DocumentVerse[] = []) {
    this.setDocument(verses);
  }

  /** The flags to follow. One followed already keeps its place unless a new check moved it. */
  setHighlights(highlights: readonly RepeatedWordHighlight[]): void {
    const next = new Map<string, Tracked>();
    for (const highlight of highlights) {
      const known = this.tracked.get(highlight.occurrenceKey);
      next.set(
        highlight.occurrenceKey,
        known && sameCheck(known.highlight, highlight)
          ? { ...known, highlight }
          : this.anchor(highlight)
      );
    }
    this.tracked = next;
  }

  /** The document's verses after a change the editor committed, or after a reload. */
  setDocument(verses: readonly DocumentVerse[]): void {
    const present = new Set<number>();
    for (const { verseNumber, text } of verses) {
      present.add(verseNumber);
      const before = this.texts.get(verseNumber);
      if (before === text) continue;
      this.texts.set(verseNumber, text);
      const { expected } = this;
      const exact =
        expected?.verseNumber === verseNumber &&
        expected.before === before &&
        expected.after === text;
      const alignments =
        before === undefined ? [] : exact ? [[expected.change]] : alignmentsOf(before, text);
      for (const [key, entry] of this.tracked) {
        if (entry.highlight.verseNumber !== verseNumber) continue;
        this.tracked.set(
          key,
          // An edit known exactly is followed even back to the text as checked: a removal that
          // leaves "the the" of "the the the" takes its flag with it.
          before === undefined || (!exact && text === entry.highlight.checkedText)
            ? this.anchor(entry.highlight)
            : { ...entry, pair: entry.pair && carryPair(before, text, entry.pair, alignments) }
        );
      }
    }
    for (const verseNumber of [...this.texts.keys()]) {
      if (!present.has(verseNumber)) this.texts.delete(verseNumber);
    }
  }

  /**
   * Runs `commit`, which changes a verse from `before` to `after` by exactly `change` ("Remove
   * repeated word" deletes known characters, #652). The flags follow that change rather than a
   * diff, which can't tell which of two identical words went, so the removed word's flag drops
   * and no other flag moves onto the words left behind ("the the the"), even when they read as
   * the verse did when it was checked.
   */
  withExpectedChange(
    verseNumber: number,
    before: string,
    after: string,
    change: TextChange,
    commit: () => void
  ): void {
    this.expected = { verseNumber, before, after, change };
    try {
      commit();
    } finally {
      this.expected = null;
    }
  }

  /**
   * Forgets every flag, for when the editor's text can no longer be followed. The next check places
   * them again from scratch.
   */
  clear(): void {
    this.tracked.clear();
  }

  /** The document's text for a verse, as the tracker last saw it. */
  textOf(verseNumber: number): string | undefined {
    return this.texts.get(verseNumber);
  }

  /** The flags to underline: active, in this document, each word still one whole word there. */
  placed(): PlacedHighlight[] {
    const placed: PlacedHighlight[] = [];
    for (const { highlight, pair } of this.tracked.values()) {
      const text = this.texts.get(highlight.verseNumber);
      if (highlight.isActive && pair && text !== undefined && isPlaceablePair(text, pair)) {
        placed.push({ highlight, ...pair });
      }
    }
    return placed.sort(
      (a, b) => a.highlight.verseNumber - b.highlight.verseNumber || a.first.start - b.first.start
    );
  }

  /**
   * Places a flag from its check, through every edit made to the verse since. A check's own
   * offsets must be whole words of the text it checked; anything else is never drawn.
   */
  private anchor(highlight: RepeatedWordHighlight): Tracked {
    const text = this.texts.get(highlight.verseNumber);
    if (text === undefined || !isPlaceablePair(highlight.checkedText, highlight)) {
      return { highlight, pair: null };
    }
    return { highlight, pair: carryPair(highlight.checkedText, text, highlight) };
  }
}
