import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';

import { ChevronDown, ChevronUp, Lock, MessageSquare, MessagesSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { DisplayMode } from '@/store/store';

import { useCommentMutations } from '../hooks/useCommentMutations';
import { getCommentTargets } from '../lib/comment-targets';
import { formatPericopeRange } from '../lib/format-comment';
import { groupScopedThreads } from '../lib/group-scoped-threads';

import { CommentComposer, type CommentComposerHandle } from './CommentComposer';
import { CommentClock } from './CommentHeader';
import { CommentThreadCard } from './CommentThreadCard';
import { DeleteCommentDialog } from './DeleteCommentDialog';
import { StageSelector } from './StageSelector';
import { WholeChapterCommentList } from './WholeChapterCommentList';

import type {
  ActivePericopeTargetInfo,
  ChapterCommentsResponse,
  CommentChapterFilter,
  CommentScope,
  CommentThread,
  ComposerTargetSelection,
} from '../comments.types';
import type { StoreApi } from 'zustand';

interface CommentsPanelProps {
  chapterAssignmentId: number;
  data: ChapterCommentsResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  displayMode: DisplayMode;
  bookName: string;
  currentChapterNumber: number;
  activeVerseNumber: number;
  activePericope: ActivePericopeTargetInfo | null;
  selectedStage: string | undefined;
  onChangeStage: (stageId: string) => void;
  scope: CommentScope;
  onChangeScope: (scope: CommentScope) => void;
  chapterFilter: CommentChapterFilter;
  onChangeChapterFilter: (next: CommentChapterFilter) => void;
  focusedThreadId: number | null;
  currentUserId?: number;
  draftStore: StoreApi<string>;
  composerTarget: ComposerTargetSelection;
  onChangeComposerTarget: (target: ComposerTargetSelection) => void;
  onRefresh?: () => void;
  onSelectThreadFromChapter: (thread: CommentThread) => void;
}

export const CommentsPanel = forwardRef<CommentComposerHandle, CommentsPanelProps>(
  (
    {
      chapterAssignmentId,
      data,
      isLoading,
      isError,
      displayMode,
      bookName,
      currentChapterNumber,
      activeVerseNumber,
      activePericope,
      selectedStage,
      onChangeStage,
      scope,
      onChangeScope,
      chapterFilter,
      onChangeChapterFilter,
      focusedThreadId,
      currentUserId,
      draftStore,
      composerTarget,
      onChangeComposerTarget,
      onRefresh,
      onSelectThreadFromChapter,
    },
    composerRef
  ) => {
    const { t } = useTranslation();
    const [replyingThreadId, setReplyingThreadId] = useState<number | null>(null);
    const [showResolvedByStage, setShowResolvedByStage] = useState<Record<string, boolean>>({});
    const [pendingDelete, setPendingDelete] = useState<
      { mode: 'comment'; commentId: number } | { mode: 'thread'; threadId: number } | null
    >(null);
    const threadListRef = useRef<HTMLDivElement>(null);

    const mutations = useCommentMutations(chapterAssignmentId, currentUserId, body => {
      if (draftStore.getState() === body) draftStore.setState('');
    });

    useEffect(() => {
      setReplyingThreadId(null);
    }, [selectedStage, scope]);

    const effectiveStageId = data?.selectedStage.id ?? data?.currentStage.id ?? 'current';
    const isResolvedExpanded = Boolean(showResolvedByStage[effectiveStageId]);
    const toggleResolved = () => {
      if (!isResolvedExpanded) onRefresh?.();
      setShowResolvedByStage(prev => ({ ...prev, [effectiveStageId]: !prev[effectiveStageId] }));
    };
    useEffect(() => {
      if (
        scope === 'verse' &&
        focusedThreadId != null &&
        data?.threads.some(thread => thread.id === focusedThreadId && thread.status === 'resolved')
      ) {
        setShowResolvedByStage(prev =>
          prev[effectiveStageId] ? prev : { ...prev, [effectiveStageId]: true }
        );
      }
    }, [effectiveStageId, focusedThreadId, scope, data?.threads]);

    const pericopeVerses = activePericope?.verses ?? [];
    const pericopeFirst = pericopeVerses.at(0);
    const pericopeLast = pericopeVerses.at(-1);
    const pericopeStartChapter = pericopeFirst?.chapterNumber ?? currentChapterNumber;
    const activePericopeRange =
      pericopeFirst && pericopeLast
        ? formatPericopeRange({
            bookName,
            startChapterNumber: pericopeFirst.chapterNumber,
            startVerseNumber: pericopeFirst.verseNumber,
            endChapterNumber: pericopeLast.chapterNumber,
            endVerseNumber: pericopeLast.verseNumber,
          })
        : '';

    const headerTitle = (() => {
      if (scope === 'chapter') return `${bookName} ${currentChapterNumber}`;
      if (displayMode === 'pericope' && activePericopeRange) return activePericopeRange;
      return `${bookName} ${currentChapterNumber}:${activeVerseNumber}`;
    })();

    const firstToggleLabel =
      displayMode === 'pericope'
        ? t('comments.thisPericope', 'This pericope')
        : t('comments.thisVerse', 'This verse');
    const isCurrentStage = data?.selectedStage.isCurrent ?? true;
    const options =
      data && !isError && isCurrentStage && scope === 'verse'
        ? getCommentTargets(
            {
              activePericope,
              bookName,
              currentChapterNumber,
              canCommentCurrentChapter: data.canComment,
              chapterCommentability: data.chapterCommentability,
              isPericopeMode: displayMode === 'pericope',
              range: activePericopeRange,
            },
            t
          )
        : [];
    const showComposer = options.some(option => !option.disabledReason);

    const { openPericopeThreads, verseGroups, resolvedThreads } = useMemo(
      () =>
        groupScopedThreads(
          scope === 'verse' ? data : undefined,
          activePericope,
          currentChapterNumber,
          activeVerseNumber,
          displayMode === 'pericope'
        ),
      [scope, data, activePericope, currentChapterNumber, activeVerseNumber, displayMode]
    );
    const hasAnyScopedThreads =
      openPericopeThreads.length > 0 || verseGroups.length > 0 || resolvedThreads.length > 0;

    const handleConfirmDelete = () => {
      if (!pendingDelete) return;
      const onSuccess = () => setPendingDelete(null);
      if (pendingDelete.mode === 'thread') {
        mutations.deleteThread.mutate(pendingDelete.threadId, { onSuccess });
      } else {
        mutations.deleteComment.mutate(pendingDelete.commentId, { onSuccess });
      }
    };

    const handleSubmitComposer = (body: string, target: ComposerTargetSelection) => {
      const chapter =
        target?.kind === 'pericope'
          ? pericopeStartChapter
          : (target?.chapterNumber ?? currentChapterNumber);
      const payload =
        target?.kind === 'pericope'
          ? { targetType: 'pericope' as const, pericopeNumber: target.pericopeNumber }
          : {
              targetType: 'verse' as const,
              verseNumber: target?.verseNumber ?? activeVerseNumber,
              targetChapterNumber: target?.chapterNumber,
            };
      mutations.createThread.mutate(
        { ...payload, body, expectedStage: data?.chapterStages?.[chapter] },
        {
          onSuccess: thread => {
            requestAnimationFrame(() => {
              const list = threadListRef.current;
              const card = list?.querySelector<HTMLElement>(`[data-thread-id="${thread.id}"]`);
              if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
              else if (list && typeof list.scrollTo === 'function')
                list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
            });
          },
        }
      );
    };

    const pericopeLabel = (range: string) =>
      t('comments.pericope', `Pericope: ${range}`, { range });
    const startedIn = (thread: CommentThread) => {
      const chapter = `${thread.startedInBookName ?? bookName} ${thread.startedInChapterNumber}`;
      return t('comments.started', `Started in ${chapter}.`, { chapter });
    };
    const renderThreadCard = (thread: CommentThread, includeTargetLabel = false) => {
      const targetLabel = includeTargetLabel
        ? thread.targetType === 'pericope'
          ? pericopeLabel(formatPericopeRange({ ...thread, bookName: thread.bookName || bookName }))
          : `${thread.bookName || bookName} ${thread.startChapterNumber}:${thread.startVerseNumber}`
        : undefined;
      const startedInLabel =
        includeTargetLabel && thread.startedInChapterNumber != null ? startedIn(thread) : undefined;

      return (
        <CommentThreadCard
          key={thread.id}
          highlighted={focusedThreadId === thread.id}
          isPendingReply={mutations.replyToThread.isPending}
          isReplying={replyingThreadId === thread.id}
          startedInLabel={startedInLabel}
          targetLabel={targetLabel}
          thread={isCurrentStage ? thread : { ...thread, isReadOnly: true }}
          onCancelReply={() => setReplyingThreadId(null)}
          onReopen={() => mutations.reopenThread.mutate(thread.id)}
          onRequestDeleteComment={commentId => setPendingDelete({ mode: 'comment', commentId })}
          onRequestDeleteThread={() => setPendingDelete({ mode: 'thread', threadId: thread.id })}
          onResolve={() => mutations.resolveThread.mutate(thread.id)}
          onStartReply={() => {
            setReplyingThreadId(thread.id);
            onRefresh?.();
          }}
          onSubmitReply={body =>
            mutations.replyToThread.mutate(
              { threadId: thread.id, body },
              {
                onSuccess: () => setReplyingThreadId(null),
              }
            )
          }
        />
      );
    };

    const emptyScopeCopy =
      displayMode === 'pericope'
        ? t('comments.emptyPericope', 'No comments on this pericope yet.')
        : t('comments.emptyVerse', 'No comments on this verse yet.');

    return (
      <div className='flex h-full min-w-0 flex-col overflow-hidden [overflow-wrap:anywhere]'>
        <div className='space-y-2.5 px-3 pt-4 pb-2.5'>
          <h2 className='text-foreground text-lg font-bold'>{headerTitle}</h2>

          {data && data.stages.length > 0 && (
            <StageSelector
              selectedStageId={data.selectedStage.id}
              stages={data.stages}
              onChangeStage={onChangeStage}
            />
          )}

          <div
            aria-label={t('comments.scope', 'Comment scope')}
            className='bg-muted grid grid-cols-2 gap-0.5 rounded-sm p-[3px]'
            role='group'
          >
            {(['verse', 'chapter'] as const).map(view => (
              <button
                key={view}
                aria-pressed={scope === view}
                className='text-muted-foreground hover:text-foreground focus-visible:ring-primary aria-pressed:bg-background aria-pressed:text-foreground min-h-7.5 rounded-md px-2 text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none aria-pressed:shadow-sm'
                type='button'
                onClick={() => {
                  onChangeScope(view);
                  if (view === 'verse') onRefresh?.();
                }}
              >
                {view === 'verse' ? firstToggleLabel : t('comments.whole', 'Whole chapter')}
              </button>
            ))}
          </div>
        </div>

        <CommentClock>
          <div ref={threadListRef} className='flex-1 space-y-3 overflow-y-auto px-3 pb-3'>
            {data && !data.selectedStage.isCurrent && (
              <div className='bg-muted text-muted-foreground flex items-center gap-2 rounded-md px-3 py-2 text-[13px] font-medium'>
                <Lock aria-hidden='true' className='h-3.5 w-3.5 shrink-0' />
                <span>
                  {t(
                    'comments.readOnly',
                    `Comments from ${data.selectedStage.label} are read-only.`,
                    { stage: data.selectedStage.label }
                  )}
                </span>
              </div>
            )}

            {isLoading && (
              <p className='text-muted-foreground py-6 text-center text-sm'>
                {t('comments.loading', 'Loading…')}
              </p>
            )}
            {isError && (
              <div className='text-destructive py-6 text-center text-sm' role='alert'>
                {t('comments.loadError', 'Failed to load comments.')}{' '}
                {onRefresh && (
                  <button className='underline' type='button' onClick={onRefresh}>
                    {t('retry', 'Retry')}
                  </button>
                )}
              </div>
            )}

            {!isLoading && !isError && data && scope === 'chapter' && (
              <WholeChapterCommentList
                bookName={bookName}
                currentChapterNumber={currentChapterNumber}
                currentUserId={currentUserId}
                filter={chapterFilter}
                threads={data.threads}
                onChangeFilter={onChangeChapterFilter}
                onSelectThread={onSelectThreadFromChapter}
              />
            )}

            {!isLoading && !isError && data && scope === 'verse' && (
              <>
                {!hasAnyScopedThreads && (
                  <p className='text-muted-foreground py-8 text-center text-sm'>{emptyScopeCopy}</p>
                )}

                {openPericopeThreads.length > 0 && activePericopeRange && (
                  <div className='space-y-2'>
                    <div className='flex items-center justify-between gap-2'>
                      <div className='text-primary flex items-center gap-1.5 text-[13px] font-bold'>
                        <MessagesSquare aria-hidden='true' className='h-3.5 w-3.5 shrink-0' />
                        <span>{pericopeLabel(activePericopeRange)}</span>
                      </div>
                      {openPericopeThreads[0]?.startedInChapterNumber != null && (
                        <span className='text-muted-foreground inline-flex items-center gap-1 text-[11px] italic'>
                          <Lock aria-hidden='true' className='h-3 w-3 shrink-0' />
                          <span>{startedIn(openPericopeThreads[0])}</span>
                        </span>
                      )}
                    </div>
                    <div className='space-y-3'>
                      {openPericopeThreads.map(thread => renderThreadCard(thread))}
                    </div>
                  </div>
                )}

                {verseGroups.map(({ reference, threads }) => (
                  <div key={reference} className='space-y-2'>
                    <div className='text-muted-foreground flex items-center gap-1.5 text-[13px] font-bold'>
                      <MessageSquare aria-hidden='true' className='h-3.5 w-3.5 shrink-0' />
                      <span>
                        {bookName} {reference}
                      </span>
                    </div>
                    <div className='space-y-3'>
                      {threads.map(thread => renderThreadCard(thread))}
                    </div>
                  </div>
                ))}

                {resolvedThreads.length > 0 && (
                  <div className='space-y-2'>
                    <button
                      aria-expanded={isResolvedExpanded}
                      className='text-muted-foreground hover:text-primary inline-flex min-h-7.5 items-center gap-1.5 px-1 text-[13px] font-semibold transition-colors'
                      type='button'
                      onClick={toggleResolved}
                    >
                      {isResolvedExpanded ? (
                        <ChevronUp aria-hidden='true' className='h-3.5 w-3.5' />
                      ) : (
                        <ChevronDown aria-hidden='true' className='h-3.5 w-3.5' />
                      )}
                      <span>
                        {isResolvedExpanded
                          ? t('comments.hideResolved', 'Hide resolved')
                          : t(
                              'comments.showResolved',
                              `Show resolved (${resolvedThreads.length})`,
                              { total: resolvedThreads.length }
                            )}
                      </span>
                    </button>
                    {isResolvedExpanded && (
                      <div className='space-y-2'>
                        {resolvedThreads.map(thread => renderThreadCard(thread, true))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </CommentClock>

        {showComposer && (
          <CommentComposer
            ref={composerRef}
            draftStore={draftStore}
            isPending={mutations.isCreatingThread}
            isPericopeMode={displayMode === 'pericope'}
            options={options}
            target={composerTarget}
            onChangeTarget={onChangeComposerTarget}
            onSubmit={handleSubmitComposer}
          />
        )}

        <DeleteCommentDialog
          isPending={mutations.deleteThread.isPending || mutations.deleteComment.isPending}
          mode={pendingDelete?.mode ?? 'comment'}
          open={pendingDelete !== null}
          onCancel={() => setPendingDelete(null)}
          onConfirm={handleConfirmDelete}
        />
      </div>
    );
  }
);

CommentsPanel.displayName = 'CommentsPanel';
