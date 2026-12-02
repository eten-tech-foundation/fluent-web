import { type RepeatedWordsFinding, type TextSpan } from '../checks.types';

/**
 * A word as Greek Room's repeated-word check reads one (greekroom `owl/repeated_words.py`,
 * `check_for_repeated_words_in_line`): letters with their combining marks, joined inside the word
 * by an ASCII apostrophe, a ZWNJ or a ZWJ. Digits, hyphens and other apostrophes (’) end a word.
 */
const WORD = /\p{L}\p{M}*(?:(?:'|\u200C|\u200D)?\p{L}\p{M}*)*/gu;

/** What Greek Room accepts between the two words of a pair: separators and punctuation only. */
const BETWEEN_PAIR = /^[\p{Z}\p{P}]+$/u;

const codePoints = (text: string): number => {
  let count = 0;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length) index++;
    count++;
  }
  return count;
};

/**
 * Every word of a text as Greek Room splits it, as UTF-16 spans of the text. Greek Room reads the
 * lowercased text; lowercasing never turns a letter into anything but letters and marks, so the
 * words fall in the same places.
 */
export function greekRoomWords(text: string): TextSpan[] {
  // Greek Room's tokenizer (`general_util.findall3`) can't read past a line break that isn't the
  // last character, and then finds no word at all.
  if (text.trimEnd().includes('\n')) return [];
  return Array.from(text.matchAll(WORD), match => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** One pair Greek Room flags in a verse, the way it reports it. */
export interface GreekRoomPair {
  first: TextSpan;
  second: TextSpan;
  /** `"word word"`, lowercased (`repeated_word`). */
  repeatedWord: string;
  /** Where the first word starts, in code points of the lowercased verse (`start_position`). */
  startPosition: number;
}

/**
 * The pairs Greek Room flags in a verse, in its order: two words in a row that read the same once
 * lowercased (no other normalization), with only separators and punctuation between them.
 */
export function greekRoomPairs(text: string): GreekRoomPair[] {
  const words = greekRoomWords(text).map(span => ({
    span,
    lowered: text.slice(span.start, span.end).toLowerCase(),
  }));
  const pairs: GreekRoomPair[] = [];
  // Offsets are counted in the lowercased verse, which can be longer than the verse ("İ" lowercases
  // to two code points).
  let position = 0;
  let counted = 0;
  for (let index = 0; index < words.length; index++) {
    const { span, lowered } = words[index];
    position += codePoints(text.slice(counted, span.start).toLowerCase());
    const next = words.at(index + 1);
    if (next?.lowered === lowered && BETWEEN_PAIR.test(text.slice(span.end, next.span.start))) {
      pairs.push({
        first: span,
        second: next.span,
        repeatedWord: `${lowered} ${lowered}`,
        startPosition: position,
      });
    }
    position += codePoints(lowered);
    counted = span.end;
  }
  return pairs;
}

/**
 * Where a finding's two words are in the verse text it was checked against: the pair Greek Room
 * reports at that offset, its words whole. Null when the verse holds no such pair, so a highlight
 * is left out rather than drawn on a guess.
 */
export function locateRepeatedPair(
  checkedText: string,
  finding: Pick<RepeatedWordsFinding, 'start_position' | 'repeated_word'>
): { first: TextSpan; second: TextSpan } | null {
  const pair = greekRoomPairs(checkedText).find(
    candidate =>
      candidate.startPosition === finding.start_position &&
      candidate.repeatedWord === finding.repeated_word
  );
  return pair ? { first: pair.first, second: pair.second } : null;
}
