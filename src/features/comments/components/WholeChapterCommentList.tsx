import React from 'react';

import { AudioLines, CheckCheck, Lock, MessageSquare, MessagesSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { formatPericopeRange } from '../lib/format-comment';

import { CommentHeader } from './CommentHeader';

import type { CommentChapterFilter, CommentThread } from '../comments.types';

interface WholeChapterCommentListProps {
  threads: CommentThread[];
  bookName: string;
  currentChapterNumber: number;
  currentUserId?: number;
  filter: CommentChapterFilter;
  onChangeFilter: (next: CommentChapterFilter) => void;
  onSelectThread: (thread: CommentThread) => void;
}

interface ChapterGroup {
  key: string;
  kind: 'pericope' | 'verse';
  heading: string;
  startedInNote: string | null;
  threads: CommentThread[];
}

function threadHasParticipant(thread: CommentThread, userId?: number): boolean {
  if (!userId) return false;
  if (thread.topLevelComment.author.id === userId) return true;
  return thread.replies.some(reply => reply.author.id === userId);
}

export const WholeChapterCommentList: React.FC<WholeChapterCommentListProps> = ({
  threads,
  bookName,
  currentChapterNumber,
  currentUserId,
  filter,
  onChangeFilter,
  onSelectThread,
}) => {
  const { t } = useTranslation();
  const filteredThreads = threads.filter(thread => {
    const matchesStatus =
      filter.status === 'resolved'
        ? thread.status === 'resolved'
        : thread.status === 'open' || thread.status === 'left_open';
    if (!matchesStatus) return false;
    if (filter.mine && !threadHasParticipant(thread, currentUserId)) return false;
    return true;
  });

  // The API already orders a target's threads by creation time and id.
  // Sort groups only, keeping a pericope ahead of its starting verse.
  const byTarget = new Map<string, ChapterGroup>();
  for (const thread of filteredThreads) {
    const pericope = thread.targetType === 'pericope';
    const key = pericope ? `pericope:${thread.pericopeNumber}` : `verse:${thread.startVerseNumber}`;
    const existing = byTarget.get(key);
    if (existing) {
      existing.threads.push(thread);
      continue;
    }
    const reference = formatPericopeRange({ ...thread, bookName: undefined });
    byTarget.set(key, {
      key,
      kind: thread.targetType,
      heading: pericope
        ? t('comments.pericope', `Pericope: ${reference}`, { range: reference })
        : reference,
      startedInNote:
        pericope && thread.startChapterNumber < currentChapterNumber
          ? t('comments.started', `Started in ${bookName} ${thread.startChapterNumber}.`, {
              chapter: `${bookName} ${thread.startChapterNumber}`,
            })
          : null,
      threads: [thread],
    });
  }
  const groups = [...byTarget.values()].sort(
    (a, b) =>
      a.threads[0].startChapterNumber - b.threads[0].startChapterNumber ||
      a.threads[0].startVerseNumber - b.threads[0].startVerseNumber ||
      Number(a.kind === 'verse') - Number(b.kind === 'verse')
  );

  const emptyMessage =
    filter.status === 'open' && !filter.mine
      ? t('comments.emptyChapter', 'No open comments in this chapter.')
      : t('comments.emptyFilter', 'No comments match these filters.');

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center gap-2'>
        {(
          [
            { key: 'open', label: t('comments.open', 'Open') },
            { key: 'resolved', label: t('comments.resolved', 'Resolved') },
            { key: 'mine', label: t('comments.mine', 'Mine') },
          ] as const
        ).map(({ key, label }) => {
          const selected = key === 'mine' ? filter.mine : filter.status === key;
          return (
            <Button
              key={key}
              aria-pressed={selected}
              className='border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground text-primary hover:text-primary h-7.5 rounded-full border-2 px-3.5 text-[13px] font-semibold'
              size='sm'
              type='button'
              variant='outline'
              onClick={() =>
                onChangeFilter(
                  key === 'mine' ? { ...filter, mine: !filter.mine } : { ...filter, status: key }
                )
              }
            >
              {label}
            </Button>
          );
        })}
      </div>

      {groups.length === 0 ? (
        <p className='text-muted-foreground py-6 text-center text-sm'>{emptyMessage}</p>
      ) : (
        <div className='space-y-3'>
          {groups.map(group => {
            const Icon = group.kind === 'pericope' ? MessagesSquare : MessageSquare;
            return (
              <div key={group.key} className='space-y-2'>
                <div className='flex items-center justify-between gap-2'>
                  <div
                    className={cn(
                      'flex items-center gap-1.5 text-[13px] font-bold',
                      group.kind === 'pericope' ? 'text-primary' : 'text-muted-foreground'
                    )}
                  >
                    <Icon aria-hidden='true' className='h-3.5 w-3.5 shrink-0' />
                    <span>{group.heading}</span>
                  </div>
                  {group.startedInNote && (
                    <span className='text-muted-foreground inline-flex items-center gap-1 text-[11px] italic'>
                      <Lock aria-hidden='true' className='h-3 w-3 shrink-0' />
                      <span>{group.startedInNote}</span>
                    </span>
                  )}
                </div>

                <div className='space-y-2'>
                  {group.threads.map(thread => {
                    const top = thread.topLevelComment;
                    const replyCount = thread.replies.length;
                    return (
                      <button
                        key={thread.id}
                        className='bg-background hover:bg-muted/70 focus-visible:ring-ring block w-full rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none'
                        type='button'
                        onClick={() => onSelectThread(thread)}
                      >
                        <CommentHeader comment={top}>
                          {thread.status === 'left_open' && (
                            <span className='border-border bg-muted rounded-full border px-2 py-0.5 font-semibold'>
                              {t('comments.leftOpen', 'Left open')}
                            </span>
                          )}
                        </CommentHeader>

                        <div className='text-foreground mt-1 text-sm leading-normal'>
                          {top.mediaType === 'audio' ? (
                            <span className='text-muted-foreground inline-flex items-center gap-1.5'>
                              <AudioLines aria-hidden='true' className='h-3.5 w-3.5' />
                              <span>{t('comments.audio', 'Audio comment')}</span>
                            </span>
                          ) : (
                            <p className='line-clamp-2 break-words whitespace-pre-wrap'>
                              {top.body}
                            </p>
                          )}
                        </div>

                        {(replyCount > 0 || thread.status === 'resolved') && (
                          <div className='mt-1 flex items-center gap-2 text-xs font-semibold'>
                            {replyCount > 0 && (
                              <span className='text-muted-foreground'>
                                {t(
                                  'comments.replies',
                                  `${replyCount} ${replyCount === 1 ? 'reply' : 'replies'}`,
                                  { count: replyCount }
                                )}
                              </span>
                            )}
                            {thread.status === 'resolved' && (
                              <span className='text-success inline-flex items-center gap-1'>
                                <CheckCheck aria-hidden='true' className='h-3 w-3 shrink-0' />
                                <span>{t('comments.resolved', 'Resolved')}</span>
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
