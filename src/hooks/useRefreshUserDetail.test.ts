import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRefreshUserDetail } from '@/hooks/useRefreshUserDetail';
import type { User, UserGrant } from '@/lib/types';
import { ROLES } from '@/lib/types';
import { useAppStore } from '@/store/store';

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { email: 'test@example.com' } }),
}));

vi.mock('@/hooks/useUsers', () => ({
  useGetUserDetailsMutation: () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
  }),
}));

describe('useRefreshUserDetail', () => {
  beforeEach(() => {
    useAppStore.setState({
      roleChangeWarning: true,
      userdetail: {
        id: 1,
        email: 'test@example.com',
        username: 'testuser',
        activeRoleName: ROLES.PROJECT_OBSERVER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_OBSERVER,
          } as UserGrant,
        ],
        firstName: 'Test',
        lastName: 'User',
        status: 'active',
      },
    });
  });

  it('promotes user role from Project Observer to Project Translator when fresh grants contain a functional editing role', () => {
    const { result } = renderHook(() => useRefreshUserDetail());

    const freshUser: User = {
      id: 1,
      email: 'test@example.com',
      username: 'testuser',
      lastActiveOrgId: 100,
      grants: [
        {
          orgId: 100,
          projectId: 1,
          roleName: ROLES.PROJECT_TRANSLATOR,
        } as UserGrant,
      ],
      firstName: 'Test',
      lastName: 'User',
      status: 'active',
    };

    result.current.applyUser(freshUser);

    const updatedUserdetail = useAppStore.getState().userdetail;
    expect(updatedUserdetail).not.toBeNull();
    expect(updatedUserdetail!.activeRoleName).toBe(ROLES.PROJECT_TRANSLATOR);
    expect(useAppStore.getState().roleChangeWarning).toBe(false);
  });

  it('sets activeRoleName to null when fresh user has no matching org grants', () => {
    const { result } = renderHook(() => useRefreshUserDetail());

    const freshUser: User = {
      id: 1,
      email: 'test@example.com',
      username: 'testuser',
      lastActiveOrgId: 100,
      grants: [],
      firstName: 'Test',
      lastName: 'User',
      status: 'active',
    };

    result.current.applyUser(freshUser);

    const updatedUserdetail = useAppStore.getState().userdetail;
    expect(updatedUserdetail).not.toBeNull();
    expect(updatedUserdetail!.activeRoleName).toBeNull();
  });

  it('preserves active Observer role when user holds both Observer and Translator roles', () => {
    useAppStore.setState({
      roleChangeWarning: false,
      userdetail: {
        id: 1,
        email: 'test@example.com',
        username: 'testuser',
        activeRoleName: ROLES.PROJECT_OBSERVER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_OBSERVER,
          } as UserGrant,
          {
            orgId: 100,
            projectId: 2,
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
        ],
        firstName: 'Test',
        lastName: 'User',
        status: 'active',
      },
    });

    const { result } = renderHook(() => useRefreshUserDetail());

    const freshUser: User = {
      id: 1,
      email: 'test@example.com',
      username: 'testuser',
      lastActiveOrgId: 100,
      grants: [
        {
          orgId: 100,
          projectId: 1,
          roleName: ROLES.PROJECT_OBSERVER,
        } as UserGrant,
        {
          orgId: 100,
          projectId: 2,
          roleName: ROLES.PROJECT_TRANSLATOR,
        } as UserGrant,
      ],
      firstName: 'Test',
      lastName: 'User',
      status: 'active',
    };

    result.current.applyUser(freshUser);

    const updatedUserdetail = useAppStore.getState().userdetail;
    expect(updatedUserdetail).not.toBeNull();
    expect(updatedUserdetail!.activeRoleName).toBe(ROLES.PROJECT_OBSERVER);
  });

  it('preserves active Observer role when user holds both Observer and Project Manager roles', () => {
    useAppStore.setState({
      roleChangeWarning: false,
      userdetail: {
        id: 1,
        email: 'test@example.com',
        username: 'testuser',
        activeRoleName: ROLES.PROJECT_OBSERVER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_OBSERVER,
          } as UserGrant,
          {
            orgId: 100,
            projectId: 2,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
        firstName: 'Test',
        lastName: 'User',
        status: 'active',
      },
    });

    const { result } = renderHook(() => useRefreshUserDetail());

    const freshUser: User = {
      id: 1,
      email: 'test@example.com',
      username: 'testuser',
      lastActiveOrgId: 100,
      grants: [
        {
          orgId: 100,
          projectId: 1,
          roleName: ROLES.PROJECT_OBSERVER,
        } as UserGrant,
        {
          orgId: 100,
          projectId: 2,
          roleName: ROLES.PROJECT_MANAGER,
        } as UserGrant,
      ],
      firstName: 'Test',
      lastName: 'User',
      status: 'active',
    };

    result.current.applyUser(freshUser);

    const updatedUserdetail = useAppStore.getState().userdetail;
    expect(updatedUserdetail).not.toBeNull();
    expect(updatedUserdetail!.activeRoleName).toBe(ROLES.PROJECT_OBSERVER);
  });
});
