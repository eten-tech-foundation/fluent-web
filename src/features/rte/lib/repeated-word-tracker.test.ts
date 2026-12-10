import { describe, expect, it } from 'vitest';

import type { RepeatedWordHighlight } from '@/features/checks/checks.types';

import { mapSpan, RepeatedWordTracker, textChanges } from './repeated-word-tracker';

const CHECKED = 'In the the beginning';

const highlight = (over: Partial<RepeatedWordHighlight> = {}): RepeatedWordHighlight => ({
  occurrenceKey: 'GEN 1:1|the the|0',
  verseNumber: 1,
  repeatedWord: 'the the',
  checkedText: CHECKED,
  first: { start: 3, end: 6 },
  second: { start: 7, end: 10 },
  isActive: true,
  ...over,
});

/** The words a placed flag covers in a text, and where the first starts. */
const underlined = (tracker: RepeatedWordTracker, text: string) =>
  tracker
    .placed()
    .map(({ first, second }) => [
      text.slice(first.start, first.end),
      text.slice(second.start, second.end),
      first.start,
    ]);

const trackerFor = (text: string, flags = [highlight()]) => {
  const tracker = new RepeatedWordTracker([{ verseNumber: 1, text }]);
  tracker.setHighlights(flags);
  return tracker;
};

/** Commits each text in turn, the way the editor reports every keystroke. */
const commit = (tracker: RepeatedWordTracker, ...texts: string[]) => {
  for (const text of texts) tracker.setDocument([{ verseNumber: 1, text }]);
};

describe('textChanges', () => {
  it('keeps edits made in two places apart', () => {
    expect(
      textChanges('In the the beginning God created', 'And In the the beginning God created.')
    ).toEqual([
      { start: 0, end: 0, inserted: 4 },
      { start: 32, end: 32, inserted: 1 },
    ]);
    expect(textChanges('same', 'same')).toEqual([]);
  });

  it('never splits a letter outside the BMP', () => {
    expect(textChanges('a\u{1E900}', 'a\u{1E901}')).toEqual([{ start: 1, end: 3, inserted: 2 }]);
  });
});

describe('mapSpan', () => {
  const span = { start: 4, end: 7 };
  const insert = (at: number, length: number) => ({ start: at, end: at, inserted: length });

  it('moves a span with text typed before it, and leaves it alone for text after it', () => {
    expect(mapSpan(span, [insert(0, 2)])).toEqual({ start: 6, end: 9 });
    expect(mapSpan(span, [insert(7, 2)])).toEqual(span);
    expect(mapSpan(span, [insert(0, 2), insert(9, 1)])).toEqual({ start: 6, end: 9 });
  });

  it('does not take in text typed right against either end', () => {
    expect(mapSpan(span, [insert(4, 1)])).toEqual({ start: 5, end: 8 });
    expect(mapSpan(span, [insert(7, 1)])).toEqual(span);
  });

  it('changes with an edit inside it, and is gone with its words', () => {
    expect(mapSpan(span, [{ start: 5, end: 7, inserted: 1 }])).toEqual({ start: 4, end: 6 });
    expect(mapSpan(span, [{ start: 4, end: 7, inserted: 0 }])).toBeNull();
  });

  it('never grows over an edit that reaches past one of its ends or replaces it', () => {
    expect(mapSpan(span, [{ start: 0, end: 12, inserted: 20 }])).toBeNull();
    expect(mapSpan(span, [{ start: 2, end: 5, inserted: 1 }])).toBeNull();
    expect(mapSpan(span, [{ start: 6, end: 9, inserted: 0 }])).toBeNull();
    expect(mapSpan(span, [{ start: 4, end: 7, inserted: 3 }])).toBeNull();
  });
});

describe('RepeatedWordTracker', () => {
  it('places a flag on its words when the verse reads as checked', () => {
    expect(underlined(trackerFor(CHECKED), CHECKED)).toEqual([['the', 'the', 3]]);
  });

  it('keeps the underline on its words while the translator types elsewhere in the verse', () => {
    const tracker = trackerFor(CHECKED);
    const steps = [
      'And In the the beginning',
      'And In the the beginning God',
      'Ad In the the beginning God',
    ];
    for (const text of steps) {
      commit(tracker, text);
      expect(underlined(tracker, text).map(([first, second]) => [first, second])).toEqual([
        ['the', 'the'],
      ]);
    }
    expect(underlined(tracker, steps[2])).toEqual([['the', 'the', 6]]);
  });

  it('places a check that lands after edits on both sides of the pair on the words alone', () => {
    const checked = 'In the the beginning God created';
    const text = 'And In the the beginning God created.';
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text }]);
    tracker.setHighlights([highlight({ checkedText: checked })]);

    expect(underlined(tracker, text)).toEqual([['the', 'the', 7]]);
  });

  it('drops a flag whose word was deleted before its check landed, whatever else was typed', () => {
    const checked = 'In the the beginning God created';
    const text = 'In the beginning God created the worl';
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text }]);
    tracker.setHighlights([highlight({ checkedText: checked })]);

    expect(tracker.placed()).toEqual([]);
  });

  it('finds the words again after a remount with edits in two places', () => {
    const text = 'So In the the beginning, God';
    // A remount, or a switch between Chapter and Pericope View: a new tracker, the check's flags.
    const remounted = new RepeatedWordTracker([{ verseNumber: 1, text }]);
    remounted.setHighlights([highlight()]);

    expect(underlined(remounted, text)).toEqual([['the', 'the', 6]]);
  });

  it('finds the words of a verse checked with spaces around it that the editor trims', () => {
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text: CHECKED }]);
    tracker.setHighlights([
      highlight({
        checkedText: `  ${CHECKED}  `,
        first: { start: 5, end: 8 },
        second: { start: 9, end: 12 },
      }),
    ]);

    expect(underlined(tracker, CHECKED)).toEqual([['the', 'the', 3]]);
  });

  it('follows an undo that takes back edits made in two places at once', () => {
    const tracker = trackerFor(CHECKED);
    commit(tracker, 'And In the the beginning God', 'And In the the beginning God was');
    // One commit that changes both ends of the verse.
    commit(tracker, 'So In the the beginning');

    expect(underlined(tracker, 'So In the the beginning')).toEqual([['the', 'the', 6]]);
  });

  it('follows a word edited at its edge whole, never part of it', () => {
    const tracker = trackerFor(CHECKED);
    commit(tracker, 'In the then beginning');
    expect(underlined(tracker, 'In the then beginning')).toEqual([['the', 'then', 3]]);

    const said = trackerFor('He said said it', [
      highlight({
        checkedText: 'He said said it',
        repeatedWord: 'said said',
        first: { start: 3, end: 7 },
        second: { start: 8, end: 12 },
      }),
    ]);
    commit(said, 'He said usaid it', 'He said unsaid it');
    expect(underlined(said, 'He said unsaid it')).toEqual([['said', 'unsaid', 3]]);
  });

  it('never underlines across a space when the same word is typed again next to the pair', () => {
    const tracker = trackerFor(CHECKED);
    const keystrokes = [
      'In tthe the beginning',
      'In ththe the beginning',
      'In thethe the beginning',
      'In the the the beginning',
    ];
    for (const text of keystrokes) {
      commit(tracker, text);
      for (const [first, second] of underlined(tracker, text)) {
        expect(first).toMatch(/^\p{L}+$/u);
        expect(second).toMatch(/^\p{L}+$/u);
      }
    }
    const last = underlined(tracker, keystrokes[3]);
    expect(last.every(([first, second]) => first === 'the' && second === 'the')).toBe(true);
  });

  it('drops the flag when the same word pasted next to it leaves which word is which unknown', () => {
    // "the " pasted before the pair, between its words or after it: the text reads the same.
    const tracker = trackerFor(CHECKED);
    commit(tracker, 'In the the the beginning');
    expect(tracker.placed()).toEqual([]);

    // Pasted away from the pair, it only moves the underline along.
    const elsewhere = trackerFor(CHECKED);
    commit(elsewhere, 'the In the the beginning');
    expect(underlined(elsewhere, 'the In the the beginning')).toEqual([['the', 'the', 7]]);
  });

  it('drops the flag for the same word pasted next to it along with an edit elsewhere', () => {
    // One commit with both (an undo that takes back two edits), or a check landing after both.
    const pasted = 'In the the the beginning.';
    const tracker = trackerFor(CHECKED);
    commit(tracker, pasted);
    expect(tracker.placed()).toEqual([]);

    const late = new RepeatedWordTracker([{ verseNumber: 1, text: pasted }]);
    late.setHighlights([highlight()]);
    expect(late.placed()).toEqual([]);
  });

  it('keeps the flag for text typed or deleted next to it that only shares letters with its words', () => {
    // "true " ends like "the ", and "to " starts like it: a diff can read either as typed into a
    // word of the pair, but only one reading keeps every word whole.
    const typed = 'In the the true beginning';
    const tracker = trackerFor(CHECKED);
    commit(tracker, typed);
    expect(underlined(tracker, typed)).toEqual([['the', 'the', 3]]);

    // Checked with "true " in it, then that word deleted (a double-click and Delete).
    const checked = trackerFor(typed, [highlight({ checkedText: typed })]);
    commit(checked, CHECKED);
    expect(underlined(checked, CHECKED)).toEqual([['the', 'the', 3]]);

    const before = trackerFor(CHECKED);
    commit(before, 'In to the the beginning');
    expect(underlined(before, 'In to the the beginning')).toEqual([['the', 'the', 6]]);
  });

  it('follows a removal known exactly, even when it leaves the verse as it was checked', () => {
    const tracker = trackerFor(CHECKED);
    // "the " typed after the pair, one key at a time: the underline stays on the first two.
    const typed = 'In the the the beginning';
    commit(tracker, 'In the the tbeginning', 'In the the thbeginning', 'In the the thebeginning');
    commit(tracker, typed);
    expect(underlined(tracker, typed)).toEqual([['the', 'the', 3]]);

    // "Remove repeated word" on that flag deletes its second word and the space before it.
    tracker.withExpectedChange(1, typed, CHECKED, { start: 6, end: 10, inserted: 0 }, () =>
      commit(tracker, CHECKED)
    );
    expect(tracker.placed()).toEqual([]);
  });

  it('drops the flag when a word is joined to a word outside the pair', () => {
    const before = trackerFor(CHECKED);
    commit(before, 'Inthe the beginning');
    expect(before.placed()).toEqual([]);

    const after = trackerFor(CHECKED);
    commit(after, 'In the thebeginning');
    expect(after.placed()).toEqual([]);
  });

  it('drops the flag when the space between the words is deleted', () => {
    const tracker = trackerFor(CHECKED);
    commit(tracker, 'In thethe beginning');
    expect(tracker.placed()).toEqual([]);
  });

  it('never places a flag whose offsets are not whole words of the text', () => {
    const tracker = trackerFor(CHECKED, [highlight({ first: { start: 3, end: 5 } })]);
    expect(tracker.placed()).toEqual([]);
    const spanning = trackerFor(CHECKED, [highlight({ first: { start: 2, end: 6 } })]);
    expect(spanning.placed()).toEqual([]);
  });

  it('drops the underline when one of the words is deleted', () => {
    const tracker = trackerFor(CHECKED);
    commit(tracker, 'In the beginning');
    expect(tracker.placed()).toEqual([]);
  });

  it('puts the underline back when an undo restores the text as checked', () => {
    const tracker = trackerFor(CHECKED);
    commit(tracker, 'In the beginning', CHECKED);
    expect(underlined(tracker, CHECKED)).toEqual([['the', 'the', 3]]);
  });

  it('does not place an ignored flag, and places it where its words are now when it comes back', () => {
    const tracker = trackerFor(CHECKED, [highlight({ isActive: false })]);
    expect(tracker.placed()).toEqual([]);
    const text = 'Lo, In the the beginning';
    commit(tracker, text);
    tracker.setHighlights([highlight({ isActive: true })]);
    expect(underlined(tracker, text)).toEqual([['the', 'the', 7]]);
  });

  it('only places flags of verses in its document', () => {
    const tracker = trackerFor(CHECKED, [highlight({ verseNumber: 2 })]);
    expect(tracker.placed()).toEqual([]);
    tracker.setDocument([
      { verseNumber: 1, text: CHECKED },
      { verseNumber: 2, text: CHECKED },
    ]);
    expect(tracker.placed()).toHaveLength(1);
    tracker.setDocument([{ verseNumber: 1, text: CHECKED }]);
    expect(tracker.placed()).toEqual([]);
  });

  it('takes the new offsets of a new check of the same occurrence', () => {
    const tracker = trackerFor(CHECKED);
    const text = 'Now In the the beginning';
    commit(tracker, text);
    tracker.setHighlights([
      highlight({
        checkedText: text,
        first: { start: 7, end: 10 },
        second: { start: 11, end: 14 },
      }),
    ]);
    expect(underlined(tracker, text)).toEqual([['the', 'the', 7]]);
  });

  it('drops every flag when told the text can no longer be followed, and places them on the next check', () => {
    const tracker = trackerFor(CHECKED);
    tracker.clear();
    expect(tracker.placed()).toEqual([]);

    // The next check reports the same flag on the same checked text.
    tracker.setHighlights([highlight()]);
    expect(underlined(tracker, CHECKED)).toEqual([['the', 'the', 3]]);
  });
});
