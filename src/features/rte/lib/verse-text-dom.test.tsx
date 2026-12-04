import { createRef } from 'react';

import { Editorial, type EditorRef } from '@eten-tech-foundation/platform-editor';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { EDITOR_SELECTOR } from './editor-dom';
import { pericopeVersesToUsj, usjToPericopeVerses, type PericopeVerseText } from './pericope-usj';
import { domRange, readVerseTexts } from './verse-text-dom';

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

/** The real editor, so the DOM read here is the one Editorial actually renders. */
async function renderDocument(usj: Usj) {
  const ref = createRef<EditorRef>();
  const onUsjChange = vi.fn<(usj: Usj) => void>();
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
  return { root, onUsjChange };
}

/**
 * Types at the very end of the document the way a translator does, and returns the USJ the
 * editor hands the save path for that edit (`onUsjChange`).
 */
async function typeAtEnd(root: HTMLElement, onUsjChange: ReturnType<typeof vi.fn>, text = '!') {
  const last = Array.from(root.querySelectorAll('[data-lexical-text]')).at(-1)?.firstChild;
  if (!(last instanceof Text)) throw new Error('no text to type after');
  await act(async () => {
    root.focus();
    fireEvent(
      last.parentElement ?? root,
      new MouseEvent('pointerdown', { bubbles: true, button: 0 })
    );
    const caret = document.createRange();
    caret.setStart(last, last.length);
    caret.collapse(true);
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
        data: text,
      })
    );
  });
  await waitFor(() => expect(onUsjChange).toHaveBeenCalled());
  return onUsjChange.mock.lastCall?.[0] as Usj;
}

/** What the save path stores for each verse of the USJ the editor exported. */
const savedTexts = (usj: Usj) =>
  Object.fromEntries(usjToPericopeVerses(usj).map(verse => [verse.verseNumber, verse.text]));

const domTexts = (root: HTMLElement) =>
  Object.fromEntries([...readVerseTexts(root)].map(([verse, text]) => [verse, text.text]));

const usjOf = (...content: unknown[]) =>
  ({
    type: 'USJ',
    version: '3.1',
    content: [{ type: 'chapter', marker: 'c', number: '1' }, ...content],
  }) as unknown as Usj;

const nd = (...content: string[]) => ({ type: 'char', marker: 'nd', content });

describe('readVerseTexts', () => {
  it('reads each verse the way the save path does, across paragraphs and headings', async () => {
    const rows: PericopeVerseText[] = [
      { verseNumber: 1, text: 'In the the beginning God created.', markers: null },
      {
        verseNumber: 2,
        text: 'The earth was was empty and dark.',
        markers: { paragraphs: [{ marker: 'q1', offset: 18 }] },
      },
      {
        verseNumber: 3,
        text: 'And God said said, light.',
        markers: {
          paragraphs: [{ marker: 'p', offset: 0 }],
          headings: [{ marker: 's1', text: 'The the light' }],
        },
      },
      { verseNumber: 4, text: 'Day day.', markers: null },
    ];
    const { root, onUsjChange } = await renderDocument(pericopeVersesToUsj(rows, 1, 'GEN'));
    const saved = await typeAtEnd(root, onUsjChange);

    expect(domTexts(root)).toEqual(savedTexts(saved));
    expect(domTexts(root)[2]).toBe('The earth was was empty and dark.');
  });

  it('keeps the single spaces between character markers that the saved text keeps', async () => {
    const { root, onUsjChange } = await renderDocument(
      usjOf({
        type: 'para',
        marker: 'p',
        content: [
          { type: 'verse', marker: 'v', number: '1' },
          'The ',
          nd('Lord'),
          ' ',
          nd('God'),
          ' said said to ',
          nd('Lord'),
          ' ',
          nd('God'),
          '.',
        ],
      })
    );
    const saved = await typeAtEnd(root, onUsjChange);

    expect(domTexts(root)).toEqual(savedTexts(saved));
    expect(domTexts(root)[1]).toBe('The Lord God said said to Lord God.!');
  });

  it('leaves out what the export drops: the NBSP of an empty marker, the NBSP that starts a marker, caret hosts and attribute text', async () => {
    const { root, onUsjChange } = await renderDocument(
      usjOf(
        {
          type: 'para',
          marker: 'p',
          content: [
            { type: 'verse', marker: 'v', number: '1' },
            'Praise the ',
            nd('\u00A0Lord'),
            ' ',
            nd('\u00A0'),
            ' Lord always.',
          ],
        },
        {
          type: 'para',
          marker: 'p',
          content: [
            { type: 'verse', marker: 'v', number: '2' },
            '\u200B',
            { type: 'char', marker: 'w', content: ['sing', '\u00A0|lemma="sing"'] },
            ' sing.',
          ],
        }
      )
    );
    const saved = await typeAtEnd(root, onUsjChange);

    expect(domTexts(root)).toEqual(savedTexts(saved));
    expect(domTexts(root)[1]).toBe('Praise the Lord  Lord always.');
  });

  it('reads a verse nested in a heading, and a bridged verse number, as the save path does', async () => {
    const { root, onUsjChange } = await renderDocument(
      usjOf(
        {
          type: 'para',
          marker: 'p',
          content: [{ type: 'verse', marker: 'v', number: '1' }, 'One one.'],
        },
        {
          type: 'para',
          marker: 's1',
          content: ['A heading', { type: 'verse', marker: 'v', number: '2' }, 'Two two words.'],
        },
        {
          type: 'para',
          marker: 'p',
          content: [{ type: 'verse', marker: 'v', number: '3-4' }, 'Bridged bridged verses.'],
        }
      )
    );
    const saved = await typeAtEnd(root, onUsjChange);

    expect(domTexts(root)).toEqual(savedTexts(saved));
    expect(domTexts(root)[2]).toBe('Two two words.');
    expect(domTexts(root)[3]).toBe('Bridged bridged verses.!');
  });

  it('keeps character markers in the verse and leaves notes out of it', async () => {
    const { root, onUsjChange } = await renderDocument(
      usjOf({
        type: 'para',
        marker: 'p',
        content: [
          { type: 'verse', marker: 'v', number: '1' },
          'Praise the ',
          nd('Lord'),
          ' Lord',
          {
            type: 'note',
            marker: 'f',
            caller: '+',
            content: [{ type: 'char', marker: 'ft', content: ['a note note'] }],
          },
          ' always. ',
          { type: 'verse', marker: 'v', number: '2' },
          'Sing sing.',
        ],
      })
    );
    const saved = await typeAtEnd(root, onUsjChange);

    expect(domTexts(root)).toEqual(savedTexts(saved));
    expect(domTexts(root)[1]).toBe('Praise the Lord Lord always.');
  });
});

describe('domRange', () => {
  it('finds a span of a verse in the DOM, inside a character marker too', async () => {
    const { root } = await renderDocument(
      usjOf({
        type: 'para',
        marker: 'p',
        content: [
          { type: 'verse', marker: 'v', number: '1' },
          'Praise the ',
          nd('Lord'),
          ' Lord always.',
        ],
      })
    );
    const verse = readVerseTexts(root).get(1);
    if (!verse) throw new Error('no verse 1');

    expect(domRange(verse, { start: 11, end: 15 })?.toString()).toBe('Lord');
    expect(domRange(verse, { start: 16, end: 20 })?.toString()).toBe('Lord');
    expect(domRange(verse, { start: 7, end: 20 })?.toString()).toBe('the Lord Lord');
    expect(domRange(verse, { start: 40, end: 44 })).toBeNull();
  });

  it('skips the NBSP that starts a character marker, which the saved text leaves out', async () => {
    const { root } = await renderDocument(
      usjOf({
        type: 'para',
        marker: 'p',
        content: [{ type: 'verse', marker: 'v', number: '1' }, 'Praise ', nd('\u00A0Lord'), '.'],
      })
    );
    const verse = readVerseTexts(root).get(1);
    if (!verse) throw new Error('no verse 1');

    expect(verse.text).toBe('Praise Lord.');
    expect(domRange(verse, { start: 7, end: 11 })?.toString()).toBe('Lord');
  });

  it('joins a verse split across paragraphs with one space, as the save path does', async () => {
    const rows: PericopeVerseText[] = [
      {
        verseNumber: 1,
        text: 'The waters waters rose.',
        markers: { paragraphs: [{ marker: 'q1', offset: 11 }] },
      },
    ];
    const { root } = await renderDocument(pericopeVersesToUsj(rows, 1, 'GEN'));
    const verse = readVerseTexts(root).get(1);
    if (!verse) throw new Error('no verse 1');

    expect(verse.text).toBe('The waters waters rose.');
    expect(domRange(verse, { start: 4, end: 10 })?.toString()).toBe('waters');
    expect(domRange(verse, { start: 11, end: 17 })?.toString()).toBe('waters');
  });
});
