import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type SavePayload } from '@/features/bible/hooks/useBibleTextDebounce';
import { useDrafting } from '@/features/bible/hooks/useDrafting';
import { type WorkflowStep } from '@/features/projects/hooks/useProjectWorkflow';
import {
  ChapterAssignmentStatus,
  type DraftingUIProps,
  type ProjectItem,
  ROLES,
  type UserDetail,
  type UserGrant,
} from '@/lib/types';
import { useAppStore } from '@/store/store';

import DraftingPage from './DraftingPage';

interface ToastActionOption {
  label: string;
  onClick: () => void;
}

interface ToastOptions {
  id?: string;
  duration?: number;
  description?: string;
  action?: ToastActionOption;
  cancel?: ToastActionOption;
}

const routeState = vi.hoisted(() => ({
  activeRoute: 'translation' as 'translation' | 'view',
}));
const match = vi.hoisted(() => ({
  loaderData: undefined as unknown,
  params: { bookId: 'GEN', chapterNumber: '1' },
}));
const mockNavigate = vi.hoisted(() => vi.fn());
const mockToast = vi.hoisted(() => ({
  info: vi.fn<(message: string, options?: ToastOptions) => void>(),
  error: vi.fn<(message: string) => void>(),
  dismiss: vi.fn<(id?: string) => void>(),
}));
const saveVerse = vi.hoisted(() =>
  vi.fn<(assignmentId: number, sourceId: number, payload: SavePayload) => Promise<void>>()
);

vi.mock('@tanstack/react-router', () => ({
  useMatch: ({ from }: { from: string }) => {
    if (from.includes('/translation/')) {
      return routeState.activeRoute === 'translation' ? match : undefined;
    }
    if (from.includes('/view/')) {
      return routeState.activeRoute === 'view' ? match : undefined;
    }
    return undefined;
  },
  useNavigate: () => mockNavigate,
}));

vi.mock('sonner', () => ({
  toast: mockToast,
}));

// The page refreshes the user's grants on mount (#511); these tests drive the store directly.
vi.mock('@/hooks/useRefreshUserDetail', () => ({
  useRefreshUserDetail: () => ({ refresh: () => {} }),
}));

// The audio page boundary only needs a registry to report the page to.
vi.mock('@/features/tts', () => ({
  usePlaybackRegistry: () => ({ setPageKey: () => {}, endPage: () => {} }),
}));

const workflowState = vi.hoisted(() => ({
  workflowConfig: [] as WorkflowStep[],
}));

vi.mock('@/features/projects/hooks/useProjectWorkflow', () => ({
  useProjectWorkflow: () => ({
    workflowConfig: workflowState.workflowConfig,
    getStageLabel: (s: string) => s,
  }),
}));

vi.mock('@/features/bible/hooks/useSyncGlobalAiSetting', () => ({
  useSyncGlobalAiSetting: vi.fn(),
}));

// Keep the real draft and save lifecycle while replacing only the visual editor.
vi.mock('./DraftingUI', () => ({
  DraftingUI: ({ projectItem, sourceVerses, targetVerses, readOnly = false }: DraftingUIProps) => {
    const draftingProps = {
      sourceVerses,
      targetVerses,
      readOnly,
      displayMode: 'verse' as const,
      onSave: (verse: number, payload: SavePayload) =>
        saveVerse(
          projectItem.chapterAssignmentId,
          sourceVerses.find(source => source.verseNumber === verse)!.id,
          payload
        ),
    };
    const { verses, handleTextChange } = useDrafting(draftingProps);
    return (
      <textarea
        aria-label='Translation'
        value={verses[0]?.content ?? ''}
        onChange={event => handleTextChange(1, event.target.value)}
      />
    );
  },
}));

const project: ProjectItem = {
  chapterAssignmentId: 396,
  projectId: 1,
  projectName: 'Test project',
  projectUnitId: 1,
  bibleId: 1,
  bibleName: 'Test Bible',
  targetLanguage: 'English',
  targetLangCode: 'eng',
  bookId: 1,
  book: 'Genesis',
  chapterStatus: 'draft',
  chapterNumber: 1,
  totalVerses: 1,
  completedVerses: 1,
  submittedTime: null,
  bookCode: 'GEN',
  sourceLangCode: 'eng',
};

const chapter = (projectItem = project, content = 'First chapter', loadedAt = 'first-load') => ({
  projectItem,
  sourceVerses: [{ id: projectItem.chapterAssignmentId * 100, verseNumber: 1, text: 'Source' }],
  targetVerses: [{ verseNumber: 1, content }],
  loadedAt,
});

describe('DraftingPage chapter identity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    saveVerse.mockReset().mockResolvedValue(undefined);
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: 'Project Translator',
        grants: [],
      } as unknown as UserDetail,
    });
    match.loaderData = chapter();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('starts a new editor when navigating to another assignment', async () => {
    const { rerender } = render(<DraftingPage />);
    fireEvent.change(screen.getByLabelText('Translation'), {
      target: { value: 'Unsaved first chapter edit' },
    });

    match.loaderData = chapter({ ...project, chapterAssignmentId: 397, chapterNumber: 2 }, '');
    rerender(<DraftingPage />);

    expect(screen.getByLabelText('Translation')).toHaveValue('');
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(saveVerse).toHaveBeenCalledWith(396, 39600, {
      content: 'Unsaved first chapter edit',
      markers: undefined,
    });
  });

  it('preserves local edits when opening settings reloads the same assignment', () => {
    const { rerender } = render(<DraftingPage />);
    fireEvent.change(screen.getByLabelText('Translation'), { target: { value: 'Local draft' } });

    match.loaderData = chapter(project, 'Server draft', 'settings-navigation');
    rerender(<DraftingPage />);

    expect(screen.getByLabelText('Translation')).toHaveValue('Local draft');
    expect(saveVerse).not.toHaveBeenCalled();
  });

  it('waits for loader data before mounting an editor', () => {
    match.loaderData = undefined;
    const { rerender } = render(<DraftingPage />);
    expect(screen.queryByLabelText('Translation')).not.toBeInTheDocument();

    match.loaderData = chapter(project, 'Loaded draft');
    rerender(<DraftingPage />);
    expect(screen.getByLabelText('Translation')).toHaveValue('Loaded draft');
  });

  it('waits for the selected assignment when a cancelled loader finishes first', async () => {
    const nextProject = { ...project, chapterAssignmentId: 397, projectUnitId: 2 };
    useAppStore.setState({ currentProjectItem: nextProject });
    match.loaderData = chapter(project, 'Cancelled assignment draft');

    const { rerender } = render(<DraftingPage />);

    expect(screen.queryByLabelText('Translation')).not.toBeInTheDocument();
    expect(saveVerse).not.toHaveBeenCalled();

    match.loaderData = chapter(nextProject, 'Selected assignment draft');
    rerender(<DraftingPage />);
    expect(screen.getByLabelText('Translation')).toHaveValue('Selected assignment draft');
    fireEvent.change(screen.getByLabelText('Translation'), {
      target: { value: 'Edited selected assignment' },
    });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(saveVerse.mock.calls).toEqual([
      [397, 39700, { content: 'Edited selected assignment', markers: undefined }],
    ]);
  });

  it('keeps saves for the same verse number isolated across assignments', async () => {
    const { rerender } = render(<DraftingPage />);
    fireEvent.change(screen.getByLabelText('Translation'), {
      target: { value: 'First chapter edit' },
    });
    match.loaderData = chapter(
      { ...project, chapterAssignmentId: 397, chapterNumber: 2 },
      'Second chapter'
    );
    rerender(<DraftingPage />);
    expect(screen.getByLabelText('Translation')).toHaveValue('Second chapter');
    fireEvent.change(screen.getByLabelText('Translation'), {
      target: { value: 'Second chapter edit' },
    });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(saveVerse.mock.calls).toEqual([
      [396, 39600, { content: 'First chapter edit', markers: undefined }],
      [397, 39700, { content: 'Second chapter edit', markers: undefined }],
    ]);
  });

  it('keeps a transient retry bound to its original assignment after navigation', async () => {
    saveVerse.mockRejectedValueOnce(new Error('offline'));
    const { rerender } = render(<DraftingPage />);
    fireEvent.change(screen.getByLabelText('Translation'), {
      target: { value: 'First chapter edit' },
    });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(saveVerse).toHaveBeenCalledTimes(1);
    match.loaderData = chapter(
      { ...project, chapterAssignmentId: 397, chapterNumber: 2 },
      'Second chapter'
    );
    rerender(<DraftingPage />);
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(saveVerse).toHaveBeenCalledTimes(2);
    expect(saveVerse).toHaveBeenLastCalledWith(396, 39600, {
      content: 'First chapter edit',
      markers: undefined,
    });
  });

  it('flushes the latest edit even if its in-flight predecessor fails after navigation', async () => {
    let failSave: (error: Error) => void = () => {};
    saveVerse.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          failSave = reject;
        })
    );
    const { rerender } = render(<DraftingPage />);
    fireEvent.change(screen.getByLabelText('Translation'), { target: { value: 'Older edit' } });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    fireEvent.change(screen.getByLabelText('Translation'), { target: { value: 'Latest edit' } });
    match.loaderData = chapter(
      { ...project, chapterAssignmentId: 397, chapterNumber: 2 },
      'Second chapter'
    );
    rerender(<DraftingPage />);
    await act(async () => {
      failSave(new Error('offline'));
    });
    expect(saveVerse).toHaveBeenLastCalledWith(396, 39600, {
      content: 'Latest edit',
      markers: undefined,
    });
  });

  it('retries a failed unmount flush without mixing it with the new chapter', async () => {
    saveVerse
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('still offline'));
    const { rerender } = render(<DraftingPage />);
    fireEvent.change(screen.getByLabelText('Translation'), {
      target: { value: 'First chapter edit' },
    });
    match.loaderData = chapter(
      { ...project, chapterAssignmentId: 397, chapterNumber: 2 },
      'Second chapter'
    );
    await act(async () => {
      rerender(<DraftingPage />);
    });
    expect(saveVerse).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(saveVerse).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(saveVerse.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [
        396,
        39600,
        { content: 'First chapter edit', markers: undefined },
      ])
    );
    expect(screen.getByLabelText('Translation')).toHaveValue('Second chapter');
  });
});

describe('DraftingPage observer role mismatch (Approach 2)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    routeState.activeRoute = 'translation';
    mockToast.info.mockReset();
    mockToast.dismiss.mockReset();
    mockToast.error.mockReset();
    mockNavigate.mockReset();
    match.loaderData = chapter();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('reconciles Observer arriving on /translation route to /view route with replace: true on back/forward navigation', () => {
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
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
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/view/$bookId/$chapterNumber',
        params: { bookId: 'GEN', chapterNumber: '1' },
        replace: true,
      })
    );
    expect(useAppStore.getState().roleChangeWarning).toBe(false);
  });

  it('shows in-page banner on /view route when Observer holds editing grant, allowing one-click switch to Translator', () => {
    routeState.activeRoute = 'view';
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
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
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    // In-page alert banner is rendered without redundant "Switch to View Mode"
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Translator' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch to View Mode' })).not.toBeInTheDocument();

    // Click "Switch to Translator"
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Translator' }));

    expect(useAppStore.getState().userdetail?.activeRoleName).toBe(ROLES.PROJECT_TRANSLATOR);
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/translation/$bookId/$chapterNumber',
        params: { bookId: 'GEN', chapterNumber: '1' },
        replace: true,
      })
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('allows dismissing in-page banner using the dismiss button on /view route', () => {
    routeState.activeRoute = 'view';
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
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
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does NOT reconcile active Translator arriving on /view route to /translation route (stays in view mode)', () => {
    routeState.activeRoute = 'view';
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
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
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(useAppStore.getState().roleChangeWarning).toBe(false);
  });

  it('does not re-reconcile route when role changes while user is already on the page', () => {
    routeState.activeRoute = 'translation';
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_TRANSLATOR,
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
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    mockNavigate.mockClear();

    // User switches role in UserMenu (store updates activeRoleName)
    act(() => {
      useAppStore.setState({
        userdetail: {
          ...useAppStore.getState().userdetail!,
          activeRoleName: ROLES.PROJECT_OBSERVER,
        },
      });
    });

    // DraftingPage should NOT call navigate to /view - leaving router navigation to OrgSwitcher
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('does NOT reconcile Project Translator arriving on /view route to /translation (remains in view mode)', () => {
    routeState.activeRoute = 'view';
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.DRAFT,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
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
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does NOT reconcile Project Manager arriving on /view route to /translation when chapter is in draft stage', () => {
    routeState.activeRoute = 'view';
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.DRAFT,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    // PM on a draft chapter must stay in view mode, not be reconciled to translation
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps Project Manager on /view route when chapter is in post-peer review stage', () => {
    routeState.activeRoute = 'view';
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.COMMUNITY_REVIEW,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows Switch to Project Manager banner on /view route for Observer holding PM grant ONLY when stage is post-peer', () => {
    routeState.activeRoute = 'view';
    // 1. When chapter is DRAFT, Observer with PM grant should NOT see Switch to PM banner
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.DRAFT,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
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

    const { unmount } = render(<DraftingPage />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    unmount();

    // 2. When chapter is post-peer (e.g. COMMUNITY_REVIEW), Observer with PM grant DOES see the banner
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.COMMUNITY_REVIEW,
    });
    render(<DraftingPage />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Project Manager' })).toBeInTheDocument();
  });

  it('reconciles Project Manager arriving on /translation route to /view when chapter is in draft stage', () => {
    routeState.activeRoute = 'translation';
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.DRAFT,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/view/$bookId/$chapterNumber',
        params: { bookId: 'GEN', chapterNumber: '1' },
        replace: true,
      })
    );
  });

  it('shows Switch to Translator banner on /view route for Project Manager holding Translator grant on draft chapter', () => {
    routeState.activeRoute = 'view';
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.DRAFT,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_TRANSLATOR,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    const alert = screen.getByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent('Project Manager mode');
    expect(alert).toHaveTextContent('To edit this chapter, switch your active role to Translator.');

    const switchBtn = screen.getByRole('button', { name: 'Switch to Translator' });
    expect(switchBtn).toBeInTheDocument();

    fireEvent.click(switchBtn);

    expect(useAppStore.getState().userdetail?.activeRoleName).toBe(ROLES.PROJECT_TRANSLATOR);
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/translation/$bookId/$chapterNumber',
        params: { bookId: 'GEN', chapterNumber: '1' },
        replace: true,
      })
    );
  });

  it('does NOT show banner on /view route for Project Manager on draft chapter when user has NO Translator grant', () => {
    routeState.activeRoute = 'view';
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.DRAFT,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('allows Project Manager to remain on /translation route when chapter is in post-peer review stage', () => {
    routeState.activeRoute = 'translation';
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.COMMUNITY_REVIEW,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('allows active Org Manager to remain on /translation route for post-peer chapter', () => {
    workflowState.workflowConfig = [];
    routeState.activeRoute = 'translation';
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.COMMUNITY_REVIEW,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.ORG_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: null,
            roleName: ROLES.ORG_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does NOT treat unresolved numeric stage IDs as post-peer for Project Manager', () => {
    workflowState.workflowConfig = [];
    routeState.activeRoute = 'translation';
    match.loaderData = chapter({
      ...project,
      chapterStatus: '17' as ChapterAssignmentStatus,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    render(<DraftingPage />);

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/view/$bookId/$chapterNumber',
        params: { bookId: 'GEN', chapterNumber: '1' },
        replace: true,
      })
    );
  });

  it('treats resolved custom post-peer numeric stage ID as post-peer while keeping numeric Peer Check read-only', () => {
    workflowState.workflowConfig = [
      { id: ChapterAssignmentStatus.NOT_STARTED, label: 'Not Started', stageId: 10 },
      { id: ChapterAssignmentStatus.DRAFT, label: 'Draft', stageId: 15 },
      { id: ChapterAssignmentStatus.PEER_CHECK, label: 'Peer Check', stageId: 17 },
      { id: 'custom-stage', label: 'Custom Review', stageId: 25 },
      { id: ChapterAssignmentStatus.COMPLETE, label: 'Complete', stageId: 30 },
    ];
    routeState.activeRoute = 'translation';
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    // Numeric stage 17 (Peer Check) -> must redirect to /view
    match.loaderData = chapter({
      ...project,
      chapterStatus: '17' as ChapterAssignmentStatus,
    });
    const { unmount } = render(<DraftingPage />);
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/view/$bookId/$chapterNumber',
        replace: true,
      })
    );
    unmount();
    mockNavigate.mockClear();

    // Numeric stage 25 (Custom Review strictly between Peer Check and Complete) -> stays on /translation
    match.loaderData = chapter({
      ...project,
      chapterStatus: '25' as ChapterAssignmentStatus,
    });
    render(<DraftingPage />);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('treats navigating to another assignment on the same book/chapter as a new arrival', () => {
    workflowState.workflowConfig = [];
    routeState.activeRoute = 'translation';
    match.loaderData = chapter({
      ...project,
      chapterAssignmentId: 101,
      chapterStatus: ChapterAssignmentStatus.COMMUNITY_REVIEW,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 100,
        grants: [
          {
            orgId: 100,
            projectId: 1,
            roleName: ROLES.PROJECT_MANAGER,
          } as UserGrant,
        ],
      } as unknown as UserDetail,
    });

    const { rerender } = render(<DraftingPage />);
    expect(mockNavigate).not.toHaveBeenCalled();

    // Move to a different assignment sharing the same GEN/1 path, now in DRAFT stage
    match.loaderData = chapter({
      ...project,
      chapterAssignmentId: 102,
      chapterStatus: ChapterAssignmentStatus.DRAFT,
    });
    rerender(<DraftingPage />);

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/view/$bookId/$chapterNumber',
        params: { bookId: 'GEN', chapterNumber: '1' },
        replace: true,
      })
    );
  });

  it('redirects silently without removed-from-project error when user still holds grant in another org', () => {
    workflowState.workflowConfig = [];
    routeState.activeRoute = 'translation';
    match.loaderData = chapter({
      ...project,
      chapterStatus: ChapterAssignmentStatus.DRAFT,
    });
    useAppStore.setState({
      roleChangeWarning: false,
      currentProjectItem: null,
      isOrgSwitching: false,
      userdetail: {
        id: 1,
        activeRoleName: ROLES.PROJECT_MANAGER,
        lastActiveOrgId: 200,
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

    render(<DraftingPage />);

    expect(mockToast.error).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/', replace: true });
  });
});
