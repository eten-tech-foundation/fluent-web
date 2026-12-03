import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RoleAccessBanner } from '@/components/RoleAccessBanner';
import { ROLES, type UserDetail, type UserGrant } from '@/lib/types';
import { useAppStore } from '@/store/store';

const mockMutateAsync = vi.fn().mockResolvedValue({});
vi.mock('@/hooks/useUsers', () => ({
  useUpdateActiveOrg: () => ({
    mutateAsync: mockMutateAsync,
  }),
}));

let mockPathname = '/projects/1/milestones/10';
const mockNavigate = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: mockPathname }),
  useNavigate: () => mockNavigate,
}));

describe('RoleAccessBanner', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mockPathname = '/projects/1/milestones/10';
    useAppStore.setState({
      isOrgSwitching: false,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_TRANSLATOR,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });
  });

  const renderBanner = () => {
    return render(
      <QueryClientProvider client={queryClient}>
        <RoleAccessBanner />
      </QueryClientProvider>
    );
  };

  it('renders mismatch banner when user is on milestone page in Translator mode but has PM grant', () => {
    renderBanner();

    const alert = screen.getByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent(/You are viewing this milestone in Translator mode/i);
    expect(alert).toHaveTextContent(/switch your active role to Project Manager/i);

    const switchBtn = screen.getByRole('button', { name: 'Switch to Project Manager' });
    expect(switchBtn).toBeInTheDocument();
  });

  it('switches role to Project Manager when clicking switch button', () => {
    renderBanner();

    const switchBtn = screen.getByRole('button', { name: 'Switch to Project Manager' });
    fireEvent.click(switchBtn);

    expect(useAppStore.getState().userdetail?.activeRoleName).toBe(ROLES.PROJECT_MANAGER);
  });

  it('dismisses the banner when clicking the X button', () => {
    renderBanner();

    const dismissBtn = screen.getByRole('button', { name: /Dismiss notification/i });
    fireEvent.click(dismissBtn);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does NOT render banner when active role is already Project Manager', () => {
    useAppStore.setState({
      userdetail: {
        ...useAppStore.getState().userdetail!,
        activeRoleName: ROLES.PROJECT_MANAGER,
      },
    });

    renderBanner();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders "Go to Dashboard" banner when user has no manager grant for that project', () => {
    useAppStore.setState({
      userdetail: {
        ...useAppStore.getState().userdetail!,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
        ],
      },
    });

    renderBanner();
    const alert = screen.getByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent(/This workspace is intended for Project Managers/i);
    expect(screen.getByRole('button', { name: 'Go to Dashboard' })).toBeInTheDocument();
  });

  it('renders banner on /projects list when user is in Observer mode but has PM grant', () => {
    mockPathname = '/projects';
    useAppStore.setState({
      userdetail: {
        id: 1,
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
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    renderBanner();
    const alert = screen.getByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent(/You are viewing the Projects workspace in Observer mode/i);
    expect(screen.getByRole('button', { name: 'Switch to Project Manager' })).toBeInTheDocument();
  });

  it('renders banner on any sub-route under /projects/* when role does not match', () => {
    mockPathname = '/projects/1/custom-subpage';
    renderBanner();
    const alert = screen.getByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent(/You are viewing this project in Translator mode/i);
    expect(screen.getByRole('button', { name: 'Switch to Project Manager' })).toBeInTheDocument();
  });

  it('does not render banner on chapter drafting routes /translation/...', () => {
    mockPathname = '/translation/GEN/1';
    renderBanner();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('switches organization along with the role when manager grant belongs to another organization', async () => {
    mockPathname = '/projects';
    useAppStore.setState({
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_TRANSLATOR,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
          {
            orgId: 200,
            projectId: 2,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    renderBanner();

    const switchBtn = screen.getByRole('button', { name: 'Switch to Project Manager' });
    fireEvent.click(switchBtn);

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({ orgId: 200 });
      expect(useAppStore.getState().userdetail?.activeRoleName).toBe(ROLES.PROJECT_MANAGER);
      expect(useAppStore.getState().userdetail?.lastActiveOrgId).toBe(200);
    });
  });

  it('renders "Go to Dashboard" on a specific project when user PM grant is for a different project', () => {
    mockPathname = '/projects/1/milestones/10';
    useAppStore.setState({
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_TRANSLATOR,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
          {
            orgId: 200,
            projectId: 2,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    renderBanner();
    const alert = screen.getByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent(/This workspace is intended for Project Managers/i);
    expect(screen.getByRole('button', { name: 'Go to Dashboard' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Switch to Project Manager' })
    ).not.toBeInTheDocument();
  });

  it('does NOT render banner on a project route when active org does not own that project', () => {
    mockPathname = '/projects/1/milestones/10';
    useAppStore.setState({
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_TRANSLATOR,
        lastActiveOrgId: 200,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
          {
            orgId: 200,
            projectId: 2,
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    renderBanner();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does NOT render banner on milestone page when user is in Observer mode for that project with no PM grant', () => {
    mockPathname = '/projects/2/milestones/20';
    useAppStore.setState({
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_OBSERVER,
        lastActiveOrgId: 200,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
          {
            orgId: 200,
            projectId: 2,
            roleName: ROLES.PROJECT_OBSERVER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    renderBanner();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does NOT render banner on milestone page in Observer mode even when user is Org Manager in another org', () => {
    mockPathname = '/projects/2/milestones/20';
    useAppStore.setState({
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_OBSERVER,
        lastActiveOrgId: 200,
        grants: [
          {
            orgId: 100,
            projectId: null,
            roleName: ROLES.ORG_MANAGER,
          } as UserGrant,
          {
            orgId: 200,
            projectId: 2,
            roleName: ROLES.PROJECT_OBSERVER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    renderBanner();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
