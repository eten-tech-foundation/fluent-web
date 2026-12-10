import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMatch, useNavigate } from '@tanstack/react-router';
import { Info, Loader, X } from 'lucide-react';
import { toast } from 'sonner';

import { AssistantConversationProvider } from '@/features/assistant/components/AssistantConversationProvider';
import { useSyncGlobalAiSetting } from '@/features/bible/hooks/useSyncGlobalAiSetting';
import { type translationLoader } from '@/features/bible/TranslationLoader';
import { useProjectWorkflow } from '@/features/projects/hooks/useProjectWorkflow';
import { useRefreshUserDetail } from '@/hooks/useRefreshUserDetail';
import {
  getActiveGrants,
  getActiveRoleGrants,
  hasGrantForProject,
  isManager,
  isObserver,
  ORG_LEVEL_ROLES,
} from '@/lib/grant-utils';
import { ChapterAssignmentStatus, getDisplayRole, ROLES } from '@/lib/types';
import { useAppStore } from '@/store/store';

import { DraftingAudioPageBoundary } from './DraftingAudioPageBoundary';
import { DraftingUI } from './DraftingUI';

type LoaderData = Awaited<ReturnType<typeof translationLoader>>;

interface RoleMismatchBannerProps {
  activeRoleName: string | null | undefined;
  editingRole: string | undefined;
  onSwitchToEditor: () => void;
  onDismiss: () => void;
}

const RoleMismatchBanner: React.FC<RoleMismatchBannerProps> = ({
  activeRoleName,
  editingRole,
  onSwitchToEditor,
  onDismiss,
}) => {
  const activeRoleLabel = activeRoleName ? getDisplayRole(activeRoleName) : 'view';
  const roleLabel = editingRole ? getDisplayRole(editingRole) : '';

  return (
    <div
      className='flex shrink-0 items-center justify-between border-b border-blue-200 bg-blue-50 px-6 py-2.5 text-sm text-blue-900 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200'
      role='alert'
    >
      <div className='flex min-w-0 items-center gap-2.5'>
        <Info className='h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400' />
        <span className='truncate'>
          You are viewing this chapter in <strong>{activeRoleLabel} mode</strong> (read-only).
          {editingRole && (
            <span className='ml-1 opacity-90'>
              To edit this chapter, switch your active role to {roleLabel}.
            </span>
          )}
        </span>
      </div>
      <div className='ml-4 flex shrink-0 items-center gap-2.5'>
        {editingRole && (
          <button
            className='cursor-pointer rounded-md bg-blue-600 px-3 py-1 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600'
            type='button'
            onClick={onSwitchToEditor}
          >
            Switch to {roleLabel}
          </button>
        )}
        <button
          aria-label='Dismiss notification'
          className='cursor-pointer rounded p-1 text-blue-700 transition-colors hover:bg-blue-200/50 dark:text-blue-300 dark:hover:bg-blue-900'
          type='button'
          onClick={onDismiss}
        >
          <X className='h-4 w-4' />
        </button>
      </div>
    </div>
  );
};

const DraftingPage: React.FC = () => {
  const userdetail = useAppStore(state => state.userdetail);
  const setUserDetail = useAppStore(state => state.setUserDetail);
  const currentProjectItem = useAppStore(state => state.currentProjectItem);
  const setRoleChangeWarning = useAppStore(state => state.setRoleChangeWarning);
  const isOrgSwitching = useAppStore(state => state.isOrgSwitching);
  const { refresh: refreshUserDetail } = useRefreshUserDetail();

  const [showObserverBanner, setShowObserverBanner] = useState(false);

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
  const activeRoleGrants = useMemo(() => getActiveRoleGrants(userdetail), [userdetail]);
  const targetProjectId = projectItem?.projectId;

  const isObserverForProject = useMemo(() => {
    // 1. If the user's active selected role is Observer, they are in Observer mode
    if (userdetail?.activeRoleName === ROLES.PROJECT_OBSERVER) {
      return true;
    }

    // 2. Org-level managers are never restricted to observer read-only
    const isOrgManager = activeGrants.some(
      g =>
        (g.projectId === null || g.projectId === undefined) && ORG_LEVEL_ROLES.includes(g.roleName)
    );
    if (isOrgManager) return false;

    // 3. If the user has an active editing role and holds a matching grant, they are not an observer
    const activeRole = userdetail?.activeRoleName;
    if (activeRole && activeRole !== ROLES.PROJECT_OBSERVER) {
      const hasActiveRoleGrant = activeGrants.some(
        g =>
          g.roleName === activeRole &&
          (g.projectId === null ||
            g.projectId === undefined ||
            g.projectId === targetProjectId ||
            g.projectId === Number(targetProjectId))
      );
      if (hasActiveRoleGrant) return false;
    }

    if (!targetProjectId) {
      return isObserver(activeRoleGrants);
    }

    // 4. Resolve grants specifically matching targetProjectId
    const projectGrants = activeGrants.filter(
      g => g.projectId === targetProjectId || g.projectId === Number(targetProjectId)
    );
    if (projectGrants.length > 0) {
      const hasEditingGrant = projectGrants.some(g => !isObserver([g]));
      return !hasEditingGrant;
    }

    return isObserver(activeRoleGrants);
  }, [activeGrants, activeRoleGrants, targetProjectId, userdetail?.activeRoleName]);

  const hasProjectGrant = useMemo(() => {
    if (!targetProjectId || !userdetail) return true;
    return hasGrantForProject(activeGrants, targetProjectId);
  }, [activeGrants, targetProjectId, userdetail]);

  const { workflowConfig } = useProjectWorkflow(targetProjectId ?? 0);

  const isPostPeer = useMemo(() => {
    if (!projectItem?.chapterStatus) return false;
    const statusStr = String(projectItem.chapterStatus);
    if (workflowConfig.length > 0) {
      const peerIdx = workflowConfig.findIndex(s => s.id === ChapterAssignmentStatus.PEER_CHECK);
      const completeIdx = workflowConfig.findIndex(s => s.id === ChapterAssignmentStatus.COMPLETE);
      const currentIdx = workflowConfig.findIndex(
        s => s.id === statusStr || s.stageId?.toString() === statusStr
      );
      if (peerIdx !== -1 && completeIdx !== -1 && currentIdx !== -1) {
        return currentIdx > peerIdx && currentIdx < completeIdx;
      }
    }
    // Unresolved numeric stage IDs must not count as post-peer until workflowConfig resolves them.
    if (/^\d+$/.test(statusStr)) {
      return false;
    }
    return (
      statusStr !== ChapterAssignmentStatus.NOT_STARTED &&
      statusStr !== ChapterAssignmentStatus.DRAFT &&
      statusStr !== ChapterAssignmentStatus.PEER_CHECK &&
      statusStr !== ChapterAssignmentStatus.COMPLETE
    );
  }, [workflowConfig, projectItem?.chapterStatus]);

  const editingRole = useMemo(() => {
    if (!targetProjectId) return undefined;
    const projectGrants = activeGrants.filter(
      g =>
        g.projectId === null ||
        g.projectId === undefined ||
        g.projectId === targetProjectId ||
        g.projectId === Number(targetProjectId)
    );
    if (projectGrants.some(g => g.roleName === ROLES.PROJECT_TRANSLATOR)) {
      return ROLES.PROJECT_TRANSLATOR;
    }
    // Project Managers can only edit chapters in post-peer review stages (> PEER_CHECK)
    if (
      isPostPeer &&
      projectGrants.some(g => g.roleName === ROLES.PROJECT_MANAGER || isManager([g]))
    ) {
      const pmGrant = projectGrants.find(g => g.roleName === ROLES.PROJECT_MANAGER);
      return pmGrant?.roleName ?? projectGrants.find(g => isManager([g]))?.roleName;
    }
    return undefined;
  }, [activeGrants, targetProjectId, isPostPeer]);

  const isAuthorizedActiveEditor = useMemo(() => {
    if (isObserverForProject) return false;
    return (
      userdetail?.activeRoleName === ROLES.PROJECT_TRANSLATOR ||
      activeRoleGrants.some(g => g.roleName === ROLES.PROJECT_TRANSLATOR) ||
      (isPostPeer && isManager(activeRoleGrants))
    );
  }, [userdetail?.activeRoleName, activeRoleGrants, isObserverForProject, isPostPeer]);

  // Observer view, explicit /view route, or non-editing role on /translation is read-only
  const isReadOnly = !!viewMatch || isObserverForProject || !isAuthorizedActiveEditor;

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

  const handleSwitchToEditor = useCallback(() => {
    if (editingRole && userdetail) {
      setUserDetail({
        ...userdetail,
        activeRoleName: editingRole,
      });
    }
    setShowObserverBanner(false);
    const bookId = viewParams?.bookId ?? translationParams?.bookId ?? projectItem?.bookCode ?? '';
    const chapterNumber =
      viewParams?.chapterNumber ??
      translationParams?.chapterNumber ??
      String(projectItem?.chapterNumber ?? '');

    if (bookId && chapterNumber) {
      const targetPath = `/translation/${bookId}/${chapterNumber}`;
      if (projectItem?.chapterAssignmentId != null) {
        lastHandledPathRef.current = `${targetPath}:${projectItem.chapterAssignmentId}`;
      }
      void navigate({
        to: '/translation/$bookId/$chapterNumber',
        params: { bookId, chapterNumber },
        search: prev => prev,
        replace: true,
      });
    }
  }, [
    editingRole,
    userdetail,
    setUserDetail,
    viewParams,
    translationParams,
    projectItem,
    navigate,
  ]);

  const handleDismissBanner = useCallback(() => {
    setShowObserverBanner(false);
  }, []);

  useEffect(() => {
    if (isOrgSwitching) return;

    if (targetProjectId && !hasProjectGrant) {
      const stillHasGrantInAnyOrg = hasGrantForProject(userdetail?.grants ?? [], targetProjectId);
      if (!stillHasGrantInAnyOrg) {
        toast.error('You have been removed from this project.');
      }
      setRoleChangeWarning(false);
      void navigate({ to: '/', replace: true });
      return;
    }

    const isNewRouteArrival =
      currentArrivalKey !== null && lastHandledPathRef.current !== currentArrivalKey;

    // 1. Non-editing user (Observer, or Manager on draft/peer-check stage) arrives on /translation/...:
    // Reconcile to /view/... cleanly without leaving broken history or showing unwanted popups.
    if (
      isNewRouteArrival &&
      translationMatch &&
      (!isAuthorizedActiveEditor || isObserverForProject)
    ) {
      const bookId = translationParams?.bookId ?? '';
      const chapterNumber = translationParams?.chapterNumber ?? '';
      const targetPath = `/view/${bookId}/${chapterNumber}`;
      lastHandledPathRef.current = `${targetPath}:${projectItem?.chapterAssignmentId ?? ''}`;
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

    // 2. Observer or Manager (on draft/peer-check) on /view/... who also holds an editing grant:
    // Show non-intrusive banner allowing one-click switch to editing.
    const isReadOnlyRoleOnView =
      isObserverForProject || (!isPostPeer && isManager(activeRoleGrants));
    if (viewMatch && isReadOnlyRoleOnView && editingRole) {
      setShowObserverBanner(true);
      setRoleChangeWarning(false);
    } else {
      setShowObserverBanner(false);
    }
  }, [
    currentArrivalKey,
    translationMatch,
    viewMatch,
    isObserverForProject,
    isAuthorizedActiveEditor,
    activeRoleGrants,
    isPostPeer,
    editingRole,
    hasProjectGrant,
    targetProjectId,
    projectItem?.chapterAssignmentId,
    navigate,
    setRoleChangeWarning,
    isOrgSwitching,
    userdetail?.grants,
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
        <div className='flex h-full flex-col overflow-hidden'>
          {showObserverBanner && (
            <RoleMismatchBanner
              activeRoleName={userdetail.activeRoleName}
              editingRole={editingRole}
              onDismiss={handleDismissBanner}
              onSwitchToEditor={handleSwitchToEditor}
            />
          )}
          <div className='min-h-0 flex-1 overflow-hidden'>
            <DraftingUI
              key={projectItem.chapterAssignmentId}
              projectItem={projectItem}
              readOnly={isReadOnly}
              sourceVerses={loaderData.sourceVerses}
              targetVerses={loaderData.targetVerses}
              userdetail={userdetail}
            />
          </div>
        </div>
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
