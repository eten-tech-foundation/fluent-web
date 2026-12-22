import type { ActivePericopeTargetInfo, ComposerTargetSelection } from '../comments.types';
import type { TFunction } from 'i18next';

export interface TargetOption {
  value: string;
  label: string;
  target: ComposerTargetSelection;
  disabledReason?: string;
}

interface CommentTargetOptions {
  activePericope: ActivePericopeTargetInfo | null;
  bookName: string;
  currentChapterNumber: number;
  canCommentCurrentChapter: boolean;
  chapterCommentability: Record<string, boolean>;
  isPericopeMode: boolean;
  range: string;
}

export function getCommentTargets(
  {
    activePericope,
    bookName,
    currentChapterNumber,
    canCommentCurrentChapter,
    chapterCommentability,
    isPericopeMode,
    range,
  }: CommentTargetOptions,
  t: TFunction
): TargetOption[] {
  const verses = activePericope?.verses ?? [];
  const first = verses.at(0);
  const last = verses.at(-1);
  const noAccess = t('comments.noAccess', "You can't comment on this chapter.");
  const canComment = (chapter: number) =>
    chapter === currentChapterNumber
      ? canCommentCurrentChapter
      : chapterCommentability[chapter] === true;
  const options: TargetOption[] = [];
  if (!isPericopeMode) {
    options.push({
      value: 'this_verse',
      target: null,
      label: t('comments.thisVerse', 'This verse'),
      disabledReason: canCommentCurrentChapter ? undefined : noAccess,
    });
  }
  if (activePericope && first && last) {
    const start = `${bookName} ${first.chapterNumber}`;
    options.push({
      value: `pericope:${activePericope.pericopeNumber}`,
      target: { kind: 'pericope', pericopeNumber: activePericope.pericopeNumber },
      label: t('comments.pericopeTarget', `Pericope (${range})`, { range }),
      disabledReason: canComment(first.chapterNumber)
        ? undefined
        : t(
            'comments.noPericopeAccess',
            `This pericope starts in ${start}, which you can't comment on.`,
            { start }
          ),
    });
    if (isPericopeMode) {
      const spansChapters = first.chapterNumber !== last.chapterNumber;
      for (const { chapterNumber, verseNumber } of verses) {
        options.push({
          value: `verse:${chapterNumber}:${verseNumber}`,
          target: { kind: 'verse', chapterNumber, verseNumber },
          label: spansChapters
            ? `${chapterNumber}:${verseNumber}`
            : t('comments.verseOption', `Verse ${verseNumber}`, { verse: verseNumber }),
          disabledReason: canComment(chapterNumber) ? undefined : noAccess,
        });
      }
    }
  }
  return options;
}
