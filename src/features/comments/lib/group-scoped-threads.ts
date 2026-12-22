import type {
  ActivePericopeTargetInfo,
  ChapterCommentsResponse,
  CommentThread,
} from '../comments.types';

// Preserve scripture order across chapter boundaries. A pericope's own
// discussion precedes its verses, and resolved threads share one disclosure.
export function groupScopedThreads(
  data: ChapterCommentsResponse | undefined,
  pericope: ActivePericopeTargetInfo | null,
  chapterNumber: number,
  verseNumber: number,
  pericopeMode: boolean
) {
  const refs = pericopeMode && pericope ? pericope.verses : [{ chapterNumber, verseNumber }];
  const byVerse = new Map<string, CommentThread[]>();
  for (const ref of refs) byVerse.set(`${ref.chapterNumber}:${ref.verseNumber}`, []);
  const openPericopeThreads: CommentThread[] = [];
  const resolvedThreads: CommentThread[] = [];
  function group(thread: CommentThread) {
    const target =
      thread.targetType === 'verse'
        ? byVerse.get(`${thread.startChapterNumber}:${thread.startVerseNumber}`)
        : thread.pericopeNumber === pericope?.pericopeNumber
          ? openPericopeThreads
          : undefined;
    if (!target) return;
    if (thread.status === 'resolved') resolvedThreads.push(thread);
    else target.push(thread);
  }
  data?.threads.forEach(group);
  if (pericopeMode && data?.selectedStage.isCurrent) data.adjacentThreads.forEach(group);
  const verseGroups = Array.from(byVerse, ([reference, threads]) => ({
    reference,
    threads,
  })).filter(group => group.threads.length > 0);
  resolvedThreads.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
  return { openPericopeThreads, verseGroups, resolvedThreads };
}
