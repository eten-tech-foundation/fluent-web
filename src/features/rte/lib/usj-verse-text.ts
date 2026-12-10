import type { TextSpan } from '@/features/checks/checks.types';

import { PARAGRAPH_MARKER } from './block-types';
import { isHeadingMarker } from './heading-markers';
import { NON_TEXT_MARKER_TYPES } from './pericope-usj';
import { deltaLength } from './structural-edits';

import type {
  ContentJsonPath,
  MarkerContent,
  MarkerObject,
  Usj,
  UsjTextContentLocation,
} from '@eten-tech-foundation/scripture-utilities';

/** No character of the document: the space joining two paragraphs of a verse, or embed text. */
export const NOT_IN_DOCUMENT = -1;

/** A character's place in USJ: the string it is in (as a JSONPath) and its offset there. */
export type UsjTextPoint = UsjTextContentLocation;

/** One verse's saved text, with where each of its characters is in the editor's document. */
export interface UsjVerseText {
  /** The text `usjToPericopeVerses` saves for the verse. */
  text: string;
  /**
   * For each UTF-16 unit of `text`, its offset in Editorial's delta coordinates (the ones
   * `applyUpdate` takes, as `deltaLength` counts them), or {@link NOT_IN_DOCUMENT}.
   */
  at: number[];
  /** For each UTF-16 unit of `text`, its place in USJ, or null where `at` has none. */
  points: Array<UsjTextPoint | null>;
  /** The verse's text in each of its paragraphs, as stretches of `text`. */
  paragraphs: TextSpan[];
  /**
   * Where the verse's notes, milestones and other embeds are, in Editorial's delta coordinates.
   * They take no room in `text`.
   */
  embeds: number[];
}

interface Run {
  text: string;
  at: number[];
  points: Array<UsjTextPoint | null>;
  embeds: number[];
}

const emptyRun = (): Run => ({ text: '', at: [], points: [], embeds: [] });

/**
 * Every verse's saved text read off USJ exactly as `usjToPericopeVerses` reads it, keeping, for
 * each character, where it is in the document. #652 deletes a repeated word through
 * `applyUpdate` at these offsets, so the words it deletes are the words the save path has.
 */
export function usjVerseTexts(usj: Usj): Map<number, UsjVerseText> {
  const order: number[] = [];
  const runs = new Map<number, Run[]>();
  let pending: Run[] = [];
  let currentVerse: number | undefined;
  let offset = 0;

  /** A string's characters; `path` is null for text that has no place in the document. */
  const addText = (run: Run, text: string, from: number, path: string | null) => {
    for (let index = 0; index < text.length; index++) {
      run.text += text[index];
      run.at.push(path === null ? NOT_IN_DOCUMENT : from + index);
      run.points.push(path === null ? null : { jsonPath: path as ContentJsonPath, offset: index });
    }
  };

  /** A marker's words, as `markerText` reads them; an embed's have no place in the document. */
  const addMarkerText = (run: Run, marker: MarkerObject, from: number, path: string | null) => {
    let position = from;
    (marker.content ?? []).forEach((item, index) => {
      const itemPath = path === null ? null : `${path}.content[${index}]`;
      if (typeof item === 'string') addText(run, item, position, itemPath);
      else {
        if (path !== null && item.type !== 'char') run.embeds.push(position);
        if (!NON_TEXT_MARKER_TYPES.has(item.type)) {
          addMarkerText(run, item, position, item.type === 'char' ? itemPath : null);
        }
      }
      position += deltaLength(item);
    });
  };

  (usj.content as MarkerContent[]).forEach((node, blockIndex) => {
    const start = offset;
    offset += deltaLength(node);
    if (typeof node === 'string' || node.type !== 'para' || !node.content) return;

    const blockPath = `$.content[${blockIndex}]`;
    let first = 0;
    let position = start;
    if (isHeadingMarker(node.marker ?? PARAGRAPH_MARKER)) {
      first = node.content.findIndex(item => typeof item !== 'string' && item.type === 'verse');
      currentVerse = undefined;
      if (first < 0) return;
      for (const item of node.content.slice(0, first)) position += deltaLength(item);
    }

    let run = emptyRun();
    const flush = () => {
      if (currentVerse === undefined) return;
      runs.get(currentVerse)?.push(run);
      run = emptyRun();
    };
    node.content.slice(first).forEach((item, index) => {
      const itemPath = `${blockPath}.content[${first + index}]`;
      if (typeof item === 'string') {
        addText(run, item, position, itemPath);
      } else if (item.type === 'verse') {
        flush();
        currentVerse = Number.parseInt(item.number ?? '0', 10);
        if (!runs.has(currentVerse)) {
          runs.set(currentVerse, []);
          order.push(currentVerse);
        }
        runs.get(currentVerse)?.push(...pending);
        pending = [];
      } else {
        if (item.type !== 'char') run.embeds.push(position);
        if (!NON_TEXT_MARKER_TYPES.has(item.type)) {
          addMarkerText(run, item, position, item.type === 'char' ? itemPath : null);
        }
      }
      position += deltaLength(item);
    });
    if (currentVerse === undefined && run.text.trim() !== '') pending.push(run);
    flush();
  });

  return new Map(
    order.map(verseNumber => {
      const verse: UsjVerseText = { text: '', at: [], points: [], paragraphs: [], embeds: [] };
      for (const { text, at, points, embeds } of runs.get(verseNumber) ?? []) {
        verse.embeds.push(...embeds);
        const trimmed = text.trim();
        if (trimmed === '') continue;
        if (verse.text !== '') {
          verse.text += ' ';
          verse.at.push(NOT_IN_DOCUMENT);
          verse.points.push(null);
        }
        const from = text.length - text.trimStart().length;
        verse.paragraphs.push({
          start: verse.text.length,
          end: verse.text.length + trimmed.length,
        });
        verse.text += trimmed;
        verse.at.push(...at.slice(from, from + trimmed.length));
        verse.points.push(...points.slice(from, from + trimmed.length));
      }
      return [verseNumber, verse];
    })
  );
}

/**
 * Where a stretch of a verse's text is in the document, when it is there as it reads: one run of
 * characters in a single paragraph, with nothing between them. Null otherwise.
 */
export function documentRange(verse: UsjVerseText, span: TextSpan): TextSpan | null {
  if (span.end <= span.start || span.end > verse.at.length) return null;
  const start = verse.at[span.start];
  if (start === NOT_IN_DOCUMENT) return null;
  for (let index = span.start; index < span.end; index++) {
    if (verse.at[index] !== start + index - span.start) return null;
  }
  return { start, end: start + span.end - span.start };
}
