import { useContext, useEffect, useRef, useState, type RefObject } from 'react';

import { EDITOR_SELECTOR } from '../lib/editor-dom';
import {
  underlineSegments,
  WAVE_GAP,
  WAVE_HEIGHT,
  wavePath,
  type UnderlineSegment,
} from '../lib/repeated-word-layout';
import { RepeatedWordsContext } from '../lib/repeated-words-context';
import { readVerseTexts, type VerseTextInDom } from '../lib/verse-text-dom';

import type { RepeatedWordTracker } from '../lib/repeated-word-tracker';

const LAYER_CLASS = 'repeated-word-underlines';

const isLayer = (node: Node) => node instanceof Element && node.classList.contains(LAYER_CLASS);

/** A change this layer made itself, drawing or clearing its underlines. */
const isOwnMutation = (record: MutationRecord): boolean => {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (target?.closest(`.${LAYER_CLASS}`)) return true;
  const nodes = [...record.addedNodes, ...record.removedNodes];
  return record.type === 'childList' && nodes.length > 0 && nodes.every(isLayer);
};

const sameSegments = (a: UnderlineSegment[], b: UnderlineSegment[]): boolean =>
  a.length === b.length &&
  a.every(
    (segment, index) =>
      segment.occurrenceKey === b[index].occurrenceKey &&
      segment.word === b[index].word &&
      segment.line === b[index].line &&
      segment.left === b[index].left &&
      segment.top === b[index].top &&
      segment.width === b[index].width &&
      segment.height === b[index].height &&
      segment.baseline === b[index].baseline
  );

interface Props {
  /** The positioned element holding the editor; the underlines are laid out inside it. */
  layerRef: RefObject<HTMLElement | null>;
  /** The editor's flags, followed through its edits. */
  tracker: RepeatedWordTracker;
}

/**
 * Wavy underlines under the words of each active repeated-word flag (#651), just under the
 * baseline the way a word processor draws its spelling underline, drawn beside Lexical's
 * content the way the active verse outline is: never part of the document, so they can't reach
 * the saved text, the export or the undo history, and the pointer goes straight through them to
 * the text. They are redrawn whenever the flags, the editor's DOM, its size or its fonts change.
 * The flags come from context here, not in the editor, so a new check redraws this layer alone.
 */
export function RepeatedWordUnderlines({ layerRef, tracker }: Props) {
  const { highlights } = useContext(RepeatedWordsContext);
  const [segments, setSegments] = useState<UnderlineSegment[]>([]);
  const scheduleRef = useRef<() => void>(() => {});

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;

    let frame = 0;
    // The verses as the DOM reads, kept until its text changes: a caret move only restyles it.
    let verses: Map<number, VerseTextInDom> | null = null;
    const update = () => {
      frame = 0;
      const editor = layer.querySelector<HTMLElement>(EDITOR_SELECTOR);
      if (!editor) {
        setSegments(current => (current.length === 0 ? current : []));
        return;
      }
      if (tracker.placed().length > 0) verses ??= readVerseTexts(editor);
      const next = verses ? underlineSegments(editor, layer, tracker, verses) : [];
      setSegments(current => (sameSegments(current, next) ? current : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    scheduleRef.current = schedule;

    const mutations = new MutationObserver(records => {
      const others = records.filter(record => !isOwnMutation(record));
      if (others.length === 0) return;
      if (others.some(record => record.type !== 'attributes')) verses = null;
      schedule();
    });
    mutations.observe(layer, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'dir'],
    });
    const resize = new ResizeObserver(schedule);
    resize.observe(layer);
    const editor = layer.querySelector<HTMLElement>(EDITOR_SELECTOR);
    if (editor) resize.observe(editor);
    const canObserveFonts = typeof document.fonts !== 'undefined';
    if (canObserveFonts) document.fonts.addEventListener('loadingdone', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      scheduleRef.current = () => {};
      mutations.disconnect();
      resize.disconnect();
      if (canObserveFonts) document.fonts.removeEventListener('loadingdone', schedule);
    };
  }, [layerRef, tracker]);

  useEffect(() => {
    tracker.setHighlights(highlights);
    scheduleRef.current();
  }, [tracker, highlights]);

  if (segments.length === 0) return null;
  return (
    <div aria-hidden='true' className={LAYER_CLASS}>
      {segments.map(segment => (
        <svg
          key={`${segment.occurrenceKey}/${segment.word}/${segment.line}`}
          data-occurrence-key={segment.occurrenceKey}
          data-word={segment.word}
          height={WAVE_HEIGHT}
          style={{ left: segment.left, top: segment.top + segment.baseline + WAVE_GAP }}
          width={segment.width}
        >
          <path d={wavePath(segment.width)} />
        </svg>
      ))}
    </div>
  );
}
