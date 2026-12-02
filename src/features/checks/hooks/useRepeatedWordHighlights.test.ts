import { describe, expect, it } from 'vitest';

import { type RepeatedWordsFinding } from '../checks.types';

import { repeatedWordHighlights } from './useRepeatedWordHighlights';
import { resolveFindings } from './useResolvedFindings';

const finding = (over: Partial<RepeatedWordsFinding> = {}): RepeatedWordsFinding => ({
  snt_id: 'GEN 1:3',
  repeated_word: 'the the',
  surf: 'the the',
  start_position: 4,
  legitimate: false,
  severity: 0.5,
  ...over,
});

const snapshot = new Map([
  ['GEN 1:3', 'And the the light.'],
  ['GEN 1:4', 'He saw saw it.'],
]);

describe('repeatedWordHighlights', () => {
  it('turns each finding into its two words in the text it was checked against', () => {
    const resolved = resolveFindings([finding()], {}, {});
    expect(repeatedWordHighlights(resolved, snapshot, 'GEN', 1)).toEqual([
      {
        occurrenceKey: 'GEN 1:3|the the|0',
        verseNumber: 3,
        repeatedWord: 'the the',
        checkedText: 'And the the light.',
        first: { start: 4, end: 7 },
        second: { start: 8, end: 11 },
        isActive: true,
      },
    ]);
  });

  it('keeps ignored occurrences, marked inactive, so the editor can follow them', () => {
    const findings = [
      finding(),
      finding({ snt_id: 'GEN 1:4', repeated_word: 'saw saw', surf: 'saw saw', start_position: 3 }),
    ];
    const resolved = resolveFindings(findings, { 'GEN 1:3|the the|0': 'suppress' }, {});
    expect(
      repeatedWordHighlights(resolved, snapshot, 'GEN', 1).map(h => [h.verseNumber, h.isActive])
    ).toEqual([
      [4, true],
      [3, false],
    ]);
  });

  it('leaves out findings of another chapter or with no checked text to find them in', () => {
    const resolved = resolveFindings(
      [finding({ snt_id: 'GEN 2:3' }), finding({ snt_id: 'GEN 1:9' })],
      {},
      {}
    );
    expect(repeatedWordHighlights(resolved, snapshot, 'GEN', 1)).toEqual([]);
  });

  it('hands over the same empty list every time there is nothing to underline', () => {
    const none = resolveFindings([], {}, {});
    expect(repeatedWordHighlights(none, snapshot, 'GEN', 1)).toBe(
      repeatedWordHighlights(resolveFindings([], {}, {}), new Map(), 'EXO', 2)
    );
  });
});
