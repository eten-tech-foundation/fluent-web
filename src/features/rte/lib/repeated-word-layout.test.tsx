import { createRef } from 'react';

import { Editorial, type EditorRef } from '@eten-tech-foundation/platform-editor';
import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RepeatedWordHighlight } from '@/features/checks/checks.types';

import { EDITOR_SELECTOR } from './editor-dom';
import { pericopeVersesToUsj } from './pericope-usj';
import { highlightsInDom, repeatedWordAt, underlineSegments } from './repeated-word-layout';
import { RepeatedWordTracker } from './repeated-word-tracker';

/** Fake layout: every character of the editor's text is 10px wide, on one 20px line. */
const CHAR = 10;
const rangeRects = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
beforeEach(() => {
  Range.prototype.getClientRects = function (this: Range) {
    const root = document.querySelector(EDITOR_SELECTOR);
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
});

const TEXT = 'Go the the the way.';

const flag = (ordinal: number, start: number, checkedText = TEXT): RepeatedWordHighlight => ({
  occurrenceKey: `GEN 1:1|the the|${ordinal}`,
  verseNumber: 1,
  repeatedWord: 'the the',
  checkedText,
  first: { start, end: start + 3 },
  second: { start: start + 4, end: start + 7 },
  isActive: true,
});

async function setup(text = TEXT) {
  const ref = createRef<EditorRef>();
  const { container } = render(
    <Editorial
      ref={ref}
      defaultUsj={pericopeVersesToUsj([{ verseNumber: 1, text, markers: null }], 1, 'GEN')}
      options={{ hasExternalUI: true, textDirection: 'auto' }}
    />
  );
  await waitFor(() => expect(container.querySelector('[data-marker="v"]')).not.toBeNull());
  const root = container.querySelector<HTMLElement>(EDITOR_SELECTOR);
  if (!root) throw new Error('editor did not mount');
  /** The fake layout's x for a character of the verse text. */
  const xOf = (index: number) => (root.textContent.indexOf(text) + index) * CHAR;
  return { root, xOf };
}

describe('repeatedWordAt (#651, for the menu in #652)', () => {
  it('finds the flag and the word under a pointer, the underline included', async () => {
    const { root, xOf } = await setup();
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text: TEXT }]);
    tracker.setHighlights([flag(0, 3)]);

    const onFirst = repeatedWordAt(root, tracker, xOf(4), 10);
    expect(onFirst?.found.highlight.occurrenceKey).toBe('GEN 1:1|the the|0');
    expect(onFirst?.word).toBe('first');
    expect(repeatedWordAt(root, tracker, xOf(8), 23)?.word).toBe('second');
    expect(repeatedWordAt(root, tracker, xOf(1), 10)).toBeNull();
    expect(repeatedWordAt(root, tracker, xOf(4), 40)).toBeNull();
  });

  it('answers for the pair a word ends when it also starts the next one', async () => {
    const { root, xOf } = await setup();
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text: TEXT }]);
    tracker.setHighlights([flag(0, 3), flag(1, 7)]);

    const middle = repeatedWordAt(root, tracker, xOf(8), 10);
    expect(middle?.found.highlight.occurrenceKey).toBe('GEN 1:1|the the|0');
    expect(middle?.word).toBe('second');
  });

  it('finds the words where the DOM has them when it is a step ahead of the tracker', async () => {
    const text = `No ${TEXT}`;
    const { root, xOf } = await setup(text);
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text: TEXT }]);
    tracker.setHighlights([flag(0, 3)]);

    const [found] = highlightsInDom(root, tracker);
    expect(found.words.first.toString()).toBe('the');
    expect(found.spans.first).toEqual({ start: 6, end: 9 });
    expect(repeatedWordAt(root, tracker, xOf(7), 10)?.word).toBe('first');
  });

  it('follows the words across a DOM step that changed the verse in two places', async () => {
    const text = `No ${TEXT} Yes`;
    const { root } = await setup(text);
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text: TEXT }]);
    tracker.setHighlights([flag(0, 3)]);

    const [found] = highlightsInDom(root, tracker);
    expect(found.words.first.toString()).toBe('the');
    expect(found.words.second.toString()).toBe('the');
    expect(found.spans.first).toEqual({ start: 6, end: 9 });
  });

  it('lays the underlines out in the layer, one per word', async () => {
    const { root, xOf } = await setup();
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text: TEXT }]);
    tracker.setHighlights([flag(0, 3)]);

    expect(underlineSegments(root, root, tracker)).toEqual([
      expect.objectContaining({ word: 'first', left: xOf(3), width: 3 * CHAR, height: 20 }),
      expect.objectContaining({ word: 'second', left: xOf(7), width: 3 * CHAR, height: 20 }),
    ]);
  });
});

describe('where the underline hangs (#651 spacing)', () => {
  /** A canvas whose font has this ascent, the one thing the layout reads from it. */
  const stubCanvas = (ascent: number) =>
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { font: '', measureText: () => ({ fontBoundingBoxAscent: ascent }) };
        }
      }
    );
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The word boxes grown at the bottom, as Firefox grows them for a fallback font's descent. */
  const growBoxes = (height: number) => {
    const fake = Range.prototype.getClientRects;
    Range.prototype.getClientRects = function (this: Range) {
      return Array.from(fake.call(this)).map(
        box => new DOMRect(box.x, box.y, box.width, height)
      ) as unknown as DOMRectList;
    };
  };

  it('hangs it from the font baseline, however far the word box reaches below', async () => {
    const { root } = await setup();
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text: TEXT }]);
    tracker.setHighlights([flag(0, 3)]);
    stubCanvas(15);

    expect(underlineSegments(root, root, tracker).map(s => s.baseline)).toEqual([15, 15]);
    growBoxes(30);
    expect(underlineSegments(root, root, tracker).map(s => [s.height, s.baseline])).toEqual([
      [30, 15],
      [30, 15],
    ]);
  });

  it('keeps the old place, near the bottom of the box, when the font cannot be measured', async () => {
    const { root } = await setup();
    const tracker = new RepeatedWordTracker([{ verseNumber: 1, text: TEXT }]);
    tracker.setHighlights([flag(0, 3)]);

    expect(underlineSegments(root, root, tracker).map(s => s.baseline)).toEqual([17, 17]);
  });
});

describe('repeatedWordAt between lines (#652)', () => {
  /** Fake layout: one 20px line per paragraph, 22px apart, every character 10px wide. */
  const LINE = 22;
  const elementRects = Object.getOwnPropertyDescriptor(Element.prototype, 'getClientRects');
  const elementFromPoint = Object.getOwnPropertyDescriptor(Document.prototype, 'elementFromPoint');
  const blocks = () => Array.from(document.querySelectorAll(`${EDITOR_SELECTOR} > p`));
  const boxOf = (node: Node, offset: number, length: number) => {
    const block = (node instanceof Element ? node : node.parentElement)?.closest('p');
    if (!block) return null;
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(node, offset);
    return new DOMRect(
      before.toString().length * CHAR,
      blocks().indexOf(block) * LINE,
      length * CHAR,
      20
    );
  };
  const rects = (box: DOMRect | null) => (box ? [box] : []) as unknown as DOMRectList;

  beforeEach(() => {
    Range.prototype.getClientRects = function (this: Range) {
      if (this.collapsed) return rects(null);
      return rects(boxOf(this.startContainer, this.startOffset, this.toString().length));
    };
    Element.prototype.getClientRects = function (this: Element) {
      if (!this.matches('[data-lexical-text]')) return rects(null);
      return rects(boxOf(this, 0, this.textContent.length));
    };
    Document.prototype.elementFromPoint = function (x: number, y: number) {
      const block = blocks().at(Math.floor(y / LINE));
      if (!block || y % LINE > 20) return document.querySelector(EDITOR_SELECTOR);
      const leaf = Array.from(block.querySelectorAll('[data-lexical-text]')).find(candidate => {
        const box = boxOf(candidate, 0, candidate.textContent.length);
        return box && x >= box.left && x <= box.right;
      });
      return leaf ?? block;
    };
  });
  afterEach(() => {
    if (elementRects) Object.defineProperty(Element.prototype, 'getClientRects', elementRects);
    if (elementFromPoint)
      Object.defineProperty(Document.prototype, 'elementFromPoint', elementFromPoint);
    else Reflect.deleteProperty(Document.prototype, 'elementFromPoint');
  });

  it('never takes a word on the next line for the flagged word above it', async () => {
    const text = 'Go the the way.';
    const below = 'Then a long line of words below.';
    const ref = createRef<EditorRef>();
    const { container } = render(
      <Editorial
        ref={ref}
        defaultUsj={pericopeVersesToUsj(
          [
            { verseNumber: 1, text, markers: null },
            {
              verseNumber: 2,
              text: below,
              markers: { paragraphs: [{ marker: 'p', offset: 0 }] },
            },
          ],
          1,
          'GEN'
        )}
        options={{ hasExternalUI: true, textDirection: 'auto' }}
      />
    );
    await waitFor(() => expect(container.querySelectorAll('[data-marker="v"]')).toHaveLength(2));
    const root = container.querySelector<HTMLElement>(EDITOR_SELECTOR);
    if (!root) throw new Error('editor did not mount');
    const firstLine = blocks()[0].textContent;
    const xOf = (index: number) => (firstLine.indexOf(text) + index) * CHAR;
    const tracker = new RepeatedWordTracker([
      { verseNumber: 1, text },
      { verseNumber: 2, text: below },
    ]);
    tracker.setHighlights([flag(0, 3, text)]);

    expect(repeatedWordAt(root, tracker, xOf(4), 10)?.word).toBe('first');
    // Just under the word, between the lines: its underline.
    expect(repeatedWordAt(root, tracker, xOf(4), 21)?.word).toBe('first');
    // On the words of the next line, though still within reach of the underline above.
    expect(repeatedWordAt(root, tracker, xOf(4), 23)).toBeNull();
  });
});
