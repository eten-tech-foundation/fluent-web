import { Navigate } from '@tanstack/react-router';

import { NoAssignmentsPage } from '@/components/NoAssignmentsPage';
import { ObserverDashboard } from '@/features/dashboard/observer';
import { UserDashboard } from '@/features/dashboard/user';
import {
  getActiveGrants,
  getActiveRoleGrants,
  isManager,
  isObserver,
  isOrgMemberOnly,
  isSuperAdmin,
} from '@/lib/grant-utils';
import { ROLES } from '@/lib/types';
import { useAppStore } from '@/store/store';

export const RoleBasedHomePage = () => {
  const { userdetail } = useAppStore();

  if (!userdetail?.grants || userdetail.grants.length === 0) {
    return <UserDashboard />;
  }

  if (isSuperAdmin(userdetail.grants)) {
    return <Navigate replace to='/organizations' />;
  }

  const activeGrants = getActiveGrants(userdetail.grants, userdetail.lastActiveOrgId);

  const functionalGrant = activeGrants.find(g => g.roleName !== ROLES.ORG_MEMBER);
  const effectiveRole =
    userdetail.activeRoleName && userdetail.activeRoleName !== ROLES.ORG_MEMBER
      ? userdetail.activeRoleName
      : (functionalGrant?.roleName ?? ROLES.ORG_MEMBER);

  const activeRoleGrant = getActiveRoleGrants({ ...userdetail, activeRoleName: effectiveRole });

  const isManagerRole =
    effectiveRole === ROLES.PROJECT_MANAGER ||
    effectiveRole === ROLES.ORG_MANAGER ||
    effectiveRole === ROLES.ORG_OWNER ||
    effectiveRole === ROLES.SUPER_ADMIN ||
    isManager(activeRoleGrant);

  if (isManagerRole) {
    return <Navigate replace to='/projects' />;
  }
  if (effectiveRole === ROLES.PROJECT_OBSERVER || isObserver(activeRoleGrant)) {
    return <ObserverDashboard />;
  }
  if (isOrgMemberOnly(activeGrants)) {
    return <NoAssignmentsPage />;
  }

  return <UserDashboard />;
};
