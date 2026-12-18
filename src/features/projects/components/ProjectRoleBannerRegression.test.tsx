import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ROLES, type UserDetail, type UserGrant } from '@/lib/types';
import { useAppStore } from '@/store/store';
import { renderWithProviders, screen } from '@/test/render';

import { MilestoneDetailWrapper } from './MilestoneDetailWrapper';
import { ProjectDetailWrapper } from './ProjectDetailWrapper';

import { ProjectsWrapper } from './index';

const { project } = vi.hoisted(() => ({
  project: {
    id: 5,
    name: 'Kukna NT',
    organization: 3,
    isActive: true,
    createdBy: 1,
    createdAt: null,
    updatedAt: null,
    metadata: {},
    sourceLanguageName: 'Gujarati',
    targetLanguageName: 'Kukna',
    sourceName: 'IRV Gujarati',
    chapterStatusCounts: {},
    workflowConfig: [],
    lastActivityAt: null,
    lastChapterActivity: null,
    sourceBibleId: 1,
  },
}));

vi.mock('@tanstack/react-router', () => ({
  Navigate: () => null,
  getRouteApi: () => ({
    useParams: () => ({ projectId: '5', milestoneId: '10' }),
    useSearch: () => ({}),
  }),
  useLocation: () => ({ pathname: '/projects/5', state: undefined }),
  useNavigate: () => vi.fn(),
}));

vi.mock('@/features/projects/hooks/useProjects', () => ({
  useProjectsByRole: () => ({ data: [project], isLoading: false }),
  useCreateProject: () => ({ mutateAsync: vi.fn(), isPending: false, error: null }),
}));

vi.mock('@/features/projects/hooks/useProjectDetails', () => ({
  useProjectDetails: () => ({ data: project, isLoading: false, error: null }),
}));

vi.mock('@/features/projects/hooks/useProjectUnitBooks', () => ({
  useProjectBooks: () => ({ data: [], isLoading: false }),
}));

vi.mock('@/features/projects/hooks/useMilestones', () => ({
  useGetMilestones: () => ({
    data: [{ id: 10, name: 'Milestone 1', updatedAt: '2026-01-01T00:00:00Z' }],
    isLoading: false,
  }),
}));

vi.mock('@/hooks/useChapterAssignment', () => ({
  useChapterAssignments: () => ({ data: [], isLoading: false }),
}));

vi.mock('@/hooks/useUsers', () => ({
  useUsers: () => ({ data: [], isLoading: false }),
}));

vi.mock('@/features/organizations/hooks/useOrganizations', () => ({
  useOrganization: () => ({ data: { id: 3, name: 'Org 3' } }),
}));

vi.mock('@/hooks/useRefreshUserDetail', () => ({
  useRefreshUserDetail: () => ({ refresh: vi.fn() }),
}));

vi.mock('./ProjectPage', () => ({
  ProjectsPage: () => <div data-testid='projects-list-page' />,
}));

vi.mock('./ProjectDetailPage', () => ({
  ProjectDetailPage: () => <div data-testid='project-detail-page' />,
}));

vi.mock('./MilestoneDetailPage', () => ({
  MilestoneDetailPage: () => <div data-testid='milestone-detail-page' />,
}));

vi.mock('./ExportProjectDialog', () => ({
  ExportProjectDialog: () => null,
}));

vi.mock('./EditBookMetadataDialog', () => ({
  EditBookMetadataDialog: () => null,
}));

const setActiveRole = (activeRoleName: string) => {
  useAppStore.setState({
    isOrgSwitching: false,
    userdetail: {
      id: 1,
      activeRoleName,
      lastActiveOrgId: 3,
      grants: [
        { orgId: 3, projectId: 5, roleId: 1, roleName: ROLES.PROJECT_OBSERVER, permissions: [] },
        { orgId: 3, projectId: 5, roleId: 2, roleName: ROLES.PROJECT_TRANSLATOR, permissions: [] },
        { orgId: 3, projectId: 5, roleId: 3, roleName: ROLES.PROJECT_MANAGER, permissions: [] },
      ] as UserGrant[],
    } as unknown as UserDetail,
  });
};

const expectNoManagerBanner = () => {
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByText(/intended for Project Managers/i)).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /Switch to Project Manager/i })
  ).not.toBeInTheDocument();
};

describe('Project pages render no manager-only banner for Translators and Observers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([ROLES.PROJECT_TRANSLATOR, ROLES.PROJECT_OBSERVER])(
    'shows no manager-only banner on /projects list for %s',
    roleName => {
      setActiveRole(roleName);
      renderWithProviders(<ProjectsWrapper />);

      expect(screen.getByTestId('projects-list-page')).toBeInTheDocument();
      expectNoManagerBanner();
    }
  );

  it.each([ROLES.PROJECT_TRANSLATOR, ROLES.PROJECT_OBSERVER])(
    'shows no manager-only banner on project detail for %s',
    roleName => {
      setActiveRole(roleName);
      renderWithProviders(<ProjectDetailWrapper />);

      expect(screen.getByTestId('project-detail-page')).toBeInTheDocument();
      expectNoManagerBanner();
    }
  );

  it.each([ROLES.PROJECT_TRANSLATOR, ROLES.PROJECT_OBSERVER])(
    'shows no manager-only banner on milestone detail for %s',
    roleName => {
      setActiveRole(roleName);
      renderWithProviders(<MilestoneDetailWrapper />);

      expect(screen.getByTestId('milestone-detail-page')).toBeInTheDocument();
      expectNoManagerBanner();
    }
  );
});
