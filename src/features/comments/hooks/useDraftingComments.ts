import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useTranslation } from 'react-i18next';
import { createStore } from 'zustand';

import type { OpenVerseCommentsOptions } from '@/features/bible/components/DraftingGridVerse';
import type { ActiveVerseChangeHandler } from '@/features/bible/hooks/useDrafting';
import type { LeftTab } from '@/features/bible/hooks/useResourceStatePersistence';
import { orderedPericopeRefs } from '@/features/bible/lib/pericope-display';
import type {
  ActivePericopeTargetInfo,
  PericopeBadgeInfo,
  CommentChapterFilter,
  CommentScope,
  CommentThread,
  ComposerTargetSelection,
} from '@/features/comments/comments.types';
import type { CommentComposerHandle } from '@/features/comments/components/CommentComposer';
import type { CommentsPanel } from '@/features/comments/components/CommentsPanel';
import { useChapterComments, useCommentSummary } from '@/features/comments/hooks/useCommentQueries';
import { formatPericopeRange } from '@/features/comments/lib/format-comment';
import type { PericopeGroup, ProjectItem } from '@/lib/types';
import type { DisplayMode } from '@/store/store';

interface DraftingCommentsOptions {
  projectItem: Pick<ProjectItem, 'chapterAssignmentId' | 'chapterNumber' | 'book'>;
  currentUserId: number;
  commentsEnabled: boolean;
  showResources: boolean;
  effectiveActiveLeftTab: LeftTab;
  setActiveLeftTab: (tab: LeftTab) => void;
  setShowResources: (show: boolean) => void;
  activeVerseId: number;
  handleActiveVerseChange: ActiveVerseChangeHandler;
  pericopeList?: PericopeGroup[];
  isPericopeLoading: boolean;
  displayMode: DisplayMode;
}

// This hook stays mounted across the three editing surfaces and sidebar tab changes.
export function useDraftingComments({
  projectItem,
  currentUserId,
  commentsEnabled,
  showResources,
  effectiveActiveLeftTab,
  setActiveLeftTab,
  setShowResources,
  activeVerseId,
  handleActiveVerseChange,
  pericopeList,
  isPericopeLoading,
  displayMode,
}: DraftingCommentsOptions) {
  const { t } = useTranslation();
  const isChapterMode = displayMode === 'chapter';
  const isPericopeMode = displayMode === 'pericope';
  const [selectedCommentStage, setSelectedCommentStage] = useState<string | undefined>(undefined);
  const [commentsScope, setCommentsScope] = useState<CommentScope>('verse');
  const [commentChapterFilter, setCommentChapterFilter] = useState<CommentChapterFilter>({
    status: 'open',
    mine: false,
  });
  // Keep unsent text across panel unmounts without re-rendering the scripture
  // editors on every keystroke. Only the composer subscribes to this store.
  const draftSession = useMemo(
    () => ({
      chapterAssignmentId: projectItem.chapterAssignmentId,
      currentUserId,
      draftStore: createStore<string>(() => ''),
    }),
    [currentUserId, projectItem.chapterAssignmentId]
  );
  const [composerTarget, setComposerTarget] = useState<ComposerTargetSelection>(null);
  const [focusedThreadId, setFocusedThreadId] = useState<number | null>(null);
  const [externalVerseSelection, setExternalVerseSelection] = useState<{
    verseNumber: number;
    seq: number;
  } | null>(null);
  const commentsComposerRef = useRef<CommentComposerHandle | null>(null);
  const [composerFocusRequest, setComposerFocusRequest] = useState<{
    kind: 'composer' | 'target';
  } | null>(null);

  useEffect(() => {
    setSelectedCommentStage(undefined);
    setCommentsScope('verse');
    setCommentChapterFilter({ status: 'open', mine: false });
    setComposerTarget(null);
    setFocusedThreadId(null);
    setComposerFocusRequest(null);
    setExternalVerseSelection(null);
  }, [currentUserId, projectItem.chapterAssignmentId]);

  const commentSummaryQuery = useCommentSummary(
    projectItem.chapterAssignmentId,
    commentsEnabled,
    currentUserId
  );
  const shouldFetchComments =
    commentsEnabled && showResources && effectiveActiveLeftTab === 'comments';
  const chapterCommentsQuery = useChapterComments(
    projectItem.chapterAssignmentId,
    selectedCommentStage,
    shouldFetchComments,
    currentUserId
  );
  const commentSummary = commentsEnabled ? commentSummaryQuery.data : undefined;
  const { refetch: refreshThreads } = chapterCommentsQuery;
  const { refetch: refreshSummary } = commentSummaryQuery;
  // Enabling the list query fetches the selected stage. The always-mounted
  // summary also needs refreshing when the tab is opened again.
  useEffect(() => {
    if (shouldFetchComments) void refreshSummary();
  }, [shouldFetchComments, refreshSummary]);
  const refreshComments = useCallback(() => {
    void refreshThreads();
    void refreshSummary();
  }, [refreshThreads, refreshSummary]);
  const effectiveBookName =
    commentSummary?.bookName ?? chapterCommentsQuery.data?.bookName ?? projectItem.book;

  const activePericope = useMemo<ActivePericopeTargetInfo | null>(() => {
    if (!commentsEnabled || !pericopeList) return null;
    const match = pericopeList.find(group =>
      group.verses.some(
        v => v.chapterNumber === projectItem.chapterNumber && v.verseNumber === activeVerseId
      )
    );
    if (!match) return null;
    return {
      pericopeNumber: match.pericopeNumber,
      verses: orderedPericopeRefs(match),
    };
  }, [commentsEnabled, pericopeList, projectItem.chapterNumber, activeVerseId]);

  const { pericopeStartComments, pericopeOpenCounts } = useMemo(() => {
    const pericopeStartComments = new Map<number, PericopeBadgeInfo>();
    const pericopeOpenCounts = new Map<string, number>();
    if (pericopeList && commentSummary) {
      const { byVerse, byAdjacentVerse, byPericope, chapterNumber } = commentSummary;
      for (const group of pericopeList) {
        const refs = orderedPericopeRefs(group);
        const count = byPericope[group.pericopeNumber]?.openThreadCount ?? 0;
        // Only the pericope card combines verse counts with range-level comments.
        const total = refs.reduce((sum, ref) => {
          const verseCount =
            ref.chapterNumber === chapterNumber
              ? byVerse[ref.verseNumber]
              : byAdjacentVerse[`${ref.chapterNumber}:${ref.verseNumber}`];
          return sum + (verseCount ?? 0);
        }, count);
        if (total) pericopeOpenCounts.set(group.pericopeNumber, total);
        const firstHere = refs.find(ref => ref.chapterNumber === chapterNumber);
        const first = refs.at(0);
        const last = refs.at(-1);
        if (!count || !firstHere || !first || !last) continue;
        const range = formatPericopeRange({
          bookName: effectiveBookName,
          startChapterNumber: first.chapterNumber,
          startVerseNumber: first.verseNumber,
          endChapterNumber: last.chapterNumber,
          endVerseNumber: last.verseNumber,
        });
        pericopeStartComments.set(firstHere.verseNumber, {
          pericopeNumber: group.pericopeNumber,
          count,
          tooltip: t('comments.onReference', `Comments on ${range}`, { ref: range }),
        });
      }
    }
    return { pericopeStartComments, pericopeOpenCounts };
  }, [pericopeList, commentSummary, effectiveBookName, t]);

  useEffect(() => {
    if (isPericopeLoading) return;
    if (!activePericope) {
      if (composerTarget !== null) setComposerTarget(null);
      return;
    }
    if (
      composerTarget?.kind === 'pericope' &&
      composerTarget.pericopeNumber !== activePericope.pericopeNumber
    ) {
      setComposerTarget(null);
    } else if (
      composerTarget?.kind === 'verse' &&
      !activePericope.verses.some(
        v =>
          v.chapterNumber === composerTarget.chapterNumber &&
          v.verseNumber === composerTarget.verseNumber
      )
    ) {
      setComposerTarget(null);
    }
  }, [activePericope, composerTarget, isPericopeLoading]);

  useEffect(() => {
    if (
      !composerFocusRequest ||
      !showResources ||
      effectiveActiveLeftTab !== 'comments' ||
      !chapterCommentsQuery.data
    ) {
      return;
    }
    const kind = composerFocusRequest.kind;
    setComposerFocusRequest(null);
    requestAnimationFrame(() => {
      if (kind === 'target') {
        commentsComposerRef.current?.focusTargetSelect();
      } else {
        commentsComposerRef.current?.focusComposer();
      }
    });
  }, [composerFocusRequest, showResources, effectiveActiveLeftTab, chapterCommentsQuery.data]);

  const handleTabChange = useCallback(
    (tab: LeftTab) => {
      if (tab === 'comments' && shouldFetchComments) refreshComments();
      setActiveLeftTab(tab);
    },
    [refreshComments, shouldFetchComments, setActiveLeftTab]
  );

  // Indicators describe open threads in the current stage, even when the
  // last thing inspected in the panel was an earlier stage or a chapter list.
  const openComments = useCallback(
    (target: ComposerTargetSelection, focus?: 'target' | 'composer') => {
      if (shouldFetchComments && !selectedCommentStage) refreshComments();
      setSelectedCommentStage(undefined);
      setCommentsScope('verse');
      setFocusedThreadId(null);
      setComposerTarget(target);
      setComposerFocusRequest(focus ? { kind: focus } : null);
      setShowResources(true);
      setActiveLeftTab('comments');
    },
    [shouldFetchComments, selectedCommentStage, refreshComments, setActiveLeftTab, setShowResources]
  );

  const handleOpenVerseComments = useCallback(
    (verseNumber: number, options?: OpenVerseCommentsOptions) => {
      handleActiveVerseChange(verseNumber, { scroll: false });
      openComments(
        options?.targetPericopeNumber
          ? { kind: 'pericope', pericopeNumber: options.targetPericopeNumber }
          : null,
        options?.focusComposer ? 'composer' : undefined
      );
    },
    [handleActiveVerseChange, openComments]
  );

  const handleOpenPericopeComments = useCallback(
    (pericopeNumber: string, fallbackVerseNumber: number, options?: OpenVerseCommentsOptions) => {
      if (activePericope?.pericopeNumber !== pericopeNumber)
        handleActiveVerseChange(fallbackVerseNumber, { scroll: false });
      openComments(null, options?.focusComposer ? 'target' : undefined);
    },
    [activePericope, handleActiveVerseChange, openComments]
  );

  const handleOpenPericopeVerseBadge = useCallback(
    (pericopeNumber: string, chapterNumber: number, verseNumber: number) => {
      if (chapterNumber === projectItem.chapterNumber)
        handleActiveVerseChange(verseNumber, { scroll: false });
      else if (activePericope?.pericopeNumber !== pericopeNumber) {
        const first = pericopeList
          ?.find(g => g.pericopeNumber === pericopeNumber)
          ?.verses.find(v => v.chapterNumber === projectItem.chapterNumber);
        if (first) handleActiveVerseChange(first.verseNumber, { scroll: false });
      }
      openComments({ kind: 'verse', chapterNumber, verseNumber });
    },
    [projectItem.chapterNumber, activePericope, pericopeList, handleActiveVerseChange, openComments]
  );

  const handleSelectThreadFromChapter = useCallback(
    (thread: CommentThread) => {
      const firstHere =
        thread.startChapterNumber === projectItem.chapterNumber
          ? thread.startVerseNumber
          : (pericopeList
              ?.find(g => g.pericopeNumber === thread.pericopeNumber)
              ?.verses.find(v => v.chapterNumber === projectItem.chapterNumber)?.verseNumber ?? 1);
      handleActiveVerseChange(firstHere, { scroll: !isChapterMode });
      if (isChapterMode)
        setExternalVerseSelection(prev => ({ verseNumber: firstHere, seq: (prev?.seq ?? 0) + 1 }));
      setComposerTarget(
        thread.targetType === 'pericope' && thread.pericopeNumber
          ? { kind: 'pericope', pericopeNumber: thread.pericopeNumber }
          : isPericopeMode
            ? {
                kind: 'verse',
                chapterNumber: thread.startChapterNumber,
                verseNumber: thread.startVerseNumber,
              }
            : null
      );
      setFocusedThreadId(thread.id);
      setCommentsScope('verse');
      refreshComments();
    },
    [
      pericopeList,
      projectItem.chapterNumber,
      handleActiveVerseChange,
      isChapterMode,
      isPericopeMode,
      refreshComments,
    ]
  );

  const wasChapterMode = useRef(isChapterMode);
  useEffect(() => {
    if (!isChapterMode) setExternalVerseSelection(null);
    else if (!wasChapterMode.current && shouldFetchComments) {
      setExternalVerseSelection({ verseNumber: activeVerseId, seq: 1 });
    }
    wasChapterMode.current = isChapterMode;
  }, [activeVerseId, isChapterMode, shouldFetchComments]);

  const handleReviewWarningComments = useCallback(() => {
    setCommentChapterFilter({ status: 'open', mine: false });
    setCommentsScope('chapter');
    setSelectedCommentStage(undefined);
    setActiveLeftTab('comments');
    setShowResources(true);
    setFocusedThreadId(null);
    if (shouldFetchComments && !selectedCommentStage) refreshComments();
  }, [
    shouldFetchComments,
    selectedCommentStage,
    refreshComments,
    setActiveLeftTab,
    setShowResources,
  ]);

  const panelProps: ComponentProps<typeof CommentsPanel> = {
    ref: commentsComposerRef,
    activePericope,
    activeVerseNumber: activeVerseId,
    bookName: effectiveBookName,
    ...draftSession,
    chapterFilter: commentChapterFilter,
    composerTarget,
    currentChapterNumber: projectItem.chapterNumber,
    data: chapterCommentsQuery.data,
    displayMode,
    focusedThreadId,
    isError: chapterCommentsQuery.isError,
    isLoading: chapterCommentsQuery.isLoading,
    scope: commentsScope,
    selectedStage: selectedCommentStage,
    onChangeChapterFilter: setCommentChapterFilter,
    onChangeComposerTarget: setComposerTarget,
    onChangeScope: setCommentsScope,
    onChangeStage: stage => {
      setSelectedCommentStage(
        stage === chapterCommentsQuery.data?.currentStage.id ? undefined : stage
      );
      setFocusedThreadId(null);
    },
    onRefresh: refreshComments,
    onSelectThreadFromChapter: handleSelectThreadFromChapter,
  };

  return {
    panelProps,
    commentSummary,
    refreshSummary,
    pericopeStartComments,
    pericopeOpenCounts,
    externalVerseSelection,
    handleTabChange,
    handleOpenVerseComments,
    handleOpenPericopeComments,
    handleOpenPericopeVerseBadge,
    handleReviewWarningComments,
  };
}
