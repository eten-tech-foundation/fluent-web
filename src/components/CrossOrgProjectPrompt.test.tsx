import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CrossOrgProjectPrompt } from '@/components/CrossOrgProjectPrompt';
import { ROLES, type UserDetail, type UserGrant } from '@/lib/types';
import { useAppStore } from '@/store/store';

const mockNavigate = vi.fn();
const mockMutateAsync = vi.fn().mockResolvedValue({});

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock('@/hooks/useUsers', () => ({
  useUpdateActiveOrg: () => ({
    mutateAsync: mockMutateAsync,
  }),
}));

describe('CrossOrgProjectPrompt', () => {
  let queryClient: QueryClient;

  const targetGrant = {
    orgId: 100,
    orgName: 'Alpha Org',
    projectId: 1,
    roleName: ROLES.PROJECT_TRANSLATOR,
  } as UserGrant;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    useAppStore.setState({
      isOrgSwitching: false,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 200,
        grants: [
          targetGrant,
          {
            orgId: 200,
            orgName: 'Beta Org',
            projectId: 2,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });
  });

  const renderPrompt = (grant: UserGrant = targetGrant) =>
    render(
      <QueryClientProvider client={queryClient}>
        <CrossOrgProjectPrompt targetGrant={grant} />
      </QueryClientProvider>
    );

  it('renders the switch-organization prompt with current and target organization names', () => {
    renderPrompt();

    expect(screen.getByRole('region', { name: 'Organization mismatch' })).toBeInTheDocument();
    expect(screen.getByText(/Switch organization to continue/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Alpha Org/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Beta Org/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Alpha Org' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Dashboard' })).toBeInTheDocument();
  });

  it('switches organization and updates active role when clicking Switch to org button', async () => {
    renderPrompt();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to Alpha Org' }));

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({ orgId: 100 });
      expect(useAppStore.getState().userdetail?.lastActiveOrgId).toBe(100);
      expect(useAppStore.getState().userdetail?.activeRoleName).toBe(ROLES.PROJECT_TRANSLATOR);
    });
    expect(useAppStore.getState().isOrgSwitching).toBe(false);
  });

  it('navigates to dashboard when clicking Go to Dashboard', () => {
    renderPrompt();

    fireEvent.click(screen.getByRole('button', { name: 'Go to Dashboard' }));

    expect(mockNavigate).toHaveBeenCalledWith({ to: '/', replace: true });
  });
});
