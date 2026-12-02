import { useMemo } from 'react';

import {
  type RepeatedWordHighlight,
  type ResolvedFinding,
  type ResolvedFindings,
} from '../checks.types';
import { locateRepeatedPair } from '../highlight/repeated-pair';

import { buildSntId } from './useRepeatedWordsCheck';

/** Shared, so a chapter with no findings hands the editors the same list every time. */
const NO_HIGHLIGHTS: RepeatedWordHighlight[] = [];

/**
 * Every finding of one chapter as a pair of words the editor can underline (#651), ignored ones
 * included with `isActive: false`. A finding whose verse isn't in this chapter, or whose words
 * aren't in the text it was checked against, is left out rather than guessed at.
 */
export function repeatedWordHighlights(
  resolved: ResolvedFindings,
  verseTextBySntId: ReadonlyMap<string, string>,
  bookCode: string,
  chapterNumber: number
): RepeatedWordHighlight[] {
  const toHighlight = ({
    finding,
    occurrenceKey,
    isActive,
  }: ResolvedFinding): RepeatedWordHighlight[] => {
    const verseNumber = Number(finding.snt_id.slice(finding.snt_id.lastIndexOf(':') + 1));
    if (
      !Number.isInteger(verseNumber) ||
      buildSntId(bookCode, chapterNumber, verseNumber) !== finding.snt_id
    )
      return [];
    const checkedText = verseTextBySntId.get(finding.snt_id);
    if (checkedText === undefined) return [];
    const pair = locateRepeatedPair(checkedText, finding);
    if (!pair) return [];
    return [
      {
        occurrenceKey,
        verseNumber,
        repeatedWord: finding.repeated_word,
        checkedText,
        ...pair,
        isActive,
      },
    ];
  };
  const highlights = [...resolved.active, ...resolved.inactive].flatMap(toHighlight);
  return highlights.length > 0 ? highlights : NO_HIGHLIGHTS;
}

/** {@link repeatedWordHighlights}, kept stable while the findings and the cascade are. */
export const useRepeatedWordHighlights = (
  resolved: ResolvedFindings,
  verseTextBySntId: ReadonlyMap<string, string>,
  bookCode: string,
  chapterNumber: number
): RepeatedWordHighlight[] =>
  useMemo(
    () => repeatedWordHighlights(resolved, verseTextBySntId, bookCode, chapterNumber),
    [resolved, verseTextBySntId, bookCode, chapterNumber]
  );
