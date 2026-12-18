import React, { useEffect, useMemo, useRef } from 'react';

import { useMatch, useNavigate } from '@tanstack/react-router';
import { Loader } from 'lucide-react';
import { toast } from 'sonner';

import { AssistantConversationProvider } from '@/features/assistant/components/AssistantConversationProvider';
import { useSyncGlobalAiSetting } from '@/features/bible/hooks/useSyncGlobalAiSetting';
import { type translationLoader } from '@/features/bible/TranslationLoader';
import { useRefreshUserDetail } from '@/hooks/useRefreshUserDetail';
import { getActiveGrants, hasGrantForProject, isObserverForProjectGrant } from '@/lib/grant-utils';
import { useAppStore } from '@/store/store';

import { DraftingAudioPageBoundary } from './DraftingAudioPageBoundary';
import { DraftingUI } from './DraftingUI';

type LoaderData = Awaited<ReturnType<typeof translationLoader>>;

const DraftingPage: React.FC = () => {
  const userdetail = useAppStore(state => state.userdetail);
  const currentProjectItem = useAppStore(state => state.currentProjectItem);
  const setRoleChangeWarning = useAppStore(state => state.setRoleChangeWarning);
  const { refresh: refreshUserDetail } = useRefreshUserDetail();

  useEffect(() => {
    refreshUserDetail();
  }, [refreshUserDetail]);

  const translationMatch = useMatch({
    from: '/_authenticated/translation/$bookId/$chapterNumber',
    shouldThrow: false,
  });

  const viewMatch = useMatch({
    from: '/_authenticated/view/$bookId/$chapterNumber',
    shouldThrow: false,
  });

  const rawLoaderData = translationMatch
    ? translationMatch.loaderData
    : viewMatch
      ? viewMatch.loaderData
      : undefined;

  const loaderData = rawLoaderData as LoaderData | undefined;

  // A cancelled load can finish while another assignment is loading. Keep its editor
  // unmounted so stale content and Chapter availability cannot appear for the selected task.
  const projectItem =
    loaderData &&
    (!currentProjectItem ||
      currentProjectItem.chapterAssignmentId === loaderData.projectItem.chapterAssignmentId)
      ? (currentProjectItem ?? loaderData.projectItem)
      : undefined;

  const activeGrants = useMemo(
    () => getActiveGrants(userdetail?.grants, userdetail?.lastActiveOrgId),
    [userdetail?.grants, userdetail?.lastActiveOrgId]
  );
  const targetProjectId = projectItem?.projectId;

  const isObserverForProject = useMemo(
    () => isObserverForProjectGrant(userdetail, targetProjectId),
    [userdetail, targetProjectId]
  );

  const hasProjectGrant = useMemo(() => {
    if (!targetProjectId || !userdetail) return true;
    return hasGrantForProject(activeGrants, targetProjectId);
  }, [activeGrants, targetProjectId, userdetail]);

  // Observer view or explicit /view route is ALWAYS read-only
  const isReadOnly = !!viewMatch || isObserverForProject;

  const navigate = useNavigate();

  const translationParams = translationMatch?.params as
    | { bookId?: string; chapterNumber?: string }
    | undefined;

  const viewParams = viewMatch?.params as { bookId?: string; chapterNumber?: string } | undefined;

  const currentRoutePath = translationMatch
    ? `/translation/${translationParams?.bookId ?? ''}/${translationParams?.chapterNumber ?? ''}`
    : viewMatch
      ? `/view/${viewParams?.bookId ?? ''}/${viewParams?.chapterNumber ?? ''}`
      : null;

  const currentArrivalKey =
    currentRoutePath && projectItem?.chapterAssignmentId != null
      ? `${currentRoutePath}:${projectItem.chapterAssignmentId}`
      : null;

  const lastHandledPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (targetProjectId && !hasProjectGrant) {
      toast.error('You have been removed from this project.');
      setRoleChangeWarning(false);
      void navigate({ to: '/', replace: true });
      return;
    }

    const isNewRouteArrival =
      currentArrivalKey !== null && lastHandledPathRef.current !== currentArrivalKey;

    if (isNewRouteArrival && translationMatch && isObserverForProject) {
      const bookId = translationParams?.bookId ?? '';
      const chapterNumber = translationParams?.chapterNumber ?? '';
      lastHandledPathRef.current = `/view/${bookId}/${chapterNumber}:${projectItem?.chapterAssignmentId ?? ''}`;
      setRoleChangeWarning(false);
      if (translationParams?.bookId && translationParams.chapterNumber) {
        void navigate({
          to: '/view/$bookId/$chapterNumber',
          params: {
            bookId: translationParams.bookId,
            chapterNumber: translationParams.chapterNumber,
          },
          search: prev => prev,
          replace: true,
        });
      }
      return;
    }

    if (currentArrivalKey) {
      lastHandledPathRef.current = currentArrivalKey;
    }
  }, [
    currentArrivalKey,
    translationMatch,
    isObserverForProject,
    hasProjectGrant,
    targetProjectId,
    projectItem?.chapterAssignmentId,
    navigate,
    setRoleChangeWarning,
    translationParams?.bookId,
    translationParams?.chapterNumber,
  ]);

  useEffect(() => {
    return () => {
      setRoleChangeWarning(false);
    };
  }, [setRoleChangeWarning]);

  // Sync the user's global AI auto-enable preference to this chapter.
  // Must be called after isReadOnly is derived — the hook skips syncing for read-only views.
  useSyncGlobalAiSetting(
    projectItem?.chapterAssignmentId,
    projectItem?.projectId,
    projectItem?.isAiEnabled,
    isReadOnly,
    projectItem
  );

  const assistantIntent = currentProjectItem ?? projectItem;
  const intent = assistantIntent
    ? `${assistantIntent.projectId}:${assistantIntent.chapterAssignmentId}`
    : 'unresolved';
  const content =
    !loaderData || !userdetail || !projectItem ? (
      <div className='flex h-screen items-center justify-center'>
        <Loader className='h-8 w-8 animate-spin' />
      </div>
    ) : (
      <DraftingAudioPageBoundary
        key={translationMatch ? 'translation' : 'view'}
        pageKey={String(projectItem.chapterAssignmentId)}
      >
        <DraftingUI
          key={projectItem.chapterAssignmentId}
          projectItem={projectItem}
          readOnly={isReadOnly}
          sourceVerses={loaderData.sourceVerses}
          targetVerses={loaderData.targetVerses}
          userdetail={userdetail}
        />
      </DraftingAudioPageBoundary>
    );
  return (
    <AssistantConversationProvider
      actorId={userdetail?.id ?? null}
      intent={intent}
      projectId={assistantIntent?.projectId ?? null}
      selector={
        assistantIntent
          ? { bookCode: assistantIntent.bookCode, chapter: assistantIntent.chapterNumber }
          : undefined
      }
    >
      {content}
    </AssistantConversationProvider>
  );
};

export default DraftingPage;
