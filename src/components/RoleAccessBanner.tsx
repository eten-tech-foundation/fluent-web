import React, { useCallback } from 'react';

import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Info, X } from 'lucide-react';
import { toast } from 'sonner';

import { useRouteRoleMismatch } from '@/hooks/useRouteRoleMismatch';
import { useUpdateActiveOrg } from '@/hooks/useUsers';
import { useAppStore } from '@/store/store';

export const RoleAccessBanner: React.FC = () => {
  const { mismatch, dismiss } = useRouteRoleMismatch();
  const userdetail = useAppStore(state => state.userdetail);
  const setUserDetail = useAppStore(state => state.setUserDetail);
  const setIsOrgSwitching = useAppStore(state => state.setIsOrgSwitching);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const updateActiveOrg = useUpdateActiveOrg();

  const handleAction = useCallback(async () => {
    if (!mismatch) return;

    if (mismatch.actionRole) {
      const targetOrgId = mismatch.actionOrgId;
      const isOrgChange = targetOrgId != null && targetOrgId !== userdetail?.lastActiveOrgId;

      if (isOrgChange) {
        setIsOrgSwitching(true);
        try {
          await updateActiveOrg.mutateAsync({ orgId: targetOrgId });
        } catch {
          toast.error('Failed to switch organization. Please try again.');
          return;
        } finally {
          setIsOrgSwitching(false);
        }
      }

      if (userdetail) {
        setUserDetail({
          ...userdetail,
          ...(targetOrgId != null ? { lastActiveOrgId: targetOrgId } : {}),
          activeRoleName: mismatch.actionRole,
        });
      }

      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
        queryClient.invalidateQueries({ queryKey: ['user-projects'] }),
        queryClient.invalidateQueries({ queryKey: ['projectDetails'] }),
        queryClient.invalidateQueries({ queryKey: ['milestones'] }),
        queryClient.invalidateQueries({ queryKey: ['chapterAssignments'] }),
        queryClient.invalidateQueries({ queryKey: ['users'] }),
        queryClient.invalidateQueries({ queryKey: ['userChapterAssignments'] }),
      ]);
    } else {
      void navigate({ to: '/' });
    }
  }, [
    mismatch,
    userdetail,
    setUserDetail,
    setIsOrgSwitching,
    updateActiveOrg,
    queryClient,
    navigate,
  ]);

  if (!mismatch) return null;

  return (
    <div
      className='flex shrink-0 items-center justify-between border-b border-blue-200 bg-blue-50 px-6 py-2.5 text-sm text-blue-900 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200'
      role='alert'
    >
      <div className='flex min-w-0 items-center gap-2.5'>
        <Info className='h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400' />
        <span className='truncate'>{mismatch.message}</span>
      </div>
      <div className='ml-4 flex shrink-0 items-center gap-2.5'>
        <button
          className='cursor-pointer rounded-md bg-blue-600 px-3 py-1 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600'
          type='button'
          onClick={handleAction}
        >
          {mismatch.actionLabel}
        </button>
        <button
          aria-label='Dismiss notification'
          className='cursor-pointer rounded p-1 text-blue-700 transition-colors hover:bg-blue-200/50 dark:text-blue-300 dark:hover:bg-blue-900'
          type='button'
          onClick={dismiss}
        >
          <X className='h-4 w-4' />
        </button>
      </div>
    </div>
  );
};
