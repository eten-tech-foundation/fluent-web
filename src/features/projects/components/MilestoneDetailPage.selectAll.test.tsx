import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type ProjectUser } from '@/features/projects/hooks/useProjectUsers';
import { ROLES, type ChapterAssignmentProgress } from '@/lib/types';
import { renderWithProviders, screen, within } from '@/test/render';

import { MilestoneDetailPage } from './MilestoneDetailPage';

const { state, mutateAsync } = vi.hoisted(() => ({
  state: {
    chapters: [] as ChapterAssignmentProgress[],
    translators: [] as ProjectUser[],
  },
  mutateAsync: vi.fn(),
}));

// Labels come from the shipped English locale, so the tests read what users see.
vi.mock('react-i18next', async () => {
  const { default: enCommon } = await import('../../../../public/locales/en/common.json');
  const messages: Record<string, unknown> = enCommon;
  return {
    useTranslation: () => ({
      t: (key: string) => {
        const message = messages[key];
        return typeof message === 'string' ? message : key;
      },
    }),
  };
});
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/store/store', () => ({
  useAppStore: () => ({ userdetail: { id: 1, lastActiveOrgId: 1, grants: [] } }),
}));
vi.mock('@/hooks/useChapterAssignment', () => ({
  useChapterAssignments: () => ({ data: state.chapters, isLoading: false, isFetching: false }),
  useAssignChapters: () => ({ isPending: false, mutateAsync }),
}));
vi.mock('@/features/projects/hooks/useProjectUnitBooks', () => ({
  useProjectBooks: () => ({
    data: [
      { bookId: 1, code: 'GEN', engDisplayName: 'Genesis' },
      { bookId: 19, code: 'PSA', engDisplayName: 'Psalms' },
    ],
    isLoading: false,
  }),
}));
vi.mock('@/features/projects/hooks/useProjectUsers', () => ({
  useProjectUsers: () => ({ data: state.translators, isLoading: false }),
}));
vi.mock('@/features/projects/hooks/useProjectWorkflow', () => ({
  useProjectWorkflow: () => ({
    workflowSteps: [],
    isLoading: false,
    getStageLabel: (_stageId: string, fallback: string) => fallback,
    getRoleLabel: (_stageId: string, fallback: string) => fallback,
  }),
}));
vi.mock('./CardProgressBar', () => ({ CardProgressBar: () => null }));

// Radix Select needs these, and jsdom doesn't have them.
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn();

const chapter = (
  assignmentId: number,
  bookId: number,
  bookNameEng: string,
  chapterNumber: number,
  status = 'not_started'
): ChapterAssignmentProgress => ({
  assignmentId,
  projectUnitId: 10,
  status,
  bibleId: 20,
  bookId,
  bookCode: bookId === 1 ? 'GEN' : 'PSA',
  bookNameEng,
  chapterNumber,
  sourceLangCode: 'guj',
  targetLangCode: 'kex',
  assignedUser: null,
  peerChecker: null,
  totalVerses: 20,
  completedVerses: 0,
});

const genesis = [chapter(1, 1, 'Genesis', 1), chapter(2, 1, 'Genesis', 2)];
const psalms = Array.from({ length: 150 }, (_, i) => chapter(1001 + i, 19, 'Psalms', i + 1));
const translator = (userId: number, displayName: string): ProjectUser => ({
  projectId: 5,
  userId,
  displayName,
  roleID: 5,
  roleName: ROLES.PROJECT_TRANSLATOR,
});

const renderPage = () =>
  renderWithProviders(
    <MilestoneDetailPage
      isManager
      milestoneId={10}
      milestoneName='Genesis and Psalms'
      projectId={5}
      projectSource='IRV Gujarati'
      projectSourceBibleId={20}
      projectTargetLanguageName='Kukna'
      projectTitle='Kukna OT'
      projectWorkflowConfig={[]}
    />
  );

type User = ReturnType<typeof renderPage>['user'];

const selectAll = () => screen.getByRole('checkbox', { name: 'Select all chapters' });

const bodyRows = () =>
  Array.from(document.querySelectorAll('tbody tr')).map(row => {
    const cells = row.querySelectorAll('td');
    return {
      label: `${cells[1].textContent} ${cells[2].textContent}`,
      checkbox: row.querySelector<HTMLElement>('[role="checkbox"]')!,
    };
  });

/** "Book chapter" of every checked row, top to bottom. */
const checkedRows = () =>
  bodyRows()
    .filter(row => row.checkbox.getAttribute('aria-checked') === 'true')
    .map(row => row.label);

const rowCheckbox = (label: string) => bodyRows().find(row => row.label === label)!.checkbox;

const chooseBook = async (user: User, book: string) => {
  await user.click(screen.getByRole('combobox'));
  await user.click(await screen.findByRole('option', { name: book }));
};

/** Opens Assign Users, picks the drafter and the peer checker, and saves. */
const assign = async (user: User, drafter: string, peerChecker: string) => {
  await user.click(screen.getByRole('button', { name: 'Assign' }));
  const dialog = await screen.findByRole('dialog');
  const [drafterPicker, peerCheckerPicker] = within(dialog).getAllByRole('combobox');
  await user.click(drafterPicker);
  await user.click(await screen.findByRole('option', { name: drafter }));
  await user.click(peerCheckerPicker);
  await user.click(await screen.findByRole('option', { name: peerChecker }));
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
};

const assignedChapterIds = () =>
  (
    mutateAsync.mock.lastCall?.[0] as { assignments: Array<{ chapterAssignmentId: number }> }
  ).assignments.map(a => a.chapterAssignmentId);

// The table has 152 rows here, so a test takes about a second alone and more in a busy full run.
describe('MilestoneDetailPage select all chapters (#658)', { timeout: 20_000 }, () => {
  beforeEach(() => {
    state.chapters = [...genesis, ...psalms];
    state.translators = [translator(11, 'Ana'), translator(12, 'Bruno')];
    mutateAsync.mockReset();
  });

  it('selects every chapter of every book, and Assign gives them all the chosen drafter and peer checker', async () => {
    const { user } = renderPage();

    await user.click(selectAll());

    expect(checkedRows()).toHaveLength(152);
    expect(selectAll()).toBeChecked();

    await assign(user, 'Ana', 'Bruno');

    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      projectId: '5',
      assignments: [...genesis, ...psalms].map(c => ({
        chapterAssignmentId: c.assignmentId,
        drafterId: 11,
        peerCheckerId: 12,
      })),
    });
  });

  it('selects all 150 Psalms and nothing from another book with Psalms chosen in the Book filter', async () => {
    const { user } = renderPage();

    await chooseBook(user, 'Psalms');
    await user.click(selectAll());

    expect(checkedRows()).toEqual(psalms.map(c => `Psalms ${c.chapterNumber}`));

    await assign(user, 'Ana', 'Bruno');

    expect(assignedChapterIds()).toEqual(psalms.map(c => c.assignmentId));
  });

  it('turns partial after chapters are checked by hand, selects every shown chapter from there, then clears them all', async () => {
    const { user } = renderPage();

    await user.click(rowCheckbox('Genesis 2'));
    await user.click(rowCheckbox('Psalms 3'));

    expect(selectAll()).toBePartiallyChecked();

    await user.click(selectAll());

    expect(checkedRows()).toHaveLength(152);
    expect(selectAll()).toBeChecked();

    await user.click(selectAll());

    expect(checkedRows()).toEqual([]);
    expect(selectAll()).not.toBeChecked();
    expect(selectAll()).not.toBePartiallyChecked();
  });

  it('leaves no chapter selected when the Book filter changes, so Assign cannot reach a hidden chapter', async () => {
    const { user } = renderPage();

    await user.click(selectAll());
    await chooseBook(user, 'Psalms');

    expect(checkedRows()).toEqual([]);
    expect(selectAll()).not.toBeChecked();
    expect(selectAll()).not.toBePartiallyChecked();
    expect(screen.getByRole('button', { name: 'Assign' })).toBeDisabled();

    await user.click(rowCheckbox('Psalms 1'));
    await chooseBook(user, 'Books');

    expect(checkedRows()).toEqual([]);
    expect(selectAll()).not.toBeChecked();
  });

  // Peer Check locks only the drafter; Community Review locks both pickers.
  it.each([
    ['Peer Check', 'peer_check', true, false],
    ['Community Review', 'community_review', true, true],
  ])(
    'includes a chapter already in %s, and the Assign dialog locks its pickers as for one checked by hand',
    async (_, status, drafterLocked, peerCheckerLocked) => {
      state.chapters = [
        chapter(1, 1, 'Genesis', 1),
        chapter(2, 1, 'Genesis', 2, status),
        ...psalms,
      ];
      const { user } = renderPage();

      await user.click(selectAll());

      expect(checkedRows()).toContain('Genesis 2');

      await user.click(screen.getByRole('button', { name: 'Assign' }));
      const dialog = await screen.findByRole('dialog');
      const [drafterPicker, peerCheckerPicker] = within(dialog).getAllByRole('combobox');

      expect(drafterPicker.hasAttribute('disabled')).toBe(drafterLocked);
      expect(peerCheckerPicker.hasAttribute('disabled')).toBe(peerCheckerLocked);
    }
  );
});

describe('MilestoneDetailPage people to assign (#663)', () => {
  beforeEach(() => {
    mutateAsync.mockReset();
  });

  const optionNames = async () =>
    (await screen.findAllByRole('option')).map(option => option.textContent);

  it('offers a Project-Level Translator as drafter and peer checker, and no Observer', async () => {
    state.chapters = [chapter(1, 1, 'Genesis', 1)];
    state.translators = [
      translator(11, 'Ana'),
      { ...translator(12, 'Tablet 3'), kind: 'project_level', roleName: ROLES.PROJECT_OBSERVER },
      { ...translator(13, 'Team 2'), kind: 'project_level' },
    ];
    const { user } = renderPage();
    await user.click(selectAll());
    await user.click(screen.getByRole('button', { name: 'Assign' }));
    const dialog = await screen.findByRole('dialog');
    const [drafterPicker, peerCheckerPicker] = within(dialog).getAllByRole('combobox');

    await user.click(peerCheckerPicker);
    expect(await optionNames()).toEqual(['Ana', 'Team 2']);
    await user.click(screen.getByRole('option', { name: 'Ana' }));
    await user.click(drafterPicker);
    expect(await optionNames()).toEqual(['Team 2']);
    await user.click(screen.getByRole('option', { name: 'Team 2' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      projectId: '5',
      assignments: [{ chapterAssignmentId: 1, drafterId: 13, peerCheckerId: 11 }],
    });
  });

  // A Project-Level User can have the same name as a member with an account.
  it('keeps the people of a chapter when others in the project have the same names', async () => {
    state.chapters = [
      {
        ...chapter(1, 1, 'Genesis', 1, 'draft'),
        assignedUser: { id: 12, displayName: 'Yohana' },
        peerChecker: { id: 14, displayName: 'Ana' },
      },
    ];
    state.translators = [
      translator(11, 'Yohana'),
      { ...translator(12, 'Yohana'), kind: 'project_level' },
      translator(13, 'Ana'),
      { ...translator(14, 'Ana'), kind: 'project_level' },
    ];
    const { user } = renderPage();
    await user.click(selectAll());
    await user.click(screen.getByRole('button', { name: 'Assign' }));

    await user.click(await screen.findByRole('button', { name: 'Save' }));

    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      projectId: '5',
      assignments: [{ chapterAssignmentId: 1, drafterId: 12, peerCheckerId: 14 }],
    });
  });
});
