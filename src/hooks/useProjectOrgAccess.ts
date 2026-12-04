import { useEffect, useMemo } from 'react';

import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';

import { findCrossOrgProjectGrant, getActiveGrants, hasGrantForProject } from '@/lib/grant-utils';
import type { UserGrant } from '@/lib/types';
import { useAppStore } from '@/store/store';

export function useProjectOrgAccess(projectId: number | string | null | undefined): {
  hasProjectGrant: boolean;
  crossOrgGrant: UserGrant | null;
} {
  const navigate = useNavigate();
  const userdetail = useAppStore(state => state.userdetail);
  const setRoleChangeWarning = useAppStore(state => state.setRoleChangeWarning);
  const isOrgSwitching = useAppStore(state => state.isOrgSwitching);

  const targetProjectId = projectId ? Number(projectId) : 0;

  const activeGrants = useMemo(
    () => getActiveGrants(userdetail?.grants, userdetail?.lastActiveOrgId),
    [userdetail?.grants, userdetail?.lastActiveOrgId]
  );

  const hasProjectGrant = useMemo(() => {
    if (!targetProjectId || !userdetail) return true;
    return hasGrantForProject(activeGrants, targetProjectId);
  }, [activeGrants, targetProjectId, userdetail]);

  const crossOrgGrant = useMemo(() => {
    if (!targetProjectId || !userdetail || hasProjectGrant) return null;
    return findCrossOrgProjectGrant(userdetail.grants, userdetail.lastActiveOrgId, targetProjectId);
  }, [targetProjectId, userdetail, hasProjectGrant]);

  useEffect(() => {
    if (isOrgSwitching) return;

    if (targetProjectId && !hasProjectGrant && !crossOrgGrant) {
      toast.error('You have been removed from this project.');
      setRoleChangeWarning(false);
      void navigate({ to: '/', replace: true });
    }
  }, [
    hasProjectGrant,
    crossOrgGrant,
    targetProjectId,
    navigate,
    setRoleChangeWarning,
    isOrgSwitching,
  ]);

  return { hasProjectGrant, crossOrgGrant };
}
