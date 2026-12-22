import { useEffect, useState, type RefObject } from 'react';

import { useTranslation } from 'react-i18next';

import type { PericopeBadgeInfo } from '@/features/comments/comments.types';
import { CommentIndicatorBadge } from '@/features/comments/components/CommentIndicatorBadge';
import { formatCommentBadgeCount } from '@/features/comments/lib/format-comment';

import { EDITOR_SELECTOR } from '../lib/editor-dom';

interface BadgePosition {
  verseNumber: number;
  left: number;
  top: number;
  verseCount: number;
  pericope?: PericopeBadgeInfo;
}

interface DraftCommentBadgesProps {
  surfaceRef: RefObject<HTMLElement | null>;
  contentKey: string;
  byVerse: Partial<Record<string, number>>;
  pericopeByStartVerse?: Map<number, PericopeBadgeInfo>;
  onSelectVerseBadge?: (verseNumber: number) => void;
  onSelectPericopeBadge?: (pericopeNumber: string, startVerseNumber: number) => void;
}

// Reserve space outside each verse number. The actual controls live in a
// sibling layer so copying, serialization, editing and undo see only scripture.
const gap = '--comment-badge-space';
const badgeWidth = (count: number) =>
  count > 0 ? 36 + formatCommentBadgeCount(count).length * 8 : 0;

function samePositions(a: BadgePosition[], b: BadgePosition[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (item, index) =>
        item.verseNumber === b[index].verseNumber &&
        item.left === b[index].left &&
        item.top === b[index].top &&
        item.verseCount === b[index].verseCount &&
        item.pericope?.pericopeNumber === b[index].pericope?.pericopeNumber &&
        item.pericope?.count === b[index].pericope?.count &&
        item.pericope?.tooltip === b[index].pericope?.tooltip
    )
  );
}

export function DraftCommentBadges({
  surfaceRef,
  contentKey,
  byVerse,
  pericopeByStartVerse,
  onSelectVerseBadge,
  onSelectPericopeBadge,
}: DraftCommentBadgesProps) {
  const { t } = useTranslation();
  const [positions, setPositions] = useState<BadgePosition[]>([]);

  useEffect(() => {
    const surface = surfaceRef.current;
    const editor = surface?.querySelector<HTMLElement>(EDITOR_SELECTOR);
    if (!surface || !editor || (!Object.keys(byVerse).length && !pericopeByStartVerse?.size)) {
      setPositions([]);
      return;
    }

    let frame = 0;
    const spaced = new Set<HTMLElement>();
    const update = () => {
      frame = 0;
      const markers = editor.querySelectorAll<HTMLElement>('[data-marker="v"][data-number]');
      const entries = [];
      for (const marker of spaced) {
        if (!editor.contains(marker)) spaced.delete(marker);
      }
      for (const marker of markers) {
        const verseNumber = Number(marker.dataset.number);
        const verseCount = byVerse[verseNumber] ?? 0;
        const pericope = pericopeByStartVerse?.get(verseNumber);
        const width = badgeWidth(verseCount) + badgeWidth(pericope?.count ?? 0);
        if (!width) {
          if (spaced.delete(marker)) marker.style.removeProperty(gap);
          continue;
        }
        if (marker.style.getPropertyValue(gap) !== `${width}px`)
          marker.style.setProperty(gap, `${width}px`);
        spaced.add(marker);
        entries.push({ marker, verseNumber, verseCount, pericope, width });
      }
      // Batch layout reads after setting every gap. Wrapping can move all
      // subsequent verses, including those on the next line in an RTL block.
      const origin = surface.getBoundingClientRect();
      const next = entries.map(({ marker, verseNumber, verseCount, pericope, width }) => {
        const rect = marker.getBoundingClientRect();
        const rtl = getComputedStyle(marker.parentElement ?? marker).direction === 'rtl';
        const x = rtl ? rect.left - width + 4 : rect.right + 4;
        const left = Math.round(x - origin.left + surface.scrollLeft - surface.clientLeft);
        const top = Math.round(
          rect.top - origin.top + surface.scrollTop - surface.clientTop + (rect.height - 18) / 2
        );
        return { verseNumber, left, top, verseCount, pericope };
      });
      setPositions(current => (samePositions(current, next) ? current : next));
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    const observer = new MutationObserver(schedule);
    observer.observe(editor, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'dir', 'data-number', 'data-marker', 'data-comment-gap'],
    });
    const resize = new ResizeObserver(schedule);
    resize.observe(editor);
    resize.observe(surface);

    const canObserveFonts = typeof document.fonts !== 'undefined';
    if (canObserveFonts) document.fonts.addEventListener('loadingdone', schedule);
    update();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
      for (const marker of spaced) marker.style.removeProperty(gap);
      if (canObserveFonts) document.fonts.removeEventListener('loadingdone', schedule);
    };
  }, [byVerse, contentKey, pericopeByStartVerse, surfaceRef]);

  if (positions.length === 0) return null;

  return (
    <div
      className='draft-comment-badges pointer-events-none select-none'
      contentEditable={false}
      data-testid='draft-comment-badges'
    >
      {positions.map(pos => (
        <div
          key={pos.verseNumber}
          className='pointer-events-auto absolute z-10 inline-flex items-center gap-1'
          dir='ltr'
          style={{ left: pos.left, top: pos.top }}
        >
          {pos.pericope && (
            <CommentIndicatorBadge
              compact
              count={pos.pericope.count}
              tooltip={pos.pericope.tooltip}
              variant='pericope'
              onClick={() => {
                if (pos.pericope)
                  onSelectPericopeBadge?.(pos.pericope.pericopeNumber, pos.verseNumber);
              }}
            />
          )}
          {pos.verseCount > 0 && (
            <CommentIndicatorBadge
              compact
              ariaLabel={t('comments.onVerse', `Comments on verse ${pos.verseNumber}`, {
                verse: pos.verseNumber,
              })}
              count={pos.verseCount}
              variant='verse'
              onClick={() => onSelectVerseBadge?.(pos.verseNumber)}
            />
          )}
        </div>
      ))}
    </div>
  );
}
