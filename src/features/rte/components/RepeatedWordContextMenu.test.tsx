import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RepeatedWordHighlight } from '@/features/checks/checks.types';

import {
  RepeatedWordsContext,
  type RepeatedWordActions,
  type RepeatedWordsContextValue,
} from '../lib/repeated-words-context';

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
    if (!root || this.collapsed || !root.contains(this.startContainer)) {
      return [] as unknown as DOMRectList;
    }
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
  vi.restoreAllMocks();
});

const VERSES: PericopeVerseText[] = [
  { verseNumber: 1, text: 'In the the beginning and and so', markers: null },
  { verseNumber: 2, text: 'God said it.', markers: null },
];

const flagOf = (word: string, start: number, ordinal = 0): RepeatedWordHighlight => ({
  occurrenceKey: `GEN 1:1|${word} ${word}|${ordinal}`,
  verseNumber: 1,
  repeatedWord: `${word} ${word}`,
  checkedText: VERSES[0].text,
  first: { start, end: start + word.length },
  second: { start: start + word.length + 1, end: start + 2 * word.length + 1 },
  isActive: true,
});

const THE = flagOf('the', 3);
const AND = flagOf('and', 21);

const makeActions = (over: Partial<RepeatedWordActions> = {}): RepeatedWordActions => ({
  ignoreHere: vi.fn(),
  ignoreEverywhere: vi.fn(),
  canIgnoreEverywhere: true,
  ...over,
});

function renderChapter(
  over: Partial<RepeatedWordActions> = {},
  highlights: RepeatedWordHighlight[] = [THE, AND],
  verses = VERSES
) {
  const actions = makeActions(over);
  const onVersesChange = vi.fn();
  const editor = (value: RepeatedWordsContextValue) => (
    <RepeatedWordsContext.Provider value={value}>
      <ChapterEditor
        bookCode='GEN'
        chapterNumber={1}
        contentKey='chapter'
        targetLanguage='English'
        verses={verses}
        onVersesChange={onVersesChange}
      />
    </RepeatedWordsContext.Provider>
  );
  const view = render(editor({ highlights, actions }));
  return {
    ...view,
    actions,
    onVersesChange,
    setHighlights: (next: RepeatedWordHighlight[]) =>
      view.rerender(editor({ highlights: next, actions })),
  };
}

async function editorRoot(container: HTMLElement, underlines = 4) {
  await waitFor(() =>
    expect(container.querySelector('[data-marker="v"][data-number="2"]')).not.toBeNull()
  );
  await waitFor(() =>
    expect(container.querySelectorAll('.repeated-word-underlines svg')).toHaveLength(underlines)
  );
  const root = container.querySelector<HTMLElement>('.editor-input');
  if (!root) throw new Error('no editor');
  return root;
}

/** The verse-1 text node and the fake-layout point of one of its characters. */
function pointIn(root: HTMLElement, needle: string, chars: number) {
  const text = root.querySelector('[data-marker="v"][data-number="1"]')?.nextSibling?.firstChild;
  if (!(text instanceof Text)) throw new Error('no verse text');
  const index = root.textContent.indexOf(needle) + chars;
  return { text, clientX: index * CHAR + CHAR / 2, clientY: 10 };
}

function rightClick(root: HTMLElement, needle: string, chars: number) {
  const { text, clientX, clientY } = pointIn(root, needle, chars);
  return fireEvent.contextMenu(text.parentElement ?? root, { clientX, clientY });
}

/** Fires `event` as if it came `time` ms into the page's life, its `Event.timeStamp`. */
function fireAt(target: Element, event: Event, time: number) {
  Object.defineProperty(event, 'timeStamp', { value: time });
  fireEvent(target, event);
}

function selectText(text: Text, start: number, end: number) {
  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
}

const menu = () => screen.queryByRole('menu', { name: 'Repeated word' });
const menuItem = (name: string) => screen.findByRole('menuitem', { name });

describe('the right-click menu on a flagged word (#652)', () => {
  it('opens on a flagged word with nothing selected, with the three fixes', async () => {
    const { container } = renderChapter();
    const root = await editorRoot(container);

    // fireEvent returns false when the event was cancelled: no browser menu.
    expect(rightClick(root, 'the beginning', 1)).toBe(false);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([
      'Remove repeated word',
      'Ignore Here',
      'Ignore Everywhere',
    ]);
    expect(
      screen
        .getByRole('menuitem', { name: 'Remove repeated word' })
        .querySelector('svg.lucide-eraser')
    ).not.toBeNull();
    expect(
      screen.getByRole('menuitem', { name: 'Ignore Here' }).querySelector('svg.lucide-eye-off')
    ).not.toBeNull();
    expect(
      screen
        .getByRole('menuitem', { name: 'Ignore Everywhere' })
        .querySelector('svg.lucide-circle-slash')
    ).not.toBeNull();
    expect(screen.getByTestId('repeated-word-menu-anchor').style.left).toBe(
      `${pointIn(root, 'the beginning', 1).clientX}px`
    );

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(menu()).not.toBeInTheDocument());
  });

  it('leaves the browser menu alone off the flagged words and for a selection past the pair', async () => {
    const { container } = renderChapter();
    const root = await editorRoot(container);

    expect(rightClick(root, 'In the', 0)).toBe(true);
    expect(rightClick(root, 'beginning', 3)).toBe(true);
    const { text } = pointIn(root, 'In', 0);
    selectText(text, 3, 13);
    expect(rightClick(root, 'the beginning', 1)).toBe(true);
    expect(menu()).not.toBeInTheDocument();

    selectText(text, 3, 10);
    expect(rightClick(root, 'the beginning', 1)).toBe(false);
    await waitFor(() => expect(menu()).toBeInTheDocument());
  });

  it('leaves the browser menu alone for a selection of only the space between the words', async () => {
    const { container } = renderChapter();
    const root = await editorRoot(container);
    const { text } = pointIn(root, 'In', 0);

    selectText(text, 6, 7);
    expect(rightClick(root, 'the beginning', 1)).toBe(true);
    expect(menu()).not.toBeInTheDocument();
  });

  it('opens on the second word selected by a double-click, its space included', async () => {
    const { container } = renderChapter();
    const root = await editorRoot(container);
    const { text } = pointIn(root, 'In', 0);

    selectText(text, 7, 11);
    expect(rightClick(root, 'the beginning', 1)).toBe(false);
    await waitFor(() => expect(menu()).toBeInTheDocument());
  });

  it('falls back to the browser menu should the Fluent menu fail to open', async () => {
    const { container } = renderChapter();
    const root = await editorRoot(container);
    vi.spyOn(Range.prototype, 'compareBoundaryPoints').mockImplementation(() => {
      throw new Error('broken');
    });
    const { text } = pointIn(root, 'In', 0);
    selectText(text, 3, 10);

    const outside = vi.fn();
    document.addEventListener('contextmenu', outside);
    expect(rightClick(root, 'the beginning', 1)).toBe(true);
    document.removeEventListener('contextmenu', outside);
    expect(menu()).not.toBeInTheDocument();
    // The editor's own menu never sees it: the browser's, with its clipboard items, shows.
    expect(outside).not.toHaveBeenCalled();
  });

  it('shows a menu opened on another flag at that pointer, and acts on that pair', async () => {
    const user = userEvent.setup();
    const { container, actions } = renderChapter();
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    rightClick(root, 'and so', 1);
    await waitFor(() =>
      expect(screen.getByTestId('repeated-word-menu-anchor').style.left).toBe(
        `${pointIn(root, 'and so', 1).clientX}px`
      )
    );
    await user.click(await menuItem('Ignore Here'));

    expect(actions.ignoreHere).toHaveBeenCalledTimes(1);
    expect(actions.ignoreHere).toHaveBeenCalledWith('GEN 1:1|and and|0');
  });

  it('closes when the flags change while it is open, and acts on nothing', async () => {
    const { container, actions, setHighlights } = renderChapter();
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    // A new check lands while the menu is open.
    setHighlights([{ ...THE, occurrenceKey: 'GEN 1:1|the the|0' }, AND]);

    await waitFor(() => expect(menu()).not.toBeInTheDocument());
    expect(actions.ignoreHere).not.toHaveBeenCalled();
  });

  it('closes when the translator scrolls the text under it', async () => {
    const { container } = renderChapter();
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    fireEvent.wheel(root, { deltaY: 100 });
    fireEvent.scroll(document);

    await waitFor(() => expect(menu()).not.toBeInTheDocument());
  });

  it('stays open through a scroll already running when it opened, and closes on a new one', async () => {
    const { container } = renderChapter();
    const root = await editorRoot(container);
    const wheelAt = (time: number) => fireAt(root, createEvent.wheel(root, { deltaY: 20 }), time);

    // Trackpad momentum: a wheel event every frame, from before the right-click until after it.
    wheelAt(1000);
    const { text, clientX, clientY } = pointIn(root, 'the beginning', 1);
    const target = text.parentElement ?? root;
    fireAt(target, createEvent.contextMenu(target, { clientX, clientY }), 1016);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    for (let frame = 2; frame < 8; frame++) {
      wheelAt(1000 + frame * 16);
      fireEvent.scroll(document);
    }
    // The app bringing up a box the click made active: scroll events with no wheel at all.
    fireEvent.scroll(document);
    fireEvent.scroll(document);
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(menu()).toBeInTheDocument();

    // A wheel after a pause: the translator scrolls the text away from the menu.
    wheelAt(1500);
    fireEvent.scroll(document);
    await waitFor(() => expect(menu()).not.toBeInTheDocument());
  });

  it('chooses nothing when a button other than the primary one is let go over an item', async () => {
    const { container, onVersesChange } = renderChapter();
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    const remove = await menuItem('Remove repeated word');
    fireEvent.pointerUp(remove, { button: 2, pointerType: 'mouse' });

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    expect(menu()).toBeInTheDocument();
    expect(onVersesChange).not.toHaveBeenCalled();
  });

  it('Remove repeated word deletes the second word and its space in one undo step', async () => {
    const user = userEvent.setup();
    const { container, onVersesChange } = renderChapter();
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    await user.click(await menuItem('Remove repeated word'));

    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the beginning and and so' }),
      ])
    );
    // That pair's underline goes at once; the other pair's stays.
    await waitFor(() =>
      expect(container.querySelectorAll('.repeated-word-underlines svg')).toHaveLength(2)
    );
    expect(menu()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(root);

    await act(async () => {
      fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    });
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the the beginning and and so' }),
      ])
    );
  });

  it('disables Remove when letters were typed against the second word, and deletes nothing', async () => {
    const { container, onVersesChange } = renderChapter({}, [THE]);
    const root = await editorRoot(container, 2);
    const { text } = pointIn(root, 'In', 0);

    // "the" becomes "theme": the underline follows the whole word until the next check.
    await act(async () => {
      root.focus();
      fireEvent(text.parentElement ?? root, new MouseEvent('pointerdown', { bubbles: true }));
      const caret = document.createRange();
      caret.setStart(text, 10);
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
          data: 'me',
        })
      );
    });
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the theme beginning and and so' }),
      ])
    );
    const calls = onVersesChange.mock.calls.length;

    rightClick(root, 'theme', 2);
    expect(await menuItem('Remove repeated word')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(menu()).not.toBeInTheDocument());
    expect(onVersesChange).toHaveBeenCalledTimes(calls);
  });

  it('disables Remove for a second word alone in its paragraph', async () => {
    const verses: PericopeVerseText[] = [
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
      { verseNumber: 2, text: 'God said it.', markers: null },
    ];
    const to: RepeatedWordHighlight = {
      ...flagOf('to', 6),
      checkedText: verses[0].text,
    };
    const { container } = renderChapter({}, [to], verses);
    const root = await editorRoot(container, 2);
    const second = root.querySelector('p[data-marker="q1"]')?.firstChild?.firstChild;
    if (!(second instanceof Text)) throw new Error('no line');
    const index = root.textContent.indexOf('to', root.textContent.indexOf('to') + 1);
    fireEvent.contextMenu(second.parentElement ?? root, { clientX: index * CHAR + 5, clientY: 10 });

    expect(await menuItem('Remove repeated word')).toHaveAttribute('aria-disabled', 'true');
  });

  it('tells the translator when the word could not be removed, and leaves the underline', async () => {
    const user = userEvent.setup();
    const failed = vi.spyOn(toast, 'error').mockImplementation(() => 'toast');
    const { container, onVersesChange } = renderChapter({}, [THE]);
    const root = await editorRoot(container, 2);
    const { text } = pointIn(root, 'In', 0);

    rightClick(root, 'the beginning', 1);
    const remove = await menuItem('Remove repeated word');
    expect(remove).not.toHaveAttribute('aria-disabled');
    // The words change under the open menu: "the" becomes "theme".
    await act(async () => {
      const caret = document.createRange();
      caret.setStart(text, 10);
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
          data: 'me',
        })
      );
    });
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the theme beginning and and so' }),
      ])
    );
    const calls = onVersesChange.mock.calls.length;
    await user.click(remove);

    await waitFor(() =>
      expect(failed).toHaveBeenCalledWith(
        'Could not remove the repeated word. Edit it in the text instead.'
      )
    );
    expect(onVersesChange).toHaveBeenCalledTimes(calls);
    expect(container.querySelectorAll('.repeated-word-underlines svg')).toHaveLength(2);
  });

  it('Ignore Here ignores this occurrence, as the panel does', async () => {
    const user = userEvent.setup();
    const { container, actions, onVersesChange } = renderChapter();
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    await user.click(await menuItem('Ignore Here'));

    expect(actions.ignoreHere).toHaveBeenCalledWith('GEN 1:1|the the|0');
    expect(actions.ignoreEverywhere).not.toHaveBeenCalled();
    expect(onVersesChange).not.toHaveBeenCalled();
    await waitFor(() => expect(menu()).not.toBeInTheDocument());
  });

  it('Ignore Everywhere asks with the panel dialog first, and Cancel changes nothing', async () => {
    const user = userEvent.setup();
    const { container, actions } = renderChapter();
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    await user.click(await menuItem('Ignore Everywhere'));
    const dialog = await screen.findByRole('dialog', { name: 'Ignore everywhere?' });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(actions.ignoreEverywhere).not.toHaveBeenCalled();

    rightClick(root, 'the beginning', 1);
    await user.click(await menuItem('Ignore Everywhere'));
    await user.click(await screen.findByRole('button', { name: 'Ignore Everywhere' }));
    expect(actions.ignoreEverywhere).toHaveBeenCalledWith('the the');
    expect(actions.ignoreHere).not.toHaveBeenCalled();
  });

  it('offers Ignore Everywhere only when the Checks panel does', async () => {
    const { container } = renderChapter({ canIgnoreEverywhere: false });
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([
      'Remove repeated word',
      'Ignore Here',
    ]);
  });
});

/** Puts the caret in the editor's text, as a click does. */
async function placeCaret(root: HTMLElement, text: Text, offset: number) {
  await act(async () => {
    root.focus();
    fireEvent(text.parentElement ?? root, new MouseEvent('pointerdown', { bubbles: true }));
    const caret = document.createRange();
    caret.setStart(text, offset);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(caret);
    fireEvent(document, new Event('selectionchange'));
  });
}

/** Types at the caret, the way a translator does. */
async function type(root: HTMLElement, data: string) {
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

describe('the editor after Remove repeated word (#652)', () => {
  it('leaves the caret where the word was, so the next letter goes there', async () => {
    const user = userEvent.setup();
    const { container, onVersesChange } = renderChapter({}, [THE]);
    const root = await editorRoot(container, 2);
    const { text } = pointIn(root, 'In', 0);
    // A right-click leaves the caret inside the second "the".
    await placeCaret(root, text, 8);

    rightClick(root, 'the beginning', 1);
    await user.click(await menuItem('Remove repeated word'));
    await waitFor(() => expect(document.activeElement).toBe(root));
    await type(root, 'X');

    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In theX beginning and and so' }),
      ])
    );
  });

  it('removes a pair that ends a verse without an error message, and undo and redo work', async () => {
    const user = userEvent.setup();
    const failed = vi.spyOn(toast, 'error').mockImplementation(() => 'toast');
    const verses: PericopeVerseText[] = [
      { verseNumber: 1, text: 'In the beginning God said said', markers: null },
      { verseNumber: 2, text: 'God said it.', markers: null },
    ];
    const said: RepeatedWordHighlight = {
      ...flagOf('said', 21),
      checkedText: verses[0].text,
    };
    const { container, onVersesChange } = renderChapter({}, [said], verses);
    const root = await editorRoot(container, 2);
    const { text } = pointIn(root, 'In', 0);
    await placeCaret(root, text, 28);

    rightClick(root, 'said said', 7);
    await user.click(await menuItem('Remove repeated word'));
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the beginning God said' }),
      ])
    );
    expect(failed).not.toHaveBeenCalled();

    await waitFor(() => expect(document.activeElement).toBe(root));
    await act(async () => {
      fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    });
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the beginning God said said' }),
      ])
    );
    await act(async () => {
      fireEvent.keyDown(root, { key: 'y', ctrlKey: true });
    });
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the beginning God said' }),
      ])
    );
  });

  it('confirms Ignore Everywhere for the pair even if a check moved the flag meanwhile', async () => {
    const user = userEvent.setup();
    const { container, actions, setHighlights } = renderChapter();
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    await user.click(await menuItem('Ignore Everywhere'));
    await screen.findByRole('dialog', { name: 'Ignore everywhere?' });
    // A check lands while the dialog is open: the same pair, from a new check.
    setHighlights([{ ...THE, checkedText: `${VERSES[0].text} ` }, AND]);
    await user.click(await screen.findByRole('button', { name: 'Ignore Everywhere' }));

    expect(actions.ignoreEverywhere).toHaveBeenCalledWith('the the');
  });
});

describe('the right-click menu in a pericope box (#652)', () => {
  const renderPericope = (
    props: Partial<Parameters<typeof PericopeEditor>[0]> = {},
    actions = makeActions()
  ) => {
    const onKeyboardFocus = vi.fn();
    const onVerseClick = vi.fn();
    const onVersesChange = vi.fn();
    // The same flags on every render: a new list is a new check, which closes an open menu.
    const highlights = [THE, AND];
    const editor = (over: Partial<Parameters<typeof PericopeEditor>[0]> = {}) => (
      <RepeatedWordsContext.Provider value={{ highlights, actions }}>
        <PericopeEditor
          bookCode='GEN'
          chapterNumber={1}
          contentKey='pericope'
          verses={VERSES}
          onKeyboardFocus={onKeyboardFocus}
          onVerseClick={onVerseClick}
          onVersesChange={onVersesChange}
          {...props}
          {...over}
        />
      </RepeatedWordsContext.Provider>
    );
    const view = render(editor());
    return {
      ...view,
      onKeyboardFocus,
      onVerseClick,
      onVersesChange,
      rerenderWith: (over: Partial<Parameters<typeof PericopeEditor>[0]>) =>
        view.rerender(editor(over)),
    };
  };

  it('opens in a pericope box too, and never in a read-only one', async () => {
    const { container, unmount } = renderPericope();
    const root = await editorRoot(container);
    expect(rightClick(root, 'the beginning', 1)).toBe(false);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    unmount();

    const readOnlyView = renderPericope({ readOnly: true });
    await waitFor(() =>
      expect(readOnlyView.container.querySelector('[data-number="2"]')).not.toBeNull()
    );
    const readOnlyRoot = readOnlyView.container.querySelector<HTMLElement>('.editor-input');
    if (!readOnlyRoot) throw new Error('no editor');
    expect(rightClick(readOnlyRoot, 'the beginning', 1)).toBe(true);
  });

  it('gives the box back its focus on Escape without making it the active one', async () => {
    const { container, onKeyboardFocus, onVerseClick } = renderPericope();
    const root = await editorRoot(container);

    rightClick(root, 'the beginning', 1);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).not.toBe(root));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    await waitFor(() => expect(document.activeElement).toBe(root));
    await act(async () => {
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    expect(onKeyboardFocus).not.toHaveBeenCalled();
    expect(onVerseClick).not.toHaveBeenCalled();
  });

  it('does not make the box the active one when the editor focuses itself during Remove', async () => {
    const user = userEvent.setup();
    const { container, onKeyboardFocus, onVerseClick, onVersesChange } = renderPericope();
    const root = await editorRoot(container);
    // Lexical focuses the editor as it shows the caret it moved (Firefox does this every time).
    const setBaseAndExtent = Selection.prototype.setBaseAndExtent;
    vi.spyOn(Selection.prototype, 'setBaseAndExtent').mockImplementation(function (
      this: Selection,
      ...args: Parameters<Selection['setBaseAndExtent']>
    ) {
      setBaseAndExtent.apply(this, args);
      if (root.contains(args[0])) root.focus({ preventScroll: true });
    });

    rightClick(root, 'the beginning', 1);
    await user.click(await menuItem('Remove repeated word'));
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the beginning and and so' }),
      ])
    );
    await act(async () => {
      await new Promise(resolve => requestAnimationFrame(resolve));
    });

    expect(onKeyboardFocus).not.toHaveBeenCalled();
    expect(onVerseClick).not.toHaveBeenCalled();
  });

  it('opening the menu is not leaving the box: a pending rebuild waits and undo keeps working', async () => {
    // The box's first verse continues the paragraph the pericope before leaves open.
    const { container, onVersesChange, rerenderWith } = renderPericope({ continuedParagraph: 'p' });
    const root = await editorRoot(container);
    const { text } = pointIn(root, 'In', 0);

    // An edit, then a rebuild that waits for the translator to leave this box.
    await act(async () => {
      root.focus();
      fireEvent(text.parentElement ?? root, new MouseEvent('pointerdown', { bubbles: true }));
      const caret = document.createRange();
      caret.setStart(text, text.length);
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
          data: '!',
        })
      );
    });
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the the beginning and and so!' }),
      ])
    );
    // That paragraph changes while the translator is in this box: the rebuild waits for them to leave.
    rerenderWith({ continuedParagraph: 'q1' });

    rightClick(root, 'the beginning', 1);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(root));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });

    // Not rebuilt: the edit is still in the undo history.
    await act(async () => {
      fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    });
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the the beginning and and so' }),
      ])
    );
  });

  it('a paragraph change that lands while the menu is open waits too, and the menu stays', async () => {
    const { container, onVersesChange, rerenderWith } = renderPericope({ continuedParagraph: 'p' });
    const root = await editorRoot(container);
    const { text } = pointIn(root, 'In', 0);

    await act(async () => {
      root.focus();
      fireEvent(text.parentElement ?? root, new MouseEvent('pointerdown', { bubbles: true }));
      const caret = document.createRange();
      caret.setStart(text, text.length);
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
          data: '!',
        })
      );
    });
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the the beginning and and so!' }),
      ])
    );

    // The menu takes focus out of the box; then the paragraph before changes.
    rightClick(root, 'the beginning', 1);
    await waitFor(() => expect(menu()).toBeInTheDocument());
    await waitFor(() => expect(root.contains(document.activeElement)).toBe(false));
    rerenderWith({ continuedParagraph: 'q1' });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    expect(menu()).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(root));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });

    // Not rebuilt: the edit is still in the undo history.
    await act(async () => {
      fireEvent.keyDown(root, { key: 'z', ctrlKey: true });
    });
    await waitFor(() =>
      expect(onVersesChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ verseNumber: 1, text: 'In the the beginning and and so' }),
      ])
    );
  });
});
