import { useEffect, useState, type RefObject } from 'react';

import { AddCommentButton } from '@/features/comments/components/AddCommentButton';

import {
  activeVerseRange,
  activeVerseRangeByNumber,
  outlinePath,
  verseLineRects,
  verseOutlineShapes,
} from '../lib/active-verse';
import { EDITOR_SELECTOR } from '../lib/editor-dom';

/** How far the outline stands off the text, and how round its corners are, in pixels. */
const OUTLINE_GAP = 3;
const OUTLINE_RADIUS = 2;

interface Props {
  surfaceRef: RefObject<HTMLDivElement | null>;
  contentKey: string;
  readOnly: boolean;
  /** Verse selected explicitly by clicking in read-only mode (Chapter View). */
  selectedVerseNumber?: number;
  /**
   * The outlined verse, after every redraw. Chapter View tracks its active verse with it; the
   * pericope boxes report theirs from the selection's anchor instead (#624), so they leave it out.
   */
  onActiveVerseChange?: (verseNumber: number | undefined) => void;
  /** When set, draws an "Add comment" button at the right edge of the outline's first line. */
  onAddComment?: (verseNumber: number) => void;
}

interface Outline {
  verse: string;
  /** Where the drawing sits in the surface; `paths` are relative to it. */
  box: { left: number; top: number; width: number; height: number };
  paths: string[];
  firstLineTop: number | null;
  buttonLeft?: number;
}

/** Paint outside Lexical's content: decorations must never become saved scripture or undo steps. */
export function ActiveVerseOutline({
  surfaceRef,
  contentKey,
  readOnly,
  selectedVerseNumber,
  onActiveVerseChange,
  onAddComment,
}: Props) {
  const canAdd = Boolean(onAddComment);
  const [outline, setOutline] = useState<Outline | null>(null);

  useEffect(() => {
    const surface = surfaceRef.current;
    const editor = surface?.querySelector<HTMLElement>(EDITOR_SELECTOR);
    if (!surface || !editor || (readOnly && selectedVerseNumber === undefined)) {
      setOutline(null);
      return;
    }

    let frame = 0;
    // Reserve room before the next inline verse when it would otherwise
    // run under the control. Never insert characters or nodes in Lexical.
    let spaced: HTMLElement | undefined;
    const reserveSpace = (marker?: HTMLElement) => {
      if (spaced === marker) return;
      spaced?.removeAttribute('data-comment-gap');
      spaced = marker;
      spaced?.setAttribute('data-comment-gap', '');
    };
    const update = () => {
      frame = 0;
      const active =
        readOnly && selectedVerseNumber !== undefined
          ? activeVerseRangeByNumber(editor, selectedVerseNumber)
          : activeVerseRange(editor, document.getSelection());
      if (!readOnly) {
        onActiveVerseChange?.(active ? Number(active.verse) : undefined);
      }
      if (!active) {
        reserveSpace();
        setOutline(null);
        return;
      }
      const origin = surface.getBoundingClientRect();
      const lines = verseLineRects(active.range).map(rect => ({
        left: rect.left - origin.left + surface.scrollLeft - surface.clientLeft,
        top: rect.top - origin.top + surface.scrollTop - surface.clientTop,
        width: rect.width,
        height: rect.height,
      }));
      const first = lines.at(0);
      let buttonLeft: number | undefined;
      if (canAdd && first) {
        const rtl =
          getComputedStyle(active.start.parentElement ?? active.start).direction === 'rtl';
        const following =
          lines.length === 1 &&
          active.end?.dataset.marker === 'v' &&
          active.end.parentElement === active.start.parentElement
            ? active.end
            : undefined;
        reserveSpace(rtl ? active.start : following);
        buttonLeft = Math.max(
          0,
          Math.min(surface.clientWidth - 32, Math.ceil(first.left + first.width) + 7)
        );
      } else reserveSpace();
      const firstLineTop = lines[0]
        ? Math.round(lines[0].top + Math.max(0, (lines[0].height - 30) / 2))
        : null;
      const shapes = verseOutlineShapes(lines, OUTLINE_GAP);
      if (shapes.length === 0) {
        setOutline({
          verse: active.verse,
          box: { left: 0, top: 0, width: 0, height: 0 },
          paths: [],
          firstLineTop,
        });
        return;
      }
      const xs = shapes.flat().map(([x]) => x);
      const ys = shapes.flat().map(([, y]) => y);
      const left = Math.floor(Math.min(...xs)) - 1;
      const top = Math.floor(Math.min(...ys)) - 1;
      setOutline({
        verse: active.verse,
        box: {
          left,
          top,
          width: Math.ceil(Math.max(...xs)) + 2 - left,
          height: Math.ceil(Math.max(...ys)) + 2 - top,
        },
        paths: shapes.map(shape =>
          outlinePath(
            shape.map(([x, y]) => [x - left, y - top] as const),
            OUTLINE_RADIUS
          )
        ),
        firstLineTop,
        buttonLeft,
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(editor, {
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'dir', 'data-marker'],
      subtree: true,
    });
    const resize = new ResizeObserver(schedule);
    resize.observe(editor);
    resize.observe(surface);
    document.addEventListener('selectionchange', schedule);
    document.addEventListener('scroll', schedule, true);
    const canObserveFonts = typeof document.fonts !== 'undefined';
    if (canObserveFonts) document.fonts.addEventListener('loadingdone', schedule);
    if (readOnly) update();
    else schedule();
    return () => {
      reserveSpace();
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
      document.removeEventListener('selectionchange', schedule);
      document.removeEventListener('scroll', schedule, true);
      if (canObserveFonts) document.fonts.removeEventListener('loadingdone', schedule);
    };
  }, [canAdd, contentKey, onActiveVerseChange, readOnly, selectedVerseNumber, surfaceRef]);

  if (!outline) return null;
  const { box, paths, firstLineTop } = outline;
  const activeVerseNum = Number(outline.verse);

  return (
    <>
      <div aria-hidden='true' className='active-verse-outline' data-active-verse={outline.verse}>
        {paths.length > 0 && (
          <svg height={box.height} style={{ left: box.left, top: box.top }} width={box.width}>
            {paths.map((d, index) => (
              <path key={index} d={d} />
            ))}
          </svg>
        )}
      </div>
      {onAddComment && Number.isFinite(activeVerseNum) && activeVerseNum > 0 && (
        <AddCommentButton
          className='absolute z-10'
          style={{ left: outline.buttonLeft, top: firstLineTop ?? Math.max(0, box.top) }}
          testId='chapter-active-verse-add-comment'
          onClick={() => onAddComment(activeVerseNum)}
        />
      )}
    </>
  );
}
