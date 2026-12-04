import { useCallback, useMemo, useState } from 'react';

import { useLocation } from '@tanstack/react-router';

import {
  canViewUsers,
  getActiveGrants,
  getActiveRoleGrants,
  hasGrantForProject,
  isManager,
  isObserver,
  isProjectManager,
  isSuperAdmin,
  ORG_LEVEL_ROLES,
} from '@/lib/grant-utils';
import { getDisplayRole, ROLES } from '@/lib/types';
import { useAppStore } from '@/store/store';

export interface RouteRoleMismatch {
  currentRoleLabel: string;
  suggestedRole: string;
  suggestedRoleLabel: string;
  message: string;
  actionLabel: string;
  actionRole: string | null;
  actionOrgId?: number | null;
}

export function useRouteRoleMismatch(): {
  mismatch: RouteRoleMismatch | null;
  dismiss: () => void;
} {
  const location = useLocation();
  const userdetail = useAppStore(state => state.userdetail);
  const isOrgSwitching = useAppStore(state => state.isOrgSwitching);

  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const pathname = location.pathname;
  const currentKey = `${pathname}:${userdetail?.activeRoleName ?? ''}`;

  const dismiss = useCallback(() => {
    setDismissedKey(currentKey);
  }, [currentKey]);

  const mismatch = useMemo<RouteRoleMismatch | null>(() => {
    if (!userdetail || isOrgSwitching) return null;
    if (dismissedKey === currentKey) return null;

    // Chapter drafting and viewing pages manage their own fine-grained stage and drafter/peer mismatch.
    if (pathname.startsWith('/translation') || pathname.startsWith('/view')) {
      return null;
    }

    const activeRole = userdetail.activeRoleName;
    const currentRoleLabel = activeRole ? getDisplayRole(activeRole) : 'current';

    // Resolve active org and grants safely, never dropping grants due to undefined lastActiveOrgId
    const activeOrgId =
      userdetail.lastActiveOrgId ??
      userdetail.organization ??
      userdetail.grants?.find(g => g.orgId != null)?.orgId ??
      null;

    const filteredGrants = getActiveGrants(userdetail.grants, activeOrgId);
    const activeGrants = filteredGrants.length > 0 ? filteredGrants : (userdetail.grants ?? []);

    const activeRoleGrants = getActiveRoleGrants({
      ...userdetail,
      lastActiveOrgId: activeOrgId,
      grants: activeGrants,
    });

    // 1. Projects Section: covers /projects and any sub-route under /projects/*
    if (pathname.startsWith('/projects')) {
      const projectIdMatch = pathname.match(/^\/projects\/(\d+)(?:\/|$)/);
      const projectId = projectIdMatch ? Number(projectIdMatch[1]) : null;

      // Cross-org project routes are gated by CrossOrgProjectPrompt; avoid showing a duplicate banner.
      if (projectId && !hasGrantForProject(activeGrants, projectId)) {
        return null;
      }

      const isAuthorized = projectId
        ? isProjectManager(activeRoleGrants, projectId)
        : isManager(activeRoleGrants);

      if (!isAuthorized) {
        const allGrants = userdetail.grants ?? [];

        let pmGrant: (typeof allGrants)[number] | undefined;

        if (projectId) {
          // If viewing a specific project, user MUST have manager grant for THIS project in active org
          // (or a project-specific manager grant for this projectId across all grants).
          pmGrant =
            activeGrants.find(
              g =>
                (Number(g.projectId) === Number(projectId) || g.projectId == null) &&
                (g.roleName === ROLES.PROJECT_MANAGER || isManager([g]))
            ) ??
            allGrants.find(
              g =>
                g.projectId != null &&
                Number(g.projectId) === Number(projectId) &&
                (g.roleName === ROLES.PROJECT_MANAGER || isManager([g]))
            );
        } else {
          // If on /projects list, user can have manager grant in active org or across all grants
          pmGrant =
            activeGrants.find(g => g.roleName === ROLES.PROJECT_MANAGER || isManager([g])) ??
            allGrants.find(g => g.roleName === ROLES.PROJECT_MANAGER || isManager([g]));
        }

        if (pmGrant) {
          const suggestedRole = pmGrant.roleName || ROLES.PROJECT_MANAGER;
          const suggestedRoleLabel = getDisplayRole(suggestedRole);

          let pageContext = 'the Projects workspace';
          let actionContext = 'to manage or create projects';

          if (pathname.includes('/milestones')) {
            pageContext = 'this milestone';
            actionContext = 'to assign chapters and manage milestone settings';
          } else if (projectId) {
            pageContext = 'this project';
            actionContext = 'to access project management controls';
          }

          return {
            currentRoleLabel,
            suggestedRole,
            suggestedRoleLabel,
            message: `You are viewing ${pageContext} in ${currentRoleLabel} mode. ${actionContext.charAt(0).toUpperCase() + actionContext.slice(1)}, switch your active role to ${suggestedRoleLabel}.`,
            actionLabel: `Switch to ${suggestedRoleLabel}`,
            actionRole: suggestedRole,
            actionOrgId: pmGrant.orgId ?? activeOrgId,
          };
        } else {
          // Observers legitimately view project & milestone detail pages from ObserverDashboard.
          if (
            projectId &&
            (activeRole === ROLES.PROJECT_OBSERVER || isObserver(activeRoleGrants))
          ) {
            return null;
          }

          let pageContext = 'the Projects workspace';
          if (pathname.includes('/milestones')) {
            pageContext = 'this milestone';
          } else if (projectId) {
            pageContext = 'this project';
          }

          return {
            currentRoleLabel,
            suggestedRole: '',
            suggestedRoleLabel: '',
            message: `You are viewing ${pageContext} in ${currentRoleLabel} mode. This workspace is intended for Project Managers.`,
            actionLabel: 'Go to Dashboard',
            actionRole: null,
            actionOrgId: null,
          };
        }
      }
      return null;
    }

    // 4. Users Page: /users
    if (pathname.startsWith('/users')) {
      const isAuthorized = canViewUsers(activeRoleGrants);
      if (!isAuthorized) {
        const canManageUsers = canViewUsers(activeGrants);
        if (canManageUsers) {
          const pmGrant = activeGrants.find(g => ORG_LEVEL_ROLES.includes(g.roleName));
          const suggestedRole = pmGrant?.roleName ?? ROLES.ORG_MANAGER;
          const suggestedRoleLabel = getDisplayRole(suggestedRole);

          return {
            currentRoleLabel,
            suggestedRole,
            suggestedRoleLabel,
            message: `Managing organization users requires ${suggestedRoleLabel} privileges. Your current active role is ${currentRoleLabel}.`,
            actionLabel: `Switch to ${suggestedRoleLabel}`,
            actionRole: suggestedRole,
            actionOrgId: pmGrant?.orgId ?? activeOrgId,
          };
        }
      }
      return null;
    }

    // 5. Organizations Page: /organizations
    if (pathname.startsWith('/organizations')) {
      const isAuthorized =
        isSuperAdmin(activeRoleGrants) ||
        activeRoleGrants.some(g => g.roleName === ROLES.ORG_OWNER);
      if (!isAuthorized) {
        const canManageOrgs =
          isSuperAdmin(userdetail.grants) || activeGrants.some(g => g.roleName === ROLES.ORG_OWNER);
        if (canManageOrgs) {
          const pmGrant = isSuperAdmin(userdetail.grants)
            ? userdetail.grants?.find(g => g.roleName === ROLES.SUPER_ADMIN)
            : activeGrants.find(g => g.roleName === ROLES.ORG_OWNER);
          const suggestedRole = isSuperAdmin(userdetail.grants)
            ? ROLES.SUPER_ADMIN
            : ROLES.ORG_OWNER;
          const suggestedRoleLabel = getDisplayRole(suggestedRole);

          return {
            currentRoleLabel,
            suggestedRole,
            suggestedRoleLabel,
            message: `Viewing organization settings requires ${suggestedRoleLabel} privileges. Your current active role is ${currentRoleLabel}.`,
            actionLabel: `Switch to ${suggestedRoleLabel}`,
            actionRole: suggestedRole,
            actionOrgId: pmGrant?.orgId ?? activeOrgId,
          };
        }
      }
      return null;
    }

    return null;
  }, [userdetail, isOrgSwitching, dismissedKey, currentKey, pathname]);

  return { mismatch, dismiss };
}
