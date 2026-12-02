import { describe, expect, it } from 'vitest';

import { greekRoomPairs, locateRepeatedPair } from './repeated-pair';

import type { RepeatedWordsFinding } from '../checks.types';

const words = (text: string, pair: ReturnType<typeof locateRepeatedPair>) =>
  pair && [
    text.slice(pair.first.start, pair.first.end),
    text.slice(pair.second.start, pair.second.end),
  ];

/** A finding as Greek Room reports it: `surf` is sliced from the verse at `start_position`. */
const finding = (
  startPosition: number,
  repeatedWord: string,
  surf: string
): RepeatedWordsFinding => ({
  snt_id: 'GEN 1:1',
  repeated_word: repeatedWord,
  surf,
  start_position: startPosition,
  legitimate: false,
  severity: 0.5,
});

const pairWords = (text: string) =>
  greekRoomPairs(text).map(pair => [
    text.slice(pair.first.start, pair.first.end),
    text.slice(pair.second.start, pair.second.end),
  ]);

describe('locateRepeatedPair', () => {
  it('finds both words of the pair at the offset Greek Room reports', () => {
    const text = 'In the the beginning';
    const pair = locateRepeatedPair(text, finding(3, 'the the', 'the the'));
    expect(pair).toEqual({ first: { start: 3, end: 6 }, second: { start: 7, end: 10 } });
  });

  it('keeps the casing of the verse and leaves punctuation between the words out', () => {
    const text = 'The, the dog.';
    const pair = locateRepeatedPair(text, finding(0, 'the the', 'The, the'));
    expect(words(text, pair)).toEqual(['The', 'the']);
  });

  it('reads the offset as code points, as Greek Room (Python) counts them', () => {
    // Two Adlam letters (outside the BMP) before the pair: 2 code points, 4 UTF-16 units.
    const text = '\u{1E900}\u{1E901} the the';
    const pair = locateRepeatedPair(text, finding(3, 'the the', 'the the'));
    expect(words(text, pair)).toEqual(['the', 'the']);
    expect(pair?.first.start).toBe(5);
  });

  it('counts the offset in the lowercased verse, as Greek Room does, never landing on part of a word', () => {
    // "İ" lowercases to two code points, so Greek Room's offset (and the surf it slices with it)
    // is one past the word in the verse as written.
    const text = 'İ the the';
    const pair = locateRepeatedPair(text, finding(3, 'the the', 'he the'));
    expect(words(text, pair)).toEqual(['the', 'the']);
    expect(pair?.first.start).toBe(2);
  });

  it('gives up rather than guess when the offset does not point at a pair', () => {
    const text = 'the the and the the';
    expect(locateRepeatedPair(text, finding(14, 'the the', 'the the'))).toBeNull();
    expect(locateRepeatedPair(text, finding(12, 'and and', 'the the'))).toBeNull();
  });

  it('keeps combining marks and joiners inside their word', () => {
    const text = 'नमस्ते नमस्ते जी';
    const pair = locateRepeatedPair(text, finding(0, 'नमस्ते नमस्ते', 'नमस्ते नमस्ते'));
    expect(words(text, pair)).toEqual(['नमस्ते', 'नमस्ते']);
  });

  it('gives up rather than guess when the words are not in the verse', () => {
    expect(locateRepeatedPair('a different verse', finding(0, 'the the', 'the the'))).toBeNull();
    expect(locateRepeatedPair('the the', finding(-1, 'the the', 'the the'))).toBeNull();
    expect(locateRepeatedPair('the', finding(0, 'the the', 'the'))).toBeNull();
  });
});

describe('greekRoomPairs', () => {
  it('reads words the way Greek Room does: an ASCII apostrophe joins, a hyphen or ’ splits', () => {
    expect(pairWords("don't don't stop")).toEqual([["don't", "don't"]]);
    expect(pairWords('don’t don’t')).toEqual([]);
    expect(pairWords('well-known well-known')).toEqual([]);
    expect(pairWords('a well-known known fact')).toEqual([['known', 'known']]);
  });

  it('compares the words lowercased and nothing else: no Unicode normalization', () => {
    expect(pairWords('Cafe\u0301 cafe\u0301 now')).toEqual([['Cafe\u0301', 'cafe\u0301']]);
    expect(pairWords('caf\u00E9 cafe\u0301')).toEqual([]);
  });

  it('takes only separators and punctuation between the words', () => {
    expect(pairWords('the. The')).toEqual([['the', 'The']]);
    expect(pairWords('the 2 the')).toEqual([]);
  });

  it('finds nothing in a verse with a line break inside, as Greek Room does', () => {
    expect(pairWords('the the\nend')).toEqual([]);
  });

  it('reports the offset in code points of the lowercased verse', () => {
    expect(greekRoomPairs('İİ the the').map(pair => pair.startPosition)).toEqual([5]);
    expect(greekRoomPairs('İİ the the').map(pair => pair.repeatedWord)).toEqual(['the the']);
  });
});
