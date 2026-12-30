import { useCallback, useEffect, useMemo, useState } from 'react';

import { Check, ChevronDown, Loader2, Plus, Trash2, TriangleAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { UserMultiSelect } from '@/components/UserMultiSelect';
import {
  ACCESS_USER_ROLES,
  type CreatedAccessUser,
} from '@/features/projects/hooks/useAccessUsers';
import {
  isRemovableAssignmentForUser,
  useAddProjectUsers,
  useProjectUsers,
  useRemoveProjectUser,
  useUpdateProjectUserRole,
  type ProjectUser,
} from '@/features/projects/hooks/useProjectUsers';
import { useCreateUser } from '@/hooks/useUsers';
import {
  getDisplayRole,
  PROJECT_ROLE_OPTIONS,
  ROLES,
  type ChapterAssignmentProgress,
  type User,
} from '@/lib/types';
import { useAppStore } from '@/store/store';

import { AccessLinkBadge } from './AccessLinkBadge';
import { AccessLinkDialog } from './AccessLinkDialog';
import { AccessUserCreated } from './AccessUserCreated';
import { InviteByLinkForm } from './InviteByLinkForm';

const ACCESS_USER_ROLE_OPTIONS = PROJECT_ROLE_OPTIONS.filter(({ value }) =>
  (ACCESS_USER_ROLES as readonly string[]).includes(value)
);

interface AssignProjectUsersProps {
  projectId: number;
  /** The project's organization: only its users can join, and invitations go to it. */
  organizationId: number;
  /** Its name for the invitation email, when the user holds no grant in it (a Super Admin). */
  organizationName?: string;
  users: User[] | undefined;
  usersLoading: boolean;
  chapterAssignments: ChapterAssignmentProgress[] | undefined;
  isAddUserOpen?: boolean;
  onAddUser?: () => void;
  onCloseAddUser?: () => void;
  referenceHeight?: number;
}

const inviteEmailSchema = z.string().email();
const ALREADY_EXISTS_MESSAGE = 'A user with this email already exists.';

type AddUserTab = 'existing' | 'invite' | 'link';

export const AssignProjectUsers: React.FC<AssignProjectUsersProps> = ({
  projectId,
  organizationId,
  organizationName,
  users,
  usersLoading,
  chapterAssignments,
  isAddUserOpen = false,
  onAddUser,
  onCloseAddUser,
  referenceHeight,
}) => {
  const { t } = useTranslation();
  const { userdetail } = useAppStore();

  const [selectedUsersToAdd, setSelectedUsersToAdd] = useState<number[]>([]);
  const [selectedRole, setSelectedRole] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [activeRowUserId, setActiveRowUserId] = useState<number | null>(null);

  useEffect(() => {
    if (activeRowUserId === null) return;
    const handleOutsideClick = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('tr')) {
        setActiveRowUserId(null);
      }
    };
    document.addEventListener('pointerdown', handleOutsideClick);
    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick);
    };
  }, [activeRowUserId]);

  const [activeTab, setActiveTab] = useState<AddUserTab>('existing');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [inviteRole, setInviteRole] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  // Whoever was just invited by link. Their link takes the place of the tabs.
  const [createdUser, setCreatedUser] = useState<CreatedAccessUser | null>(null);
  const visibleTab = createdUser ? null : activeTab;

  const [removeTarget, setRemoveTarget] = useState<ProjectUser | null>(null);
  const [removeBlockedReason, setRemoveBlockedReason] = useState<string | null>(null);
  const [roleChangeTarget, setRoleChangeTarget] = useState<{
    userId: number;
    roleName: string;
    displayName: string;
  } | null>(null);
  const [updatingRoleUserIds, setUpdatingRoleUserIds] = useState<Set<number>>(new Set());
  // Whose Access Link window is open, and the badge that opened it. It stays here and not in the
  // row, because a team that does not load again takes the rows away.
  const [linkWindow, setLinkWindow] = useState<{
    person: ProjectUser;
    badge: HTMLButtonElement;
  } | null>(null);

  const {
    data: rawProjectUsers,
    isLoading: projectUsersLoading,
    isError: projectUsersError,
    refetch: refetchProjectUsers,
  } = useProjectUsers(projectId, {
    enabled: !!projectId,
  });

  const projectUsers = useMemo(
    () => rawProjectUsers?.filter(pu => pu.roleName !== ROLES.ORG_MANAGER),
    [rawProjectUsers]
  );

  const addProjectUsersMutation = useAddProjectUsers(projectId);
  const removeProjectUserMutation = useRemoveProjectUser(projectId);
  const updateRoleMutation = useUpdateProjectUserRole(projectId);
  const createUserMutation = useCreateUser();

  // --- Removal guardrails ---
  const projectManagerCount = useMemo(
    () => (projectUsers ?? []).filter(pu => pu.roleName === ROLES.PROJECT_MANAGER).length,
    [projectUsers]
  );

  const getActiveAssignmentCount = useCallback(
    (userId: number) => {
      if (!chapterAssignments) return 0;
      return chapterAssignments.filter(a => isRemovableAssignmentForUser(a, userId).isRemovable)
        .length;
    },
    [chapterAssignments]
  );

  const handleRoleChange = useCallback(
    async (userId: number, roleName: string) => {
      setEditingUserId(null);
      setError(null);
      const targetUser = projectUsers?.find(u => u.userId === userId);
      if (
        targetUser?.roleName === ROLES.PROJECT_MANAGER &&
        roleName !== ROLES.PROJECT_MANAGER &&
        projectManagerCount <= 1
      ) {
        setError(
          `${targetUser.displayName} is the only Project Manager on this project. Assign another Project Manager before changing their role.`
        );
        return;
      }

      if (
        roleName === ROLES.PROJECT_OBSERVER &&
        getActiveAssignmentCount(userId) > 0 &&
        targetUser
      ) {
        setRemoveTarget(null);
        setRemoveBlockedReason(null);
        setRoleChangeTarget({
          userId,
          roleName,
          displayName: targetUser.displayName,
        });
        return;
      }

      setUpdatingRoleUserIds(prev => new Set(prev).add(userId));
      try {
        await updateRoleMutation.mutateAsync({ userId, roleName });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to update user role';
        setError(message);
      } finally {
        setUpdatingRoleUserIds(prev => {
          const next = new Set(prev);
          next.delete(userId);
          return next;
        });
      }
    },
    [updateRoleMutation, projectUsers, projectManagerCount, getActiveAssignmentCount]
  );

  const handleConfirmRoleChange = useCallback(async () => {
    if (!roleChangeTarget) return;
    const target = roleChangeTarget;
    setUpdatingRoleUserIds(prev => new Set(prev).add(target.userId));
    try {
      await updateRoleMutation.mutateAsync({ userId: target.userId, roleName: target.roleName });
      setRoleChangeTarget(null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to update user role';
      setError(message);
    } finally {
      setUpdatingRoleUserIds(prev => {
        const next = new Set(prev);
        next.delete(target.userId);
        return next;
      });
    }
  }, [roleChangeTarget, updateRoleMutation]);

  // Only users with a grant in the project's organization can join the project (the API checks
  // the same), whichever organization is active. A Super Admin has none active (#566).
  const orgUsers = useMemo(() => {
    if (!users) return [];
    return users.filter((u: User) => {
      const grants = u.orgGrants ?? u.grants ?? [];
      return grants.some(g => g.orgId === organizationId);
    });
  }, [users, organizationId]);

  const availableUsersToAdd = useMemo(() => {
    if (!projectUsers) return orgUsers;
    const projectUserIds = new Set(projectUsers.map(pu => pu.userId));
    return orgUsers.filter((u: User) => !projectUserIds.has(u.id));
  }, [orgUsers, projectUsers]);

  // --- Invite by Email helpers ---
  const matchedExistingUser = useMemo(() => {
    const trimmed = inviteEmail.trim().toLowerCase();
    if (!trimmed) return null;
    return orgUsers.find(u => u.email.toLowerCase() === trimmed) ?? null;
  }, [inviteEmail, orgUsers]);

  const isInviteEmailValid = useCallback((email: string): boolean => {
    try {
      inviteEmailSchema.parse(email);
      return true;
    } catch {
      return false;
    }
  }, []);

  const isInviteFormValid = useMemo(() => {
    const trimmedEmail = inviteEmail.trim();
    return (
      Boolean(trimmedEmail) &&
      isInviteEmailValid(trimmedEmail) &&
      Boolean(inviteDisplayName.trim()) &&
      inviteRole !== null &&
      !matchedExistingUser
    );
  }, [inviteEmail, inviteDisplayName, inviteRole, matchedExistingUser, isInviteEmailValid]);

  const resetAddUserForm = useCallback(() => {
    setError(null);
    setSelectedUsersToAdd([]);
    setSelectedRole(null);
    setActiveTab('existing');
    setInviteEmail('');
    setInviteDisplayName('');
    setInviteRole(null);
    setInviteError(null);
  }, []);

  const handleOpenAddDialog = useCallback(() => {
    resetAddUserForm();
    onAddUser?.();
  }, [resetAddUserForm, onAddUser]);

  const handleCloseDialog = useCallback(() => {
    resetAddUserForm();
    onCloseAddUser?.();
  }, [resetAddUserForm, onCloseAddUser]);

  const handleAddProjectUser = useCallback(async () => {
    if (selectedUsersToAdd.length === 0 || selectedRole === null) return;
    setError(null);
    try {
      await addProjectUsersMutation.mutateAsync({
        userIds: selectedUsersToAdd,
        roleName: selectedRole,
      });
      handleCloseDialog();
    } catch (err: unknown) {
      const message =
        err instanceof TypeError && err.message === 'Failed to fetch'
          ? 'Error: Users not added.'
          : err instanceof Error
            ? err.message
            : 'Error: Users not added.';
      setError(message);
    }
  }, [selectedUsersToAdd, selectedRole, addProjectUsersMutation, handleCloseDialog]);

  const handleSendInvite = useCallback(async () => {
    if (!isInviteFormValid || inviteRole === null) return;
    setInviteError(null);

    const orgName =
      userdetail?.grants?.find(g => g.orgId === organizationId)?.orgName ?? organizationName;
    const invitePayload = {
      email: inviteEmail.trim().toLowerCase(),
      username: inviteDisplayName.trim(),
      orgId: organizationId,
      projectId,
      roleName: inviteRole,
      orgName,
      inviterName: userdetail?.displayName ?? userdetail?.username ?? undefined,
    };

    try {
      await createUserMutation.mutateAsync({ userData: invitePayload });
      handleCloseDialog();
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message === ALREADY_EXISTS_MESSAGE
          ? `${ALREADY_EXISTS_MESSAGE} Use the "Existing User" tab to add them instead.`
          : err instanceof Error
            ? err.message
            : 'Error: User was not invited.';
      setInviteError(message);
    }
  }, [
    isInviteFormValid,
    inviteRole,
    organizationId,
    organizationName,
    userdetail,
    inviteEmail,
    inviteDisplayName,
    projectId,
    createUserMutation,
    handleCloseDialog,
  ]);

  const [removingUserIds, setRemovingUserIds] = useState<Set<number>>(new Set());

  const handleRemoveProjectUser = useCallback(
    async (userId: number) => {
      setError(null);
      setRemovingUserIds(prev => new Set(prev).add(userId));
      try {
        await removeProjectUserMutation.mutateAsync({ userId });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Error: User not removed.';
        setError(message);
      } finally {
        setRemovingUserIds(prev => {
          const next = new Set(prev);
          next.delete(userId);
          return next;
        });
      }
    },
    [removeProjectUserMutation]
  );

  const handleRequestRemove = useCallback(
    (pu: ProjectUser) => {
      setError(null);

      if (pu.roleName === ROLES.PROJECT_MANAGER && projectManagerCount <= 1) {
        setRemoveTarget(null);
        setRoleChangeTarget(null);
        setRemoveBlockedReason(
          `${pu.displayName} is the only Project Manager on this project. Assign another Project Manager before removing them.`
        );
        return;
      }

      if (chapterAssignments === undefined) {
        setError('Assignment data is still loading. Please try again in a moment.');
        return;
      }

      // Only show the latest banner – clear role-change banner when opening remove banner
      setRoleChangeTarget(null);
      setRemoveBlockedReason(null);
      setRemoveTarget(pu);
    },
    [projectManagerCount, chapterAssignments]
  );

  const handleConfirmRemove = useCallback(async () => {
    if (!removeTarget) return;
    const target = removeTarget;
    setRemoveTarget(null);
    setActiveRowUserId(null);
    await handleRemoveProjectUser(target.userId);
  }, [removeTarget, handleRemoveProjectUser]);

  const renderTableBody = () => {
    if (projectUsersLoading) {
      return (
        <TableRow>
          <TableCell className='py-4 text-center' colSpan={3}>
            <Loader2 className='text-muted-foreground mx-auto h-4 w-4 animate-spin' />
          </TableCell>
        </TableRow>
      );
    }

    if (projectUsersError) {
      return (
        <TableRow>
          <TableCell className='py-4 text-center' colSpan={3}>
            <Button
              className='bg-primary text-white'
              size='sm'
              onClick={() => void refetchProjectUsers()}
            >
              Reload Users
            </Button>
          </TableCell>
        </TableRow>
      );
    }

    if (!projectUsers?.length) {
      return (
        <TableRow>
          <TableCell className='text-muted-foreground py-4 text-center text-sm' colSpan={3}>
            No users added yet
          </TableCell>
        </TableRow>
      );
    }

    return projectUsers.map(pu => {
      const isOwnRow = pu.userId === userdetail?.id;
      const isEditingThisRow = editingUserId === pu.userId;
      const isRowActive = activeRowUserId === pu.userId;
      const isBusy = updatingRoleUserIds.has(pu.userId) || removingUserIds.has(pu.userId);
      const hasAccessLink = pu.kind === 'project_level';
      const isRevoked = hasAccessLink && pu.status === 'inactive';
      const roleOptions = hasAccessLink ? ACCESS_USER_ROLE_OPTIONS : PROJECT_ROLE_OPTIONS;

      return (
        <TableRow
          key={pu.userId}
          className={`group hover:bg-muted/50 ${isBusy ? 'pointer-events-none opacity-70' : ''}`}
          onClick={() => {
            if (!isOwnRow) {
              setActiveRowUserId(pu.userId);
            }
          }}
        >
          <TableCell className='text-foreground py-2.5 pl-4 text-sm'>
            {/* The badge goes under a name that leaves it no room, so the row stays as wide. */}
            <div className='flex flex-wrap items-center gap-x-2 gap-y-1'>
              <span className={`min-w-0 truncate ${isRevoked ? 'text-muted-foreground' : ''}`}>
                {pu.displayName}
              </span>
              {hasAccessLink && (
                <AccessLinkBadge
                  isRevoked={isRevoked}
                  onClick={badge => setLinkWindow({ person: pu, badge })}
                />
              )}
            </div>
          </TableCell>
          <TableCell className='text-foreground py-2.5 pr-11 text-sm'>
            {isOwnRow || isRevoked ? (
              <span>{getDisplayRole(pu.roleName)}</span>
            ) : updatingRoleUserIds.has(pu.userId) ? (
              <div className='text-muted-foreground flex items-center gap-1.5 text-sm font-medium'>
                <Loader2 className='text-primary h-3.5 w-3.5 animate-spin' />
                <span>{getDisplayRole(pu.roleName)}</span>
              </div>
            ) : (
              <Popover
                open={isEditingThisRow}
                onOpenChange={open => setEditingUserId(open ? pu.userId : null)}
              >
                <PopoverTrigger asChild>
                  <button
                    className='flex items-center gap-1 rounded-sm text-left hover:opacity-80'
                    type='button'
                  >
                    {getDisplayRole(pu.roleName)}
                    <ChevronDown
                      className={`transition-transform ${isEditingThisRow ? 'rotate-180' : ''}`}
                      size={14}
                    />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align='start'
                  className='bg-popover w-44 border-0 p-1.5 shadow-lg'
                  side='bottom'
                  sideOffset={4}
                >
                  {roleOptions.map(role => {
                    const isSelected = role.value === pu.roleName;
                    return (
                      <button
                        key={role.value}
                        className={`hover:bg-popover-hover flex w-full items-center justify-between rounded-sm px-3 py-2 text-left text-sm transition-colors ${
                          isSelected ? 'font-medium' : ''
                        }`}
                        type='button'
                        onClick={() => handleRoleChange(pu.userId, role.value)}
                      >
                        <span>{role.label}</span>
                        {isSelected && <Check className='text-primary shrink-0' size={14} />}
                      </button>
                    );
                  })}
                </PopoverContent>
              </Popover>
            )}
          </TableCell>
          <TableCell className='relative w-0 overflow-visible p-0 text-right'>
            {!isOwnRow && !hasAccessLink && (
              <div className='absolute top-1/2 right-2.5 -translate-y-1/2'>
                <TooltipProvider delayDuration={300}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label='Remove user from project'
                        className={`h-7 w-7 p-0 opacity-0 transition-opacity group-hover:opacity-100 hover:text-red-500 focus-visible:opacity-100 ${
                          isRowActive || removingUserIds.has(pu.userId) ? '!opacity-100' : ''
                        }`}
                        disabled={isBusy}
                        size='sm'
                        variant='ghost'
                        onClick={e => {
                          e.stopPropagation();
                          handleRequestRemove(pu);
                        }}
                      >
                        {removingUserIds.has(pu.userId) ? (
                          <Loader2 className='h-4 w-4 animate-spin' />
                        ) : (
                          <Trash2 className='h-4 w-4' />
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent align='end' side='top'>
                      Remove user from project
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
            )}
          </TableCell>
        </TableRow>
      );
    });
  };

  return (
    <>
      <div
        className='bg-background text-foreground border-border flex flex-col overflow-hidden rounded-xl border shadow-sm'
        style={referenceHeight ? { height: referenceHeight } : undefined}
      >
        {/* Title row */}
        <div className='flex shrink-0 items-center justify-between p-3 pb-3'>
          <h3 className='text-lg font-bold'>Project Team</h3>
          <TooltipProvider delayDuration={300}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  className='bg-primary h-8 w-8 rounded-sm p-0 text-white'
                  size='sm'
                  onClick={handleOpenAddDialog}
                >
                  <Plus className='h-4 w-4' strokeWidth={2} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side='top'>Add user to project</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>

        {/* Error banner — fetch failure */}
        {projectUsersError && (
          <div className='mx-4 mb-3 flex shrink-0 items-center gap-1.5 text-sm text-red-500'>
            <TriangleAlert className='h-4 w-4 shrink-0' />
            <span>Error: Loading users failed.</span>
          </div>
        )}

        {/* Generic error banner */}
        {error && (
          <div className='mx-4 mb-3 flex shrink-0 items-center gap-1.5 text-sm text-red-500'>
            <TriangleAlert className='h-4 w-4 shrink-0' />
            <span>{error}</span>
          </div>
        )}

        {/* Remove-confirmation banner */}
        {removeTarget && (
          <div className='border-warning-border bg-warning-surface mx-4 mb-3 flex shrink-0 items-center justify-between gap-3 rounded-sm border px-3.5 py-2'>
            <div className='text-warning-surface-foreground flex flex-col text-[14px] leading-snug font-semibold'>
              {getActiveAssignmentCount(removeTarget.userId) > 0 ? (
                <>
                  <span>Remove {removeTarget.displayName} from this project?</span>
                  <span>Their chapter assignments will be removed.</span>
                </>
              ) : (
                <span>Remove {removeTarget.displayName} from this project?</span>
              )}
            </div>
            <div className='flex shrink-0 flex-col gap-1.5'>
              <Button
                className='bg-destructive text-destructive-foreground hover:bg-destructive/90 h-7 rounded-sm px-3 text-[13px] font-semibold'
                disabled={removingUserIds.has(removeTarget.userId)}
                size='sm'
                onClick={handleConfirmRemove}
              >
                {removingUserIds.has(removeTarget.userId) ? (
                  <Loader2 className='h-3.5 w-3.5 animate-spin' />
                ) : (
                  'Remove'
                )}
              </Button>
              <Button
                className='border-border bg-background text-foreground hover:bg-muted h-7 rounded-sm border px-3 text-[13px] font-semibold'
                size='sm'
                variant='outline'
                onClick={() => {
                  setRemoveTarget(null);
                  setActiveRowUserId(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {/* Role-change confirmation banner */}
        {roleChangeTarget && (
          <div className='border-warning-border bg-warning-surface mx-4 mb-3 flex shrink-0 items-center justify-between gap-3 rounded-sm border px-3.5 py-2'>
            <div className='text-warning-surface-foreground flex flex-col text-[14px] leading-snug font-semibold'>
              <span>Change {roleChangeTarget.displayName}'s role to Observer?</span>
              <span>Their chapter assignments will be removed.</span>
            </div>
            <div className='flex shrink-0 flex-col gap-1.5'>
              <Button
                className='bg-destructive text-destructive-foreground hover:bg-destructive/90 h-7 rounded-sm px-3 text-[13px] font-semibold'
                disabled={updatingRoleUserIds.has(roleChangeTarget.userId)}
                size='sm'
                onClick={handleConfirmRoleChange}
              >
                {updatingRoleUserIds.has(roleChangeTarget.userId) ? (
                  <Loader2 className='h-3.5 w-3.5 animate-spin' />
                ) : (
                  'Confirm'
                )}
              </Button>
              <Button
                className='border-border bg-background text-foreground hover:bg-muted h-7 rounded-sm border px-3 text-[13px] font-semibold'
                size='sm'
                variant='outline'
                onClick={() => setRoleChangeTarget(null)}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {/* Blocked-removal banner */}
        {removeBlockedReason && (
          <div className='mx-4 mb-3 flex shrink-0 items-start justify-between gap-2 rounded-md bg-amber-50 px-3 py-2 dark:bg-amber-950/30'>
            <div className='flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400'>
              <TriangleAlert className='mt-0.5 h-4 w-4 shrink-0' />
              <span>{removeBlockedReason}</span>
            </div>
            <button
              aria-label='Dismiss'
              className='shrink-0 text-amber-700 hover:opacity-70 dark:text-amber-400'
              type='button'
              onClick={() => setRemoveBlockedReason(null)}
            >
              <X className='h-3.5 w-3.5' />
            </button>
          </div>
        )}

        {/* Users table */}
        <div
          className={`flex min-h-0 flex-1 flex-col overflow-hidden border-t ${
            error || projectUsersError || removeTarget || removeBlockedReason
              ? 'max-h-[165px]'
              : 'max-h-[188px]'
          }`}
        >
          <div className='min-h-0 flex-1 overflow-y-auto'>
            <Table>
              <TableHeader className='sticky top-0 z-20'>
                <TableRow className='hover:bg-transparent'>
                  <TableHead className='bg-muted sticky top-0 z-20 py-2.5 pl-4 text-sm font-semibold'>
                    Name
                  </TableHead>
                  <TableHead className='bg-muted sticky top-0 z-20 py-2.5 pr-4 text-sm font-semibold'>
                    Role
                  </TableHead>
                  <TableHead className='bg-muted sticky top-0 z-20 w-0 p-0' />
                </TableRow>
              </TableHeader>
              <TableBody className='bg-background'>{renderTableBody()}</TableBody>
            </Table>
          </div>
        </div>
      </div>

      {/* Add Project User Dialog */}
      <Dialog
        open={isAddUserOpen}
        onOpenChange={open => {
          if (!open && isAddUserOpen) {
            handleCloseDialog();
          }
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          className='max-h-[90vh] w-[420px] max-w-[90vw] gap-0 overflow-y-auto p-0 [&>button]:hidden'
          // Runs however the dialog closes, by the browser's Back too, once it is off the screen.
          onCloseAutoFocus={() => setCreatedUser(null)}
          onInteractOutside={e => e.preventDefault()}
        >
          {/* Header */}
          <div className='flex items-center justify-between px-5 pt-5 pb-3'>
            <DialogTitle className='text-lg font-bold'>Add Project User</DialogTitle>
            <button
              aria-label='Close'
              className='text-muted-foreground hover:text-foreground'
              type='button'
              onClick={handleCloseDialog}
            >
              <X className='h-4 w-4' />
            </button>
          </div>

          {/* Tabs header */}
          <div className='border-border flex border-b px-5' hidden={createdUser !== null}>
            <button
              className={`-mb-px border-b-2 px-1 py-2.5 text-sm font-semibold transition-colors ${
                activeTab === 'existing'
                  ? 'border-primary text-primary'
                  : 'text-muted-foreground border-transparent'
              }`}
              type='button'
              onClick={() => setActiveTab('existing')}
            >
              Existing User
            </button>
            <button
              className={`-mb-px ml-6 border-b-2 px-1 py-2.5 text-sm font-semibold transition-colors ${
                activeTab === 'invite'
                  ? 'border-primary text-primary'
                  : 'text-muted-foreground border-transparent'
              }`}
              type='button'
              onClick={() => setActiveTab('invite')}
            >
              Invite by Email
            </button>
            <button
              className={`-mb-px ml-6 border-b-2 px-1 py-2.5 text-sm font-semibold transition-colors ${
                activeTab === 'link'
                  ? 'border-primary text-primary'
                  : 'text-muted-foreground border-transparent'
              }`}
              type='button'
              onClick={() => setActiveTab('link')}
            >
              {t('inviteByLink.tab', 'Invite by Link')}
            </button>
          </div>

          {/* --- Existing User tab --- */}
          {visibleTab === 'existing' && (
            <div className='flex flex-col gap-6 px-5 pt-5 pb-5'>
              <div className='flex flex-col gap-2'>
                <Label className='gap-1' htmlFor='user-select'>
                  Select User(s)
                </Label>
                <UserMultiSelect
                  isLoading={usersLoading}
                  users={availableUsersToAdd}
                  value={selectedUsersToAdd}
                  onChange={setSelectedUsersToAdd}
                />
              </div>
              <div className='flex flex-col gap-2'>
                <Label className='gap-1' htmlFor='role'>
                  Role
                </Label>
                <Select value={selectedRole ?? ''} onValueChange={value => setSelectedRole(value)}>
                  <SelectTrigger className='w-full'>
                    <SelectValue placeholder='Select a role' />
                  </SelectTrigger>
                  <SelectContent>
                    {PROJECT_ROLE_OPTIONS.map(role => (
                      <SelectItem key={role.value} value={String(role.value)}>
                        {role.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className='flex justify-end'>
                <Button
                  className='bg-primary text-white'
                  disabled={
                    selectedUsersToAdd.length === 0 ||
                    selectedRole === null ||
                    addProjectUsersMutation.isPending
                  }
                  onClick={handleAddProjectUser}
                >
                  {addProjectUsersMutation.isPending && (
                    <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                  )}
                  Save Users
                </Button>
              </div>
            </div>
          )}

          {/* --- Invite by Email tab --- */}
          {visibleTab === 'invite' && (
            <div className='flex flex-col gap-6 px-5 pt-5 pb-5'>
              <div className='flex flex-col gap-2'>
                <Label className='gap-1' htmlFor='invite-email'>
                  <span style={{ color: 'red' }}>*</span> Email Address
                </Label>
                <Input
                  id='invite-email'
                  placeholder='user@example.com'
                  type='email'
                  value={inviteEmail}
                  onChange={e => setInviteEmail(e.target.value.toLowerCase())}
                />
                {matchedExistingUser && (
                  <div className='flex items-start gap-1.5 text-sm text-amber-600'>
                    <TriangleAlert className='mt-0.5 h-4 w-4 shrink-0' />
                    <span>
                      This email belongs to an existing org user (
                      {matchedExistingUser.displayName ?? matchedExistingUser.username}). Use the
                      &ldquo;Existing User&rdquo; tab to add them instead.
                    </span>
                  </div>
                )}
              </div>

              <div className='flex flex-col gap-2'>
                <Label className='gap-1' htmlFor='invite-display-name'>
                  <span style={{ color: 'red' }}>*</span> Display Name
                </Label>
                <Input
                  id='invite-display-name'
                  placeholder='Display Name'
                  value={inviteDisplayName}
                  onChange={e => setInviteDisplayName(e.target.value)}
                />
              </div>

              <div className='flex flex-col gap-2'>
                <Label className='gap-1' htmlFor='invite-role'>
                  <span style={{ color: 'red' }}>*</span> Role
                </Label>
                <Select value={inviteRole ?? ''} onValueChange={value => setInviteRole(value)}>
                  <SelectTrigger className='w-full'>
                    <SelectValue placeholder='Select a role' />
                  </SelectTrigger>
                  <SelectContent>
                    {PROJECT_ROLE_OPTIONS.map(role => (
                      <SelectItem key={role.value} value={String(role.value)}>
                        {role.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {inviteError && (
                <div className='flex items-center gap-1.5 text-sm text-red-500'>
                  <TriangleAlert className='h-4 w-4 shrink-0' />
                  <span>{inviteError}</span>
                </div>
              )}

              <div className='flex justify-end'>
                <Button
                  className='bg-primary text-white'
                  disabled={!isInviteFormValid || createUserMutation.isPending}
                  onClick={handleSendInvite}
                >
                  {createUserMutation.isPending && (
                    <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                  )}
                  Invite User
                </Button>
              </div>
            </div>
          )}

          {/* --- Invite by Link tab: hidden, not removed, so an answer on its way still counts --- */}
          <div hidden={visibleTab !== 'link'}>
            <InviteByLinkForm projectId={projectId} onCreated={setCreatedUser} />
          </div>
          {createdUser && <AccessUserCreated user={createdUser} onDone={handleCloseDialog} />}
        </DialogContent>
      </Dialog>

      {linkWindow && (
        <AccessLinkDialog
          key={linkWindow.person.userId}
          person={
            projectUsers?.find(pu => pu.userId === linkWindow.person.userId) ?? linkWindow.person
          }
          projectId={projectId}
          onClosed={() => {
            setLinkWindow(null);
            linkWindow.badge.focus();
          }}
        />
      )}
    </>
  );
};
