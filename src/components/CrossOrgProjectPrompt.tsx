import React, { useCallback } from 'react';

import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Building2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { useUpdateActiveOrg } from '@/hooks/useUsers';
import { ROLES, type UserGrant } from '@/lib/types';
import { useAppStore } from '@/store/store';

interface CrossOrgProjectPromptProps {
  targetGrant: UserGrant;
}

export const CrossOrgProjectPrompt: React.FC<CrossOrgProjectPromptProps> = ({ targetGrant }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userdetail = useAppStore(state => state.userdetail);
  const setUserDetail = useAppStore(state => state.setUserDetail);
  const isOrgSwitching = useAppStore(state => state.isOrgSwitching);
  const setIsOrgSwitching = useAppStore(state => state.setIsOrgSwitching);
  const updateActiveOrg = useUpdateActiveOrg();

  const targetOrgId = targetGrant.orgId;
  const targetOrgName =
    targetGrant.orgName ??
    (targetOrgId != null ? `Organization ${targetOrgId}` : 'that organization');

  const currentOrgGrant = userdetail?.grants?.find(g => g.orgId === userdetail.lastActiveOrgId);
  const currentOrgName =
    currentOrgGrant?.orgName ??
    (userdetail?.lastActiveOrgId != null
      ? `Organization ${userdetail.lastActiveOrgId}`
      : 'another organization');

  const handleSwitchOrg = useCallback(async () => {
    if (!userdetail || targetOrgId == null || isOrgSwitching) return;

    setIsOrgSwitching(true);
    try {
      await updateActiveOrg.mutateAsync({ orgId: targetOrgId });

      const grantsInTargetOrg = (userdetail.grants ?? []).filter(g => g.orgId === targetOrgId);
      const currentRoleStillValid = grantsInTargetOrg.some(
        g =>
          g.roleName === userdetail.activeRoleName &&
          (targetGrant.projectId == null ||
            g.projectId == null ||
            Number(g.projectId) === Number(targetGrant.projectId))
      );

      const nextRoleName = currentRoleStillValid
        ? userdetail.activeRoleName
        : targetGrant.roleName || ROLES.ORG_MEMBER;

      setUserDetail({
        ...userdetail,
        lastActiveOrgId: targetOrgId,
        activeRoleName: nextRoleName,
      });

      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
        queryClient.invalidateQueries({ queryKey: ['user-projects'] }),
        queryClient.invalidateQueries({ queryKey: ['projectDetails'] }),
        queryClient.invalidateQueries({ queryKey: ['milestones'] }),
        queryClient.invalidateQueries({ queryKey: ['chapterAssignments'] }),
        queryClient.invalidateQueries({ queryKey: ['users'] }),
        queryClient.invalidateQueries({ queryKey: ['userChapterAssignments'] }),
      ]);
    } catch {
      toast.error('Failed to switch organization. Please try again.');
    } finally {
      setIsOrgSwitching(false);
    }
  }, [
    userdetail,
    targetOrgId,
    targetGrant.projectId,
    targetGrant.roleName,
    isOrgSwitching,
    setIsOrgSwitching,
    updateActiveOrg,
    setUserDetail,
    queryClient,
  ]);

  return (
    <div
      aria-label='Organization mismatch'
      className='flex h-full items-center justify-center p-6'
      role='region'
    >
      <div className='bg-card border-border w-full max-w-md rounded-xl border p-6 text-center shadow-sm'>
        <div className='bg-primary/10 text-primary mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full'>
          <Building2 className='h-6 w-6' />
        </div>
        <h2 className='text-foreground mb-2 text-lg font-semibold'>
          Switch organization to continue
        </h2>
        <p className='text-muted-foreground mb-6 text-sm'>
          This project belongs to{' '}
          <span className='text-foreground font-medium'>{targetOrgName}</span>, but you are
          currently in <span className='text-foreground font-medium'>{currentOrgName}</span>. Switch
          to {targetOrgName} to view it, or go back to your dashboard.
        </p>
        <div className='flex flex-col justify-center gap-2.5 sm:flex-row'>
          <Button disabled={isOrgSwitching} onClick={() => void handleSwitchOrg()}>
            {isOrgSwitching && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
            Switch to {targetOrgName}
          </Button>
          <Button
            disabled={isOrgSwitching}
            variant='outline'
            onClick={() => void navigate({ to: '/', replace: true })}
          >
            Go to Dashboard
          </Button>
        </div>
      </div>
    </div>
  );
};
