import { createRef } from 'react';

import {
  Editorial,
  type EditorRef,
  type SelectionRange,
} from '@eten-tech-foundation/platform-editor';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import type { RepeatedWordHighlight } from '@/features/checks/checks.types';

import { EDITOR_SELECTOR } from './editor-dom';
import { pericopeVersesToUsj, usjToPericopeVerses, type PericopeVerseText } from './pericope-usj';
import {
  canRemoveSecondWord,
  documentOffsetAt,
  planRemoval,
  removalSpan,
  removeRepeatedWord,
  selectionWithinPair,
} from './repeated-word-fixes';
import { RepeatedWordTracker } from './repeated-word-tracker';
import { usjVerseTexts } from './usj-verse-text';
import { readVerseTexts } from './verse-text-dom';

import type { HighlightInDom } from './repeated-word-layout';
import type { Usj } from '@eten-tech-foundation/scripture-utilities';

// Lexical picks its beforeinput path at import time by probing InputEvent for getTargetRanges,
// which jsdom lacks, so the patch has to exist before Lexical loads.
const originalTargetRanges = vi.hoisted(() => {
  const original = Object.getOwnPropertyDescriptor(InputEvent.prototype, 'getTargetRanges');
  Object.defineProperty(InputEvent.prototype, 'getTargetRanges', {
    configurable: true,
    value: () => [],
  });
  return original;
});
afterAll(() => {
  if (originalTargetRanges)
    Object.defineProperty(InputEvent.prototype, 'getTargetRanges', originalTargetRanges);
  else Reflect.deleteProperty(InputEvent.prototype, 'getTargetRanges');
});

const pair = (first: [number, number], second: [number, number]) => ({
  first: { start: first[0], end: first[1] },
  second: { start: second[0], end: second[1] },
});

describe('canRemoveSecondWord', () => {
  it('takes two whole words that read the same, with only whitespace between them', () => {
    expect(canRemoveSecondWord('In the the beginning', pair([3, 6], [7, 10]))).toBe(true);
    expect(canRemoveSecondWord('The  the end', pair([0, 3], [5, 8]))).toBe(true);
  });

  it('refuses a word edited since its check: letters typed against it make another word', () => {
    expect(canRemoveSecondWord('In the theme beginning', pair([3, 6], [7, 10]))).toBe(false);
    expect(canRemoveSecondWord('He said unsaid it', pair([3, 7], [10, 14]))).toBe(false);
    expect(canRemoveSecondWord('In they the beginning', pair([3, 6], [8, 11]))).toBe(false);
    expect(canRemoveSecondWord('the the2 end', pair([0, 3], [4, 7]))).toBe(false);
  });

  it('refuses words that no longer read the same, or anything but whitespace between them', () => {
    expect(canRemoveSecondWord('In the then beginning', pair([3, 6], [7, 11]))).toBe(false);
    expect(canRemoveSecondWord('the, the', pair([0, 3], [5, 8]))).toBe(false);
    expect(canRemoveSecondWord('caf\u00E9 cafe\u0301', pair([0, 4], [5, 10]))).toBe(false);
    expect(canRemoveSecondWord('the the', pair([0, 3], [0, 3]))).toBe(false);
  });
});

const rowsUsj = (rows: PericopeVerseText[]) => pericopeVersesToUsj(rows, 1, 'GEN');
const verseOf = (rows: PericopeVerseText[], verseNumber = 1) => {
  const verse = usjVerseTexts(rowsUsj(rows)).get(verseNumber);
  if (!verse) throw new Error('no verse');
  return verse;
};

describe('removalSpan', () => {
  it('takes the second word and the space before it', () => {
    const verse = verseOf([{ verseNumber: 1, text: 'In the the beginning', markers: null }]);
    expect(removalSpan(verse, pair([3, 6], [7, 10]))).toEqual({ start: 6, end: 10 });
  });

  it('takes the space after the word when it starts a paragraph, never the paragraph break', () => {
    const verse = verseOf([
      {
        verseNumber: 1,
        text: 'The waters waters rose high.',
        markers: { paragraphs: [{ marker: 'q1', offset: 11 }] },
      },
    ]);
    expect(removalSpan(verse, pair([4, 10], [11, 17]))).toEqual({ start: 11, end: 18 });
  });

  it('refuses a word alone in its paragraph, which would leave an empty line', () => {
    const verse = verseOf([
      {
        verseNumber: 1,
        text: 'Go up to to the hill.',
        markers: {
          paragraphs: [
            { marker: 'q1', offset: 9 },
            { marker: 'q2', offset: 12 },
          ],
        },
      },
    ]);
    expect(verse.text).toBe('Go up to to the hill.');
    expect(removalSpan(verse, pair([6, 8], [9, 11]))).toBeNull();
  });

  it('refuses when a note stands between the words', () => {
    const usj = {
      type: 'USJ',
      version: '3.1',
      content: [
        {
          type: 'para',
          marker: 'p',
          content: [
            { type: 'verse', marker: 'v', number: '1' },
            'He said ',
            { type: 'note', marker: 'f', caller: '+', content: ['a note'] },
            ' said it.',
          ],
        },
      ],
    } as unknown as Usj;
    const verse = usjVerseTexts(usj).get(1);
    if (!verse) throw new Error('no verse');
    expect(verse.text).toBe('He said  said it.');
    expect(removalSpan(verse, pair([3, 7], [9, 13]))).toBeNull();
  });

  it('refuses when a note ends the line before the line the second word starts', () => {
    const lines = (...endOfFirst: unknown[]) => {
      const usj = {
        type: 'USJ',
        version: '3.1',
        content: [
          {
            type: 'para',
            marker: 'p',
            content: [{ type: 'verse', marker: 'v', number: '1' }, 'He said', ...endOfFirst],
          },
          { type: 'para', marker: 'q1', content: ['said it.'] },
        ],
      } as unknown as Usj;
      const verse = usjVerseTexts(usj).get(1);
      if (!verse) throw new Error('no verse');
      expect(verse.text).toBe('He said said it.');
      return verse;
    };
    const saidSaid = pair([3, 7], [8, 12]);

    expect(removalSpan(lines(), saidSaid)).toEqual({ start: 8, end: 13 });
    expect(removalSpan(lines(' '), saidSaid)).toEqual({ start: 8, end: 13 });
    expect(
      removalSpan(lines({ type: 'note', marker: 'f', caller: '+', content: ['a note'] }), saidSaid)
    ).toBeNull();
  });
});

describe('selectionWithinPair', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.getSelection()?.removeAllRanges();
  });

  /** "In the the beginning" (or `content`) in the DOM, with the ranges of its two words. */
  function setup(
    content = 'In the the beginning',
    firstWord: [number, number] = [3, 6],
    secondWord: [number, number] = [7, 10]
  ) {
    const text = document.createTextNode(content);
    document.body.append(text);
    const word = (start: number, end: number) => {
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, end);
      return range;
    };
    const found = {
      words: { first: word(...firstWord), second: word(...secondWord) },
    } as unknown as HighlightInDom;
    const select = (start: number, end: number) => {
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(word(start, end));
      return selectionWithinPair(found, document.getSelection());
    };
    /** A selection in several ranges, as Firefox holds one (jsdom keeps only the first). */
    const selectRanges = (...ranges: Array<[number, number]>) =>
      selectionWithinPair(found, {
        rangeCount: ranges.length,
        isCollapsed: false,
        getRangeAt: (index: number) => word(...ranges[index]),
      } as unknown as Selection);
    return { select, selectRanges, found };
  }

  it('takes no selection, or one on the pair', () => {
    const { select, found } = setup();
    expect(selectionWithinPair(found, document.getSelection())).toBe(true);
    expect(select(3, 10)).toBe(true);
    expect(select(7, 10)).toBe(true);
  });

  it('leaves out whitespace at the edges: a double-click on the second word selects its space', () => {
    const { select } = setup();
    expect(select(7, 11)).toBe(true);
    expect(select(2, 6)).toBe(true);
  });

  it('refuses a selection that takes in other words', () => {
    const { select } = setup();
    expect(select(7, 12)).toBe(false);
    expect(select(0, 6)).toBe(false);
  });

  it('refuses a selection of only the space between the words, or beside them: it takes in neither word', () => {
    const { select, selectRanges } = setup();
    expect(select(6, 7)).toBe(false);
    expect(select(2, 3)).toBe(false);
    expect(select(10, 11)).toBe(false);
    expect(selectRanges([6, 7], [12, 12])).toBe(false);
    // One letter of a word is enough, and so is a word in one range with the space in another.
    expect(select(8, 9)).toBe(true);
    expect(selectRanges([3, 6], [6, 7])).toBe(true);
  });

  it('refuses a selection of only the punctuation between the words', () => {
    const { select } = setup('the, the', [0, 3], [5, 8]);
    expect(select(3, 4)).toBe(false);
    expect(select(3, 5)).toBe(false);
    expect(select(0, 8)).toBe(true);
    expect(select(3, 8)).toBe(true);
  });

  it('checks every range of a selection held in several, not just the first', () => {
    const { selectRanges } = setup();
    expect(selectRanges([3, 6], [11, 20])).toBe(false);
    expect(selectRanges([3, 6], [7, 11])).toBe(true);
    expect(selectRanges([3, 6], [12, 12])).toBe(true);
  });
});

/** The real editor, its document and a tracker following it, the way the rich text editors set it up. */
async function renderEditor(rows: PericopeVerseText[], flags: RepeatedWordHighlight[]) {
  const ref = createRef<EditorRef>();
  const usj = rowsUsj(rows);
  const tracker = new RepeatedWordTracker(usjToPericopeVerses(usj));
  tracker.setHighlights(flags);
  const onUsjChange = vi.fn((next: Usj) => tracker.setDocument(usjToPericopeVerses(next)));
  const { container } = render(
    <Editorial
      ref={ref}
      defaultUsj={usj}
      options={{ hasExternalUI: true, textDirection: 'auto' }}
      onUsjChange={onUsjChange}
    />
  );
  await waitFor(() => expect(container.querySelector('[data-marker="v"]')).not.toBeNull());
  const root = container.querySelector<HTMLElement>(EDITOR_SELECTOR);
  if (!root || !ref.current) throw new Error('editor did not mount');
  return { root, editor: ref.current, tracker, onUsjChange };
}

const flag = (text: string, word: string, ordinal = 0, verseNumber = 1): RepeatedWordHighlight => {
  let start = -1;
  for (let found = 0; found <= ordinal; found++) start = text.indexOf(`${word} ${word}`, start + 1);
  return {
    occurrenceKey: `GEN 1:${verseNumber}|${word} ${word}|${ordinal}`,
    verseNumber,
    repeatedWord: `${word} ${word}`,
    checkedText: text,
    first: { start, end: start + word.length },
    second: { start: start + word.length + 1, end: start + 2 * word.length + 1 },
    isActive: true,
  };
};

/** Verse 1's text in the documents `pericopeVersesToUsj` builds: after the chapter and verse numbers. */
const VERSE_ONE = '$.content[1].content[1]';

/** Puts the editor's selection somewhere, as a click or a drag would. */
async function select(editor: EditorRef, selection: SelectionRange) {
  await act(async () => {
    editor.setSelection(selection);
    editor.getSelection();
  });
}

/**
 * Types at the editor's caret. (jsdom moves the selection to the start of an element it focuses,
 * so the editor isn't focused first: the input goes to the caret the editor holds.)
 */
async function typeAt(root: HTMLElement, data: string) {
  await act(async () => {
    fireEvent(
      root,
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertReplacementText',
        data,
      })
    );
  });
}

const savedTexts = (editor: EditorRef) =>
  Object.fromEntries(
    usjToPericopeVerses(editor.getUsj() as Usj).map(row => [row.verseNumber, row.text])
  );

describe('removeRepeatedWord in the real editor', () => {
  const ROWS: PericopeVerseText[] = [
    { verseNumber: 1, text: 'In the the beginning', markers: null },
    { verseNumber: 2, text: 'God said it.', markers: null },
  ];

  it('deletes the second word and the space before it as one local edit, which undo takes back', async () => {
    const target = flag(ROWS[0].text, 'the');
    const { root, editor, tracker, onUsjChange } = await renderEditor(ROWS, [target]);

    let removed = false;
    await act(async () => {
      removed = removeRepeatedWord(editor, root, tracker, target);
    });

    expect(removed).toBe(true);
    expect(savedTexts(editor)).toEqual({ 1: 'In the beginning', 2: 'God said it.' });
    // Reported like any edit, so the drafting page saves it; the flag's underline goes at once.
    expect(usjToPericopeVerses(onUsjChange.mock.lastCall?.[0] as Usj)[0].text).toBe(
      'In the beginning'
    );
    expect(tracker.placed()).toEqual([]);

    await act(async () => {
      editor.undo();
    });
    expect(savedTexts(editor)).toEqual({ 1: 'In the the beginning', 2: 'God said it.' });
  });

  it('counts its offsets as applyUpdate does, through verse numbers and paragraphs', async () => {
    const rows: PericopeVerseText[] = [
      { verseNumber: 1, text: 'First verse.', markers: null },
      {
        verseNumber: 2,
        text: 'The waters waters rose high.',
        markers: { paragraphs: [{ marker: 'q1', offset: 11 }] },
      },
    ];
    const target = flag(rows[1].text, 'waters', 0, 2);
    const { root, editor, tracker } = await renderEditor(rows, [target]);
    const plan = planRemoval(root, editor.getUsj(), tracker, target);
    expect(plan?.span).toEqual({ start: 11, end: 18 });

    await act(async () => {
      expect(removeRepeatedWord(editor, root, tracker, target)).toBe(true);
    });

    expect(savedTexts(editor)).toEqual({ 1: 'First verse.', 2: 'The waters rose high.' });
    expect(usjToPericopeVerses(editor.getUsj() as Usj)[1].markers).toEqual({
      paragraphs: [{ marker: 'q1', offset: 11 }],
    });
  });

  it('leaves the caret where the word was when the right-click left it inside the word', async () => {
    const target = flag(ROWS[0].text, 'the');
    const { root, editor, tracker } = await renderEditor(ROWS, [target]);
    // Inside the second "the", where a right-click puts the caret.
    await select(editor, { start: { jsonPath: VERSE_ONE, offset: 8 } });

    await act(async () => {
      expect(removeRepeatedWord(editor, root, tracker, target)).toBe(true);
    });

    expect(editor.getSelection()).toEqual({ start: { jsonPath: VERSE_ONE, offset: 6 } });
    await typeAt(root, 'X');
    expect(savedTexts(editor)[1]).toBe('In theX beginning');
  });

  it('selects nothing after removing a selected word, so typing loses nothing of the next word', async () => {
    const target = flag(ROWS[0].text, 'the');
    const { root, editor, tracker } = await renderEditor(ROWS, [target]);
    // The second "the" selected, as a double-click leaves it.
    await select(editor, {
      start: { jsonPath: VERSE_ONE, offset: 7 },
      end: { jsonPath: VERSE_ONE, offset: 10 },
    });

    await act(async () => {
      expect(removeRepeatedWord(editor, root, tracker, target)).toBe(true);
    });

    expect(editor.getSelection()).toEqual({ start: { jsonPath: VERSE_ONE, offset: 6 } });
    await typeAt(root, 'X');
    expect(savedTexts(editor)[1]).toBe('In theX beginning');
  });

  it('removes a pair that ends a verse without an error, and undo and redo each take one step', async () => {
    const rows: PericopeVerseText[] = [
      { verseNumber: 1, text: 'In the beginning God said said', markers: null },
      { verseNumber: 2, text: 'Next verse.', markers: null },
    ];
    const target = flag(rows[0].text, 'said');
    const { root, editor, tracker } = await renderEditor(rows, [target]);
    await select(editor, { start: { jsonPath: VERSE_ONE, offset: 28 } });

    await act(async () => {
      expect(removeRepeatedWord(editor, root, tracker, target)).toBe(true);
    });
    expect(savedTexts(editor)).toEqual({ 1: 'In the beginning God said', 2: 'Next verse.' });
    expect(editor.getSelection()).toEqual({ start: { jsonPath: VERSE_ONE, offset: 25 } });

    await act(async () => {
      editor.undo();
    });
    expect(savedTexts(editor)[1]).toBe('In the beginning God said said');
    await act(async () => {
      editor.redo();
    });
    expect(savedTexts(editor)[1]).toBe('In the beginning God said');
  });

  it('leaves the caret at the start of the line when the word it removes started the line', async () => {
    const rows: PericopeVerseText[] = [
      {
        verseNumber: 1,
        text: 'Go up to to the hill.',
        markers: { paragraphs: [{ marker: 'q1', offset: 9 }] },
      },
      { verseNumber: 2, text: 'God said it.', markers: null },
    ];
    const target = flag(rows[0].text, 'to');
    const { root, editor, tracker } = await renderEditor(rows, [target]);
    const SECOND_LINE = '$.content[2].content[0]';
    // Inside the second "to", which starts the second line.
    await select(editor, { start: { jsonPath: SECOND_LINE, offset: 1 } });

    await act(async () => {
      expect(removeRepeatedWord(editor, root, tracker, target)).toBe(true);
    });

    // Not at the top of the document, before the chapter number, where the delta leaves it.
    expect(editor.getSelection()).toEqual({ start: { jsonPath: SECOND_LINE, offset: 0 } });
    await typeAt(root, 'X');
    const rowsNow = usjToPericopeVerses(editor.getUsj() as Usj);
    expect(rowsNow[0].text).toBe('Go up to Xthe hill.');
    expect(rowsNow[0].markers?.paragraphs).toContainEqual({ marker: 'q1', offset: 9 });

    // Typing and the removal are two undo steps: the first takes the "X" back, the second the word.
    await act(async () => {
      editor.undo();
      editor.undo();
    });
    expect(savedTexts(editor)[1]).toBe('Go up to to the hill.');
  });

  it('deletes nothing when the editor cannot put the caret where the word starts', async () => {
    const target = flag(ROWS[0].text, 'the');
    const { root, editor, tracker } = await renderEditor(ROWS, [target]);
    await select(editor, { start: { jsonPath: VERSE_ONE, offset: 8 } });
    // setSelection does nothing when the editor can't map a point: the caret would stay inside
    // the word and end up in the next one after the delta.
    const applyUpdate = vi.fn();
    const lost: EditorRef = { ...editor, setSelection: () => {}, applyUpdate };

    let removed = true;
    await act(async () => {
      removed = removeRepeatedWord(lost, root, tracker, target);
    });

    expect(removed).toBe(false);
    expect(applyUpdate).not.toHaveBeenCalled();
    expect(savedTexts(editor)[1]).toBe('In the the beginning');
  });

  it('takes back only its own change, even when undo would take back the edit before it too', async () => {
    const target = flag(ROWS[0].text, 'the');
    const { root, editor, tracker } = await renderEditor(ROWS, [target]);
    // The translator's last edit, in verse 2.
    await act(async () => {
      editor.applyUpdate([{ retain: 23 }, { insert: 'So ' }], 'local');
    });
    const saved = usjToPericopeVerses(editor.getUsj() as Usj);
    expect(saved[1].text).toBe('So God said it.');
    // A delta one character too long, and an undo that goes one step too far, as it would if the
    // editor had never recorded the delta. (The first undo is committed before the second: two
    // undos still pending together would lose the second one's history tag in Lexical.)
    const overshooting: EditorRef = {
      ...editor,
      applyUpdate: (ops, source) => {
        const [retain, remove] = ops;
        editor.applyUpdate([retain, { delete: (remove.delete as number) + 1 }], source);
      },
      undo: () => {
        editor.undo();
        editor.getSelection();
        editor.undo();
      },
    };

    let removed = true;
    await act(async () => {
      removed = removeRepeatedWord(overshooting, root, tracker, target);
    });

    expect(removed).toBe(false);
    expect(usjToPericopeVerses(editor.getUsj() as Usj)).toEqual(saved);
  });

  it('takes the removal back when the caret cannot be put back where the word was', async () => {
    const rows: PericopeVerseText[] = [
      {
        verseNumber: 1,
        text: 'Go up to to the hill.',
        markers: { paragraphs: [{ marker: 'q1', offset: 9 }] },
      },
    ];
    const target = flag(rows[0].text, 'to');
    const { root, editor, tracker } = await renderEditor(rows, [target]);
    const saved = usjToPericopeVerses(editor.getUsj() as Usj);
    // The editor puts the caret where the word starts before the delta, but not after it.
    let calls = 0;
    const once: EditorRef = {
      ...editor,
      setSelection: selection => {
        calls++;
        if (calls === 1) editor.setSelection(selection);
      },
    };

    let removed = true;
    await act(async () => {
      removed = removeRepeatedWord(once, root, tracker, target);
    });

    expect(removed).toBe(false);
    expect(usjToPericopeVerses(editor.getUsj() as Usj)).toEqual(saved);
    expect(editor.getSelection()).toEqual({
      start: { jsonPath: '$.content[2].content[0]', offset: 0 },
    });
  });

  it('takes back a delta that merges two lines, though the words read as planned', async () => {
    const rows: PericopeVerseText[] = [
      {
        verseNumber: 1,
        text: 'The waters waters rose high.',
        markers: { paragraphs: [{ marker: 'q1', offset: 11 }] },
      },
    ];
    const target = flag(rows[0].text, 'waters');
    const { root, editor, tracker } = await renderEditor(rows, [target]);
    // The translator deleted the space that ended the first line. The saved row doesn't change
    // (each line is trimmed), but now the lines meet with no space between them.
    await act(async () => {
      editor.applyUpdate([{ retain: 12 }, { delete: 1 }], 'local');
    });
    expect(JSON.stringify(editor.getUsj())).toContain('"The waters"]');
    const saved = usjToPericopeVerses(editor.getUsj() as Usj);
    expect(saved[0].text).toBe('The waters waters rose high.');
    expect(saved[0].markers?.paragraphs).toContainEqual({ marker: 'q1', offset: 11 });
    // A delta one place early takes the line break instead of the space after the word, and the
    // text then reads as planned: "The waters rose high.", on one line.
    const early: EditorRef = {
      ...editor,
      applyUpdate: (ops, source) => {
        const [retain, ...rest] = ops;
        editor.applyUpdate([{ retain: (retain.retain as number) - 1 }, ...rest], source);
      },
    };

    let removed = true;
    await act(async () => {
      removed = removeRepeatedWord(early, root, tracker, target);
    });

    expect(removed).toBe(false);
    expect(usjToPericopeVerses(editor.getUsj() as Usj)).toEqual(saved);
  });

  it('deletes nothing when letters were typed against the second word since the check', async () => {
    const target = flag(ROWS[0].text, 'the');
    const { root, editor, tracker } = await renderEditor(ROWS, [target]);
    await act(async () => {
      editor.applyUpdate([{ retain: 12 }, { insert: 'n' }], 'local');
    });
    expect(savedTexts(editor)[1]).toBe('In the then beginning');

    let removed = true;
    await act(async () => {
      removed = removeRepeatedWord(editor, root, tracker, target);
    });
    expect(removed).toBe(false);
    expect(savedTexts(editor)[1]).toBe('In the then beginning');
  });

  it('leaves no underline on the words left behind when a word of three goes', async () => {
    const rows: PericopeVerseText[] = [
      { verseNumber: 1, text: 'Go the the the way.', markers: null },
    ];
    const flags = [flag(rows[0].text, 'the', 0), flag(rows[0].text, 'the', 1)];
    const { root, editor, tracker } = await renderEditor(rows, flags);

    await act(async () => {
      expect(removeRepeatedWord(editor, root, tracker, flags[0])).toBe(true);
    });

    expect(savedTexts(editor)[1]).toBe('Go the the way.');
    expect(tracker.placed()).toEqual([]);
  });

  it('refuses a word alone in its paragraph', async () => {
    const rows: PericopeVerseText[] = [
      {
        verseNumber: 1,
        text: 'Go up to to the hill.',
        markers: {
          paragraphs: [
            { marker: 'q1', offset: 9 },
            { marker: 'q2', offset: 12 },
          ],
        },
      },
    ];
    const target = flag(rows[0].text, 'to');
    const { root, editor, tracker } = await renderEditor(rows, [target]);
    expect(planRemoval(root, editor.getUsj(), tracker, target)).toBeNull();
  });

  it('refuses when the DOM and the document disagree about where the words are', async () => {
    const usj = {
      type: 'USJ',
      version: '3.1',
      content: [
        {
          type: 'para',
          marker: 'p',
          content: [
            { type: 'verse', marker: 'v', number: '1' },
            'Praise ',
            { type: 'char', marker: 'nd', content: ['\u00A0Lord'] },
            ' said said it.',
          ],
        },
      ],
    } as unknown as Usj;
    const ref = createRef<EditorRef>();
    const onUsjChange = vi.fn<(next: Usj) => void>();
    const { container } = render(
      <Editorial
        ref={ref}
        defaultUsj={usj}
        options={{ hasExternalUI: true, textDirection: 'auto' }}
        onUsjChange={onUsjChange}
      />
    );
    await waitFor(() => expect(container.querySelector('[data-marker="v"]')).not.toBeNull());
    const root = container.querySelector<HTMLElement>(EDITOR_SELECTOR);
    const editor = ref.current;
    if (!root || !editor) throw new Error('editor did not mount');
    // An edit at the end, so the document is the one the editor exports.
    await act(async () => {
      editor.applyUpdate([{ retain: 27 }, { insert: '!' }], 'local');
    });
    const exported = editor.getUsj() as Usj;
    const text = usjToPericopeVerses(exported)[0].text;
    expect(text).toBe('Praise Lord said said it.!');
    const tracker = new RepeatedWordTracker(usjToPericopeVerses(exported));
    const target = flag(text, 'said');
    tracker.setHighlights([target]);

    // The export drops the NBSP that starts the marker, while applyUpdate counts it.
    const verse = readVerseTexts(root).get(1);
    const said = verse?.point(target.first.start, 'start');
    const usjSaid = usjVerseTexts(exported).get(1)?.at[target.first.start];
    expect(said && documentOffsetAt(root, said)).toBe((usjSaid ?? 0) + 1);
    expect(planRemoval(root, exported, tracker, target)).toBeNull();
  });
});
