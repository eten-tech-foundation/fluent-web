import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RepeatedWordHighlight } from '@/features/checks/checks.types';
import { Logger } from '@/lib/services/logger';

import { wavePath } from '../lib/repeated-word-layout';
import { RepeatedWordTracker } from '../lib/repeated-word-tracker';
import { RepeatedWordsContext } from '../lib/repeated-words-context';

import { ChapterEditor } from './ChapterEditor';
import { PericopeEditor } from './PericopeEditor';

import type { PericopeVerseText } from '../lib/pericope-usj';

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

/** Fake layout: every character of the editor's text is 10px wide, on one 20px line. */
const CHAR = 10;
const rangeRects = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
beforeEach(() => {
  Range.prototype.getClientRects = function (this: Range) {
    const root = document.querySelector('.editor-input');
    if (!root || this.collapsed) return [] as unknown as DOMRectList;
    const before = document.createRange();
    before.setStart(root, 0);
    before.setEnd(this.startContainer, this.startOffset);
    return [
      new DOMRect(before.toString().length * CHAR, 0, this.toString().length * CHAR, 20),
    ] as unknown as DOMRectList;
  };
});
afterEach(() => {
  if (rangeRects) Object.defineProperty(Range.prototype, 'getClientRects', rangeRects);
  else Reflect.deleteProperty(Range.prototype, 'getClientRects');
  window.getSelection()?.removeAllRanges();
});

const VERSES: PericopeVerseText[] = [
  { verseNumber: 1, text: 'In the the beginning', markers: null },
  { verseNumber: 2, text: 'God said said it.', markers: null },
];

const flag = (over: Partial<RepeatedWordHighlight> = {}): RepeatedWordHighlight => ({
  occurrenceKey: 'GEN 1:1|the the|0',
  verseNumber: 1,
  repeatedWord: 'the the',
  checkedText: VERSES[0].text,
  first: { start: 3, end: 6 },
  second: { start: 7, end: 10 },
  isActive: true,
  ...over,
});

const SAID = flag({
  occurrenceKey: 'GEN 1:2|said said|0',
  verseNumber: 2,
  repeatedWord: 'said said',
  checkedText: VERSES[1].text,
  first: { start: 4, end: 8 },
  second: { start: 9, end: 13 },
});

function renderChapter(highlights: RepeatedWordHighlight[]) {
  const onVersesChange = vi.fn();
  const editor = (flags: RepeatedWordHighlight[]) => (
    <RepeatedWordsContext.Provider value={{ highlights: flags }}>
      <ChapterEditor
        bookCode='GEN'
        chapterNumber={1}
        contentKey='chapter'
        targetLanguage='English'
        verses={VERSES}
        onVersesChange={onVersesChange}
      />
    </RepeatedWordsContext.Provider>
  );
  const view = render(editor(highlights));
  return {
    ...view,
    onVersesChange,
    setHighlights: (flags: RepeatedWordHighlight[]) => view.rerender(editor(flags)),
  };
}

const underlines = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<SVGSVGElement>('.repeated-word-underlines svg'));

/** Where a word starts in the editor's text, in the fake layout's pixels. */
const leftOf = (container: HTMLElement, text: string, nth = 0) => {
  const all = container.querySelector('.editor-input')?.textContent ?? '';
  let index = -1;
  for (let found = 0; found <= nth; found++) index = all.indexOf(text, index + 1);
  return `${index * CHAR}px`;
};

async function editorRoot(container: HTMLElement) {
  await waitFor(() => expect(container.querySelector('[data-number="2"]')).not.toBeNull());
  const root = container.querySelector<HTMLElement>('.editor-input');
  if (!root) throw new Error('no editor');
  return root;
}

describe('repeated-word underlines (#651)', () => {
  it('underlines both words of each active flag, outside the editable text', async () => {
    const { container, onVersesChange } = renderChapter([flag(), SAID]);
    const root = await editorRoot(container);

    await waitFor(() => expect(underlines(container)).toHaveLength(4));
    const [first, second] = underlines(container);
    expect(first.dataset.occurrenceKey).toBe('GEN 1:1|the the|0');
    expect([first.dataset.word, second.dataset.word]).toEqual(['first', 'second']);
    expect(first.style.left).toBe(leftOf(container, 'the the'));
    expect(second.style.left).toBe(leftOf(container, 'the beginning'));
    expect(first.getAttribute('width')).toBe(`${3 * CHAR}`);
    // jsdom can't measure the font, so the wave keeps its old place: 2px above the box bottom.
    expect(first.style.top).toBe('18px');
    expect(first.querySelector('path')?.getAttribute('d')).toBe(wavePath(3 * CHAR));
    // Drawn beside the document, never in it: no change reaches the save path.
    expect(root.querySelector('svg, mark')).toBeNull();
    expect(root.contains(first)).toBe(false);
    expect(onVersesChange).not.toHaveBeenCalled();
  });

  it('does not underline an ignored occurrence, and follows Ignore and Undo Ignore at once', async () => {
    const { container, setHighlights } = renderChapter([flag({ isActive: false })]);
    await editorRoot(container);
    await act(async () => {
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    expect(underlines(container)).toHaveLength(0);

    setHighlights([flag({ isActive: true })]);
    await waitFor(() => expect(underlines(container)).toHaveLength(2));

    setHighlights([flag({ isActive: false })]);
    await waitFor(() => expect(underlines(container)).toHaveLength(0));
  });

  it('keeps each underline on its words while the translator types before them', async () => {
    const { container, onVersesChange } = renderChapter([flag()]);
    const root = await editorRoot(container);
    await waitFor(() => expect(underlines(container)).toHaveLength(2));

    const text = root.querySelector('[data-marker="v"][data-number="1"]')?.nextSibling?.firstChild;
    if (!text) throw new Error('no verse text');
    await act(async () => {
      root.focus();
      fireEvent(text.parentElement ?? root, new MouseEvent('pointerdown', { bubbles: true }));
      const caret = document.createRange();
      caret.setStart(text, 0);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(caret);
      fireEvent(document, new Event('selectionchange'));
    });
    await act(async () => {
      fireEvent(
        root,
        new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertReplacementText',
          data: 'Then ',
        })
      );
    });

    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        {
          verseNumber: 1,
          text: 'Then In the the beginning',
          markers: expect.anything() as unknown,
        },
      ])
    );
    await waitFor(() =>
      expect(underlines(container).map(svg => svg.style.left)).toEqual([
        leftOf(container, 'the the'),
        leftOf(container, 'the beginning'),
      ])
    );
  });

  it('never holds up the save when following the flags fails', async () => {
    const { container, onVersesChange } = renderChapter([flag()]);
    const root = await editorRoot(container);
    await waitFor(() => expect(underlines(container)).toHaveLength(2));
    const failing = vi
      .spyOn(RepeatedWordTracker.prototype, 'setDocument')
      .mockImplementation(() => {
        throw new Error('tracking failed');
      });
    const logged = vi.spyOn(Logger, 'logException').mockImplementation(() => {});

    const text = root.querySelector('[data-marker="v"][data-number="1"]')?.nextSibling?.firstChild;
    if (!text) throw new Error('no verse text');
    await act(async () => {
      root.focus();
      fireEvent(text.parentElement ?? root, new MouseEvent('pointerdown', { bubbles: true }));
      const caret = document.createRange();
      caret.setStart(text, 0);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(caret);
      fireEvent(document, new Event('selectionchange'));
    });
    await act(async () => {
      fireEvent(
        root,
        new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertReplacementText',
          data: 'Then ',
        })
      );
    });

    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        {
          verseNumber: 1,
          text: 'Then In the the beginning',
          markers: expect.anything() as unknown,
        },
      ])
    );
    // The flags it could not follow are dropped, not drawn on a guess.
    await waitFor(() => expect(underlines(container)).toHaveLength(0));
    expect(logged).toHaveBeenCalled();
    failing.mockRestore();
    logged.mockRestore();
  });

  it('underlines in a pericope box too', async () => {
    const { container } = render(
      <RepeatedWordsContext.Provider value={{ highlights: [SAID] }}>
        <PericopeEditor
          bookCode='GEN'
          chapterNumber={1}
          contentKey='pericope'
          verses={VERSES}
          onVersesChange={vi.fn()}
        />
      </RepeatedWordsContext.Provider>
    );
    await editorRoot(container);

    await waitFor(() => expect(underlines(container)).toHaveLength(2));
    expect(underlines(container).map(svg => svg.style.left)).toEqual([
      leftOf(container, 'said said'),
      leftOf(container, 'said it'),
    ]);
  });
});

describe('wavePath', () => {
  it('runs a wave across the whole width', () => {
    expect(wavePath(9)).toBe('M0 3 Q1.5 0.5 3 3 T6 3 T9 3');
  });
});
