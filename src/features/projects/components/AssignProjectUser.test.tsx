import { http, HttpResponse } from 'msw';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as useProjectUsersModule from '@/features/projects/hooks/useProjectUsers';
import { config } from '@/lib/config';
import { ROLES, type ChapterAssignmentProgress, type User } from '@/lib/types';
import { server } from '@/test/msw/server';
import { fireEvent, renderWithProviders, screen, waitFor } from '@/test/render';

import { AssignProjectUsers } from './AssignProjectUsers';

vi.mock('@/store/store', () => ({
  useAppStore: () => ({
    userdetail: { id: 99, username: 'admin', lastActiveOrgId: 1 },
  }),
}));

const mockRemoveMutateAsync = vi.fn().mockResolvedValue({});

vi.mock('@/features/projects/hooks/useProjectUsers', async importOriginal => {
  const actual = await importOriginal<typeof useProjectUsersModule>();
  return {
    ...actual,
    useProjectUsers: () => ({
      data: [
        {
          projectId: 1,
          userId: 10,
          displayName: 'Alice Drafter',
          roleID: 3,
          roleName: 'Project Translator',
        },
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    }),
    useAddProjectUsers: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useRemoveProjectUser: () => ({ mutateAsync: mockRemoveMutateAsync, isPending: false }),
    useUpdateProjectUserRole: () => ({ mutateAsync: vi.fn(), isPending: false }),
  };
});

const mockAssignmentsWithWork: ChapterAssignmentProgress[] = [
  {
    assignmentId: 101,
    projectUnitId: 1,
    status: 'draft',
    bookNameEng: 'Genesis',
    chapterNumber: 1,
    bibleId: 1,
    bookId: 1,
    bookCode: 'GEN',
    sourceLangCode: 'eng',
    targetLangCode: 'spa',
    assignedUser: { id: 10, displayName: 'Alice Drafter' },
    peerChecker: null,
    totalVerses: 31,
    completedVerses: 5,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    submittedTime: null,
  },
];

describe('AssignProjectUsers - PR 1 Issue #462 Removal Banner', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders standard confirmation copy when member has 0 active assignments', async () => {
    renderWithProviders(
      <AssignProjectUsers
        chapterAssignments={[]}
        organizationId={1}
        projectId={1}
        users={[]}
        usersLoading={false}
      />
    );

    const trashButtons = await screen.findAllByRole('button', { name: /Remove user/i });
    fireEvent.click(trashButtons[0]);

    expect(screen.getByText('Remove Alice Drafter from this project?')).toBeInTheDocument();
    expect(
      screen.queryByText(/Their chapter assignments will be removed/i)
    ).not.toBeInTheDocument();
  });

  it('renders extended warning banner copy when member has active assignments', async () => {
    renderWithProviders(
      <AssignProjectUsers
        chapterAssignments={mockAssignmentsWithWork}
        organizationId={1}
        projectId={1}
        users={[]}
        usersLoading={false}
      />
    );

    const trashButtons = await screen.findAllByRole('button', { name: /Remove user/i });
    fireEvent.click(trashButtons[0]);

    expect(screen.getByText('Remove Alice Drafter from this project?')).toBeInTheDocument();
    expect(screen.getByText('Their chapter assignments will be removed.')).toBeInTheDocument();
  });

  it('closes banner without changes on Cancel click', async () => {
    renderWithProviders(
      <AssignProjectUsers
        chapterAssignments={mockAssignmentsWithWork}
        organizationId={1}
        projectId={1}
        users={[]}
        usersLoading={false}
      />
    );

    const trashButtons = await screen.findAllByRole('button', { name: /Remove user/i });
    fireEvent.click(trashButtons[0]);

    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelButton);

    expect(screen.queryByText(/Remove Alice Drafter from this project/i)).not.toBeInTheDocument();
  });
});

describe('AssignProjectUsers - Issue #559 Org Manager project user visibility', () => {
  const orgUsers: User[] = [
    {
      id: 10,
      username: 'alice',
      displayName: 'Alice Drafter',
      email: 'alice@example.com',
      orgGrants: [{ orgId: 1, roleId: 3, roleName: 'Project Translator', permissions: [] }],
    },
    {
      id: 20,
      username: 'bob_org_manager',
      displayName: 'Bob OrgManager',
      email: 'bob@example.com',
      orgGrants: [{ orgId: 1, roleId: 1, roleName: ROLES.ORG_MANAGER, permissions: [] }],
    },
  ];

  it('negative test: does not list an Org Manager who was not explicitly added to the project', async () => {
    renderWithProviders(
      <AssignProjectUsers
        chapterAssignments={[]}
        organizationId={1}
        projectId={1}
        users={orgUsers}
        usersLoading={false}
      />
    );

    // Alice is an explicitly added project user and appears in the table
    expect(screen.getByText('Alice Drafter')).toBeInTheDocument();
    // Bob is an Org Manager with only an org grant and must NOT appear in the table
    expect(screen.queryByText('Bob OrgManager')).not.toBeInTheDocument();
  });

  it('positive test: Org Manager not yet added to project appears in the "Add User" dropdown', async () => {
    renderWithProviders(
      <AssignProjectUsers
        isAddUserOpen
        chapterAssignments={[]}
        organizationId={1}
        projectId={1}
        users={orgUsers}
        usersLoading={false}
      />
    );

    // Click the user selector trigger button
    const selectTriggerSpan = screen.getByText('Select user(s)');
    const selectTriggerBtn = selectTriggerSpan.closest('button') ?? selectTriggerSpan;
    fireEvent.pointerDown(selectTriggerBtn);
    fireEvent.click(selectTriggerBtn);

    // Unassigned Org Manager Bob appears in the options
    expect(await screen.findByText('bob_org_manager')).toBeInTheDocument();
    // Alice is already in the project so she should not appear in the available dropdown options
    expect(screen.queryByText('alice')).not.toBeInTheDocument();
  });

  it('negative test: filters out Org Manager rows if returned by legacy API and surfaces them in Add User dropdown', async () => {
    const useProjectUsersModuleActual = await import('@/features/projects/hooks/useProjectUsers');
    const spy = vi.spyOn(useProjectUsersModuleActual, 'useProjectUsers');
    spy.mockReturnValue({
      data: [
        {
          projectId: 1,
          userId: 10,
          displayName: 'Alice Drafter',
          roleID: 3,
          roleName: 'Project Translator',
        },
        {
          projectId: 1,
          userId: 20,
          displayName: 'Bob OrgManager',
          roleID: 1,
          roleName: ROLES.ORG_MANAGER,
        },
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    } as any);

    renderWithProviders(
      <AssignProjectUsers
        isAddUserOpen
        chapterAssignments={[]}
        organizationId={1}
        projectId={1}
        users={orgUsers}
        usersLoading={false}
      />
    );

    // In the table: Alice is present, but Bob (Org Manager) is filtered out
    expect(screen.getByText('Alice Drafter')).toBeInTheDocument();
    expect(screen.queryByText('Bob OrgManager')).not.toBeInTheDocument();

    // In the Add User dropdown: Bob is available to add
    const selectTriggerSpan = screen.getByText('Select user(s)');
    const selectTriggerBtn = selectTriggerSpan.closest('button') ?? selectTriggerSpan;
    fireEvent.pointerDown(selectTriggerBtn);
    fireEvent.click(selectTriggerBtn);

    expect(await screen.findByText('bob_org_manager')).toBeInTheDocument();
  });
});

describe('AssignProjectUsers - Issue #580 Remove Icon Hover & Column Width', () => {
  it('hides remove icon by default and reveals it on hover and focus', async () => {
    renderWithProviders(
      <AssignProjectUsers
        chapterAssignments={[]}
        organizationId={1}
        projectId={1}
        users={[]}
        usersLoading={false}
      />
    );

    const trashButtons = await screen.findAllByRole('button', {
      name: /Remove user from project/i,
    });
    expect(trashButtons).toHaveLength(1);
    const removeButton = trashButtons[0];

    // Hidden by default
    expect(removeButton.className).toContain('opacity-0');
    // Hover on row reveals icon
    expect(removeButton.className).toContain('group-hover:opacity-100');
    // Keyboard focus reveals icon
    expect(removeButton.className).toContain('focus-visible:opacity-100');
    // Responsive view should not force opacity-100 via hover:none media query
    expect(removeButton.className).not.toContain('[@media(hover:none)]:opacity-100');
    // Hover on the icon itself turns it red
    expect(removeButton.className).toContain('hover:text-red-500');

    // Row has group class to enable row hover triggers
    const row = removeButton.closest('tr');
    expect(row).not.toBeNull();
    expect(row?.className).toContain('group');
    // Row should not have relative positioning to prevent stacking context leaks
    expect(row?.className).not.toContain('relative');

    // Keyboard users can focus the opacity-0 button directly
    removeButton.focus();
    expect(removeButton).toHaveFocus();
  });

  it('removes dedicated width of the remove column so data columns use freed space', async () => {
    renderWithProviders(
      <AssignProjectUsers
        chapterAssignments={[]}
        organizationId={1}
        projectId={1}
        users={[]}
        usersLoading={false}
      />
    );

    const headers = screen.getAllByRole('columnheader');
    expect(headers).toHaveLength(3);

    const removeHeader = headers[2];
    expect(removeHeader.className).toContain('w-0');
    expect(removeHeader.className).toContain('p-0');
    expect(removeHeader.className).not.toContain('w-10');

    // Role cell reserves right padding clear of the absolute remove button (right-2.5 + w-7 = 38px < pr-11 = 44px)
    const roleButton = screen.getByRole('button', { name: /Translator/i });
    const roleCell = roleButton.closest('td');
    expect(roleCell?.className).toContain('pr-11');
  });

  it('maintains sticky table header positioning and ensures user rows scroll underneath', async () => {
    renderWithProviders(
      <AssignProjectUsers
        chapterAssignments={[]}
        organizationId={1}
        projectId={1}
        users={[]}
        usersLoading={false}
      />
    );

    const headers = screen.getAllByRole('columnheader');
    expect(headers).toHaveLength(3);

    // Each header cell has sticky top-0, z-20, and bg-muted for cross-browser sticky support (including Safari)
    headers.forEach(header => {
      expect(header.className).toContain('sticky');
      expect(header.className).toContain('top-0');
      expect(header.className).toContain('z-20');
      expect(header.className).toContain('bg-muted');
    });

    const thead = headers[0].closest('thead');
    expect(thead).not.toBeNull();
    expect(thead?.className).toContain('sticky');
    expect(thead?.className).toContain('top-0');
    expect(thead?.className).toContain('z-20');

    // Action button wrapper must not have z-10 that collides with or renders above the header
    const trashButton = await screen.findByRole('button', {
      name: /Remove user from project/i,
    });
    const actionWrapper = trashButton.parentElement;
    expect(actionWrapper?.className).not.toContain('z-10');
  });

  it('reveals remove icon on row touch/click without showing across untouched rows, and hides on outside click', async () => {
    const useProjectUsersModuleActual = await import('@/features/projects/hooks/useProjectUsers');
    const spy = vi.spyOn(useProjectUsersModuleActual, 'useProjectUsers');
    spy.mockReturnValue({
      data: [
        {
          projectId: 1,
          userId: 10,
          displayName: 'Alice Drafter',
          roleID: 3,
          roleName: 'Project Translator',
        },
        {
          projectId: 1,
          userId: 20,
          displayName: 'Charlie Reviewer',
          roleID: 4,
          roleName: 'Project Reviewer',
        },
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    } as any);

    renderWithProviders(
      <AssignProjectUsers
        chapterAssignments={[]}
        organizationId={1}
        projectId={1}
        users={[]}
        usersLoading={false}
      />
    );

    const trashButtons = await screen.findAllByRole('button', {
      name: /Remove user from project/i,
    });
    expect(trashButtons).toHaveLength(2);
    const [aliceTrash, charlieTrash] = trashButtons;

    // Initially both are hidden and untouched
    expect(aliceTrash.className).not.toContain('!opacity-100');
    expect(charlieTrash.className).not.toContain('!opacity-100');

    // Tap/click Alice's row
    const aliceRow = aliceTrash.closest('tr')!;
    fireEvent.click(aliceRow);

    // Alice's trash button is revealed, but Charlie's remains hidden
    expect(aliceTrash.className).toContain('!opacity-100');
    expect(charlieTrash.className).not.toContain('!opacity-100');

    // Tap/click Charlie's row
    const charlieRow = charlieTrash.closest('tr')!;
    fireEvent.click(charlieRow);

    // Charlie's trash button is now revealed, and Alice's is hidden
    expect(charlieTrash.className).toContain('!opacity-100');
    expect(aliceTrash.className).not.toContain('!opacity-100');

    // Tap/click outside rows
    fireEvent.pointerDown(document.body);

    // Both return to hidden
    expect(aliceTrash.className).not.toContain('!opacity-100');
    expect(charlieTrash.className).not.toContain('!opacity-100');
  });
});

describe('AssignProjectUsers - #566 works in the project organization', () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  // The signed-in user's active org is 1 and the project is in org 2, the way a Super Admin opens
  // another organization's project (a Super Admin has no active org at all).
  const users: User[] = [
    {
      id: 31,
      username: 'org2_translator',
      displayName: 'Org Two Translator',
      email: 'two@example.com',
      orgGrants: [{ orgId: 2, roleId: 3, roleName: 'Project Translator', permissions: [] }],
    },
    {
      id: 32,
      username: 'org1_translator',
      displayName: 'Org One Translator',
      email: 'one@example.com',
      orgGrants: [{ orgId: 1, roleId: 3, roleName: 'Project Translator', permissions: [] }],
    },
  ];

  it('offers only users of the project organization', async () => {
    renderWithProviders(
      <AssignProjectUsers
        isAddUserOpen
        chapterAssignments={[]}
        organizationId={2}
        projectId={1}
        users={users}
        usersLoading={false}
      />
    );

    const selectTriggerSpan = screen.getByText('Select user(s)');
    const selectTriggerBtn = selectTriggerSpan.closest('button') ?? selectTriggerSpan;
    fireEvent.pointerDown(selectTriggerBtn);
    fireEvent.click(selectTriggerBtn);

    expect(await screen.findByText('org2_translator')).toBeInTheDocument();
    expect(screen.queryByText('org1_translator')).not.toBeInTheDocument();
  });

  it('invites into the project organization and names it in the invitation', async () => {
    let invite: unknown;
    server.use(
      http.post(`${config.api.url}/users/invite`, async ({ request }) => {
        invite = await request.json();
        return HttpResponse.json(
          { user: { id: 50, username: 'New Person', email: 'new@example.com' } },
          { status: 201 }
        );
      })
    );
    const { user } = renderWithProviders(
      <AssignProjectUsers
        isAddUserOpen
        chapterAssignments={[]}
        organizationId={2}
        organizationName='Highland'
        projectId={1}
        users={users}
        usersLoading={false}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Invite by Email' }));
    await user.type(screen.getByLabelText(/Email Address/), 'new@example.com');
    await user.type(screen.getByRole('textbox', { name: /Display Name/ }), 'New Person');
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Translator' }));
    await user.click(screen.getByRole('button', { name: 'Invite User' }));

    await waitFor(() =>
      expect(invite).toEqual({
        email: 'new@example.com',
        username: 'New Person',
        orgId: 2,
        projectId: 1,
        roleName: 'Project Translator',
        orgName: 'Highland',
        inviterName: 'admin',
      })
    );
  });
});
