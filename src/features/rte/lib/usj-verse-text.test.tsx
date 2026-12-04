import { createRef } from 'react';

import { Editorial, type EditorRef } from '@eten-tech-foundation/platform-editor';
import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { pericopeVersesToUsj, usjToPericopeVerses } from './pericope-usj';
import { documentRange, NOT_IN_DOCUMENT, usjVerseTexts } from './usj-verse-text';

import type { Usj } from '@eten-tech-foundation/scripture-utilities';

const usjOf = (...content: unknown[]) =>
  ({
    type: 'USJ',
    version: '3.1',
    content: [{ type: 'chapter', marker: 'c', number: '1' }, ...content],
  }) as unknown as Usj;

const nd = (...content: string[]) => ({ type: 'char', marker: 'nd', content });
const verse = (number: string) => ({ type: 'verse', marker: 'v', number });

const DOCUMENTS: Record<string, Usj> = {
  'paragraphs and a heading': pericopeVersesToUsj(
    [
      { verseNumber: 1, text: 'In the the beginning God created.', markers: null },
      {
        verseNumber: 2,
        text: 'The waters waters rose.',
        markers: { paragraphs: [{ marker: 'q1', offset: 11 }] },
      },
      {
        verseNumber: 3,
        text: 'And God said said, light.',
        markers: {
          paragraphs: [{ marker: 'p', offset: 0 }],
          headings: [{ marker: 's1', text: 'The the light' }],
        },
      },
    ],
    1,
    'GEN'
  ),
  'character markers set apart by single spaces': usjOf({
    type: 'para',
    marker: 'p',
    content: [verse('1'), 'The ', nd('Lord'), ' ', nd('God'), ' said said to ', nd('Lord'), '.'],
  }),
  'a note, a verse in a heading and a bridged verse': usjOf(
    {
      type: 'para',
      marker: 'p',
      content: [
        verse('1'),
        'Praise the ',
        nd('Lord'),
        ' Lord',
        {
          type: 'note',
          marker: 'f',
          caller: '+',
          content: [{ type: 'char', marker: 'ft', content: ['a note note'] }],
        },
        ' always.',
      ],
    },
    { type: 'para', marker: 's1', content: ['A heading', verse('2'), 'Two two.'] },
    { type: 'para', marker: 'p', content: ['Before the number ', verse('3-4'), 'Bridged bridged.'] }
  ),
};

describe('usjVerseTexts', () => {
  it.each(Object.entries(DOCUMENTS))('reads each verse as the save path does: %s', (_, usj) => {
    const saved = Object.fromEntries(
      usjToPericopeVerses(usj).map(row => [row.verseNumber, row.text])
    );
    const read = Object.fromEntries(
      [...usjVerseTexts(usj)].map(([number, row]) => [number, row.text])
    );
    expect(read).toEqual(saved);
  });

  it('has no place in the document for the space joining two paragraphs, or for note text', () => {
    const verses = usjVerseTexts(DOCUMENTS['paragraphs and a heading']);
    const two = verses.get(2);
    if (!two) throw new Error('no verse 2');
    expect(two.text).toBe('The waters waters rose.');
    expect(two.at[10]).toBe(NOT_IN_DOCUMENT);
    expect(two.paragraphs).toEqual([
      { start: 0, end: 10 },
      { start: 11, end: 23 },
    ]);
    expect(documentRange(two, { start: 10, end: 17 })).toBeNull();
    expect(documentRange(two, { start: 11, end: 18 })).not.toBeNull();
  });

  it('knows where each character sits in USJ, so the caret can be put there', () => {
    let checked = 0;
    for (const usj of Object.values(DOCUMENTS)) {
      for (const verse of usjVerseTexts(usj).values()) {
        verse.points.forEach((point, index) => {
          if (!point) return;
          expect(stringAt(usj, point.jsonPath)[point.offset]).toBe(verse.text[index]);
          checked++;
        });
      }
    }
    expect(checked).toBeGreaterThan(100);
    // The space joining two paragraphs is nowhere in the document.
    expect(usjVerseTexts(DOCUMENTS['paragraphs and a heading']).get(2)?.points[10]).toBeNull();
  });
});

/** The text a USJ point's path leads to. */
function stringAt(usj: Usj, jsonPath: string): string {
  let node: unknown = usj;
  for (const [, index] of jsonPath.matchAll(/\.content\[(\d+)\]/g)) {
    node = (node as { content: unknown[] }).content[Number(index)];
  }
  if (typeof node !== 'string') throw new Error(`${jsonPath} is not text`);
  return node;
}

/** The real editor, to check the offsets against what `applyUpdate` actually deletes. */
async function renderEditor(usj: Usj) {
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
  if (!ref.current) throw new Error('editor did not mount');
  return { editor: ref.current, onUsjChange };
}

const textsOf = (usj: Usj) =>
  Object.fromEntries(usjToPericopeVerses(usj).map(row => [row.verseNumber, row.text]));

describe('documentRange', () => {
  it.each([
    ['character markers set apart by single spaces', 1, ' said', 'The Lord God said to Lord.'],
    ['a note, a verse in a heading and a bridged verse', 1, ' always', 'Praise the Lord Lord.'],
    // Words ahead of a verse number in a paragraph belong to the verse before it.
    ['a note, a verse in a heading and a bridged verse', 2, ' two', 'Two. Before the number'],
    ['a note, a verse in a heading and a bridged verse', 3, ' bridged', 'Bridged.'],
    ['paragraphs and a heading', 3, ' said', 'And God said, light.'],
  ] as const)(
    'is where applyUpdate deletes a stretch of the text: %s, verse %i',
    async (name, verseNumber, removed, expected) => {
      const usj = DOCUMENTS[name];
      const { editor, onUsjChange } = await renderEditor(usj);
      const verse = usjVerseTexts(usj).get(verseNumber);
      if (!verse) throw new Error('no verse');
      const start = verse.text.lastIndexOf(removed);
      const range = documentRange(verse, { start, end: start + removed.length });
      if (!range) throw new Error('not in the document');

      await act(async () => {
        editor.applyUpdate([{ retain: range.start }, { delete: range.end - range.start }], 'local');
      });

      const saved = onUsjChange.mock.lastCall?.[0];
      if (!saved) throw new Error('no change reported');
      expect(textsOf(saved)).toEqual({ ...textsOf(usj), [verseNumber]: expected });
    }
  );
});
