import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { parseErrorMessage } from '@/lib/api-utils';
import { config } from '@/lib/config';
import type { ChapterAssignmentProgress } from '@/lib/types';
import { ChapterAssignmentStatus, ROLES } from '@/lib/types';

export interface ProjectUser {
  projectId: number;
  userId: number;
  displayName: string;
  /** A Project-Level User signs in with an Access Link instead of an email and a password. */
  kind?: 'standard' | 'project_level';
  /** `inactive` is a Project-Level User whose access was revoked. */
  status?: 'invited' | 'verified' | 'inactive';
  roleID: number;
  roleName: string;
  addedAt?: string | null;
}

export interface AssignmentUserRef {
  id: number;
  displayName?: string;
}

export interface RemovableAssignmentCheck {
  assignedUser?: AssignmentUserRef | null;
  peerChecker?: AssignmentUserRef | null;
  status: string;
}

export const isRemovableDrafterAssignment = (
  assignment: RemovableAssignmentCheck,
  userId: number
): boolean => {
  return (
    assignment.assignedUser?.id === userId &&
    (assignment.status === ChapterAssignmentStatus.NOT_STARTED ||
      assignment.status === ChapterAssignmentStatus.DRAFT)
  );
};

export const isRemovablePeerCheckerAssignment = (
  assignment: RemovableAssignmentCheck,
  userId: number
): boolean => {
  return (
    assignment.peerChecker?.id === userId &&
    (assignment.status === ChapterAssignmentStatus.NOT_STARTED ||
      assignment.status === ChapterAssignmentStatus.DRAFT ||
      assignment.status === ChapterAssignmentStatus.PEER_CHECK)
  );
};

export const isRemovableAssignmentForUser = (
  assignment: RemovableAssignmentCheck,
  userId: number
): { clearDrafter: boolean; clearChecker: boolean; isRemovable: boolean } => {
  const clearDrafter = isRemovableDrafterAssignment(assignment, userId);
  const clearChecker = isRemovablePeerCheckerAssignment(assignment, userId);
  return { clearDrafter, clearChecker, isRemovable: clearDrafter || clearChecker };
};

/**
 * By the name on the screen, with "Tablet 2" before "Tablet 10". The API goes by username, which
 * for a Project-Level User is a random code.
 */
export const byDisplayName = (a: ProjectUser, b: ProjectUser): number =>
  a.displayName.localeCompare(b.displayName, undefined, { numeric: true });

// -------------------------
// --- Fetch functions   ---
// -------------------------

const fetchProjectUsers = async (projectId: number): Promise<ProjectUser[]> => {
  const res = await fetch(`${config.api.url}/projects/${projectId}/users`, {
    method: 'GET',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) throw new Error('Failed to fetch project users');

  const users = (await res.json()) as ProjectUser[];
  return users.filter(u => u.roleName !== ROLES.ORG_MANAGER).sort(byDisplayName);
};

const addProjectUsers = async (
  projectId: number,
  userIds: number[],
  roleName: string
): Promise<ProjectUser[]> => {
  const res = await fetch(`${config.api.url}/projects/${projectId}/users/`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ userIds, roleName }),
  });

  if (!res.ok) await parseErrorMessage(res, 'Failed to add users to project');
  return (await res.json()) as ProjectUser[];
};

const removeProjectUser = async (projectId: number, userId: number): Promise<void> => {
  const res = await fetch(`${config.api.url}/projects/${projectId}/users/${userId}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) {
    await parseErrorMessage(res, 'Failed to remove user from project');
  }
};

// -------------------------
// --- Hooks             ---
// -------------------------

export const useProjectUsers = (projectId: number, options?: { enabled?: boolean }) => {
  return useQuery<ProjectUser[]>({
    queryKey: ['projectUsers', projectId],
    queryFn: () => fetchProjectUsers(projectId),
    enabled: (options?.enabled ?? true) && !!projectId,
  });
};

export const useAddProjectUsers = (projectId: number) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ userIds, roleName }: { userIds: number[]; roleName: string }) =>
      addProjectUsers(projectId, userIds, roleName),
    onSuccess: newUsers => {
      queryClient.setQueryData<ProjectUser[]>(['projectUsers', projectId], prev => {
        const existing = prev ?? [];
        return [...existing, ...newUsers].sort(byDisplayName);
      });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ['projectUsers', projectId] });
    },
  });
};

export const useRemoveProjectUser = (projectId: number) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ userId }: { userId: number }) => removeProjectUser(projectId, userId),
    onSuccess: (_data, { userId }) => {
      queryClient.setQueryData<ProjectUser[]>(['projectUsers', projectId], prev =>
        prev ? prev.filter(u => u.userId !== userId) : []
      );
      const updateAssignments = (old: ChapterAssignmentProgress[] | undefined) => {
        if (!old) return old;
        return old.map(assignment => {
          const { clearDrafter, clearChecker, isRemovable } = isRemovableAssignmentForUser(
            assignment,
            userId
          );

          if (!isRemovable) return assignment;

          let newStatus = assignment.status;
          if (clearDrafter) {
            const hasProgress = assignment.completedVerses > 0;
            newStatus = hasProgress ? assignment.status : ChapterAssignmentStatus.NOT_STARTED;
          }

          return {
            ...assignment,
            assignedUser: clearDrafter ? null : assignment.assignedUser,
            peerChecker: clearChecker ? null : assignment.peerChecker,
            status: newStatus,
          };
        });
      };

      queryClient.setQueryData(['chapterAssignments', projectId.toString()], updateAssignments);

      void queryClient.invalidateQueries({
        queryKey: ['chapterAssignments'],
        refetchType: 'none',
      });
      void queryClient.invalidateQueries({ queryKey: ['userChapterAssignments', userId] });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ['projectUsers', projectId] });
      void queryClient.invalidateQueries({
        queryKey: ['chapterAssignments', projectId.toString()],
      });
    },
  });
};

const updateProjectUserRole = async (
  projectId: number,
  userId: number,
  roleName: string
): Promise<ProjectUser> => {
  const res = await fetch(`${config.api.url}/projects/${projectId}/users/${userId}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ roleName }),
  });

  if (!res.ok) await parseErrorMessage(res, 'Failed to update user role');
  return (await res.json()) as ProjectUser;
};

export const useUpdateProjectUserRole = (projectId: number) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ userId, roleName }: { userId: number; roleName: string }) =>
      updateProjectUserRole(projectId, userId, roleName),
    onSuccess: (updatedUser, { userId, roleName }) => {
      queryClient.setQueryData<ProjectUser[]>(['projectUsers', projectId], prev =>
        prev ? prev.map(u => (u.userId === userId ? updatedUser : u)) : []
      );

      if (roleName === ROLES.PROJECT_OBSERVER) {
        const updateAssignments = (old: ChapterAssignmentProgress[] | undefined) => {
          if (!old) return old;
          return old.map(assignment => {
            const { clearDrafter, clearChecker, isRemovable } = isRemovableAssignmentForUser(
              assignment,
              userId
            );

            if (!isRemovable) return assignment;

            let newStatus = assignment.status;
            if (clearDrafter) {
              const hasProgress = assignment.completedVerses > 0;
              newStatus = hasProgress ? assignment.status : ChapterAssignmentStatus.NOT_STARTED;
            }

            return {
              ...assignment,
              assignedUser: clearDrafter ? null : assignment.assignedUser,
              peerChecker: clearChecker ? null : assignment.peerChecker,
              status: newStatus,
            };
          });
        };

        queryClient.setQueryData(['chapterAssignments', projectId.toString()], updateAssignments);

        void queryClient.invalidateQueries({
          queryKey: ['chapterAssignments'],
          refetchType: 'none',
        });
        void queryClient.invalidateQueries({ queryKey: ['userChapterAssignments', userId] });
      }
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ['projectUsers', projectId] });
      void queryClient.invalidateQueries({
        queryKey: ['chapterAssignments', projectId.toString()],
      });
    },
  });
};
