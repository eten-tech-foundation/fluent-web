import { onlineManager } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ManageMilestoneBooksDialog } from '@/features/projects/components/ManageMilestoneBooksDialog';
import { type BookDetails } from '@/features/projects/hooks/useBookDetails';
import { config } from '@/lib/config';
import { server } from '@/test/msw/server';
import { act, renderWithProviders, screen, waitFor } from '@/test/render';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? [key, ...Object.values(values)].join(' ') : key,
  }),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const book = (bookId: number, bookCode: string, bookName: string): BookDetails => ({
  bookId,
  bookCode,
  bookName,
  runningHeader: null,
  bookTitle: null,
  tocLongName: null,
  tocShortName: null,
  tocAbbreviation: null,
});

const milestoneUrl = `${config.api.url}/projects/1/milestones/7`;

/** Milestone 7 holds Genesis and Exodus; milestone 8 is where a move can send them. */
function mockApi(patch: () => Response = () => HttpResponse.json({ id: 7 })) {
  const patches: unknown[] = [];
  server.use(
    http.get(`${config.api.url}/project-units/7/book-details`, () =>
      HttpResponse.json([book(1, 'GEN', 'Genesis'), book(2, 'EXO', 'Exodus')])
    ),
    http.get(`${config.api.url}/bible-books/bible/3`, () => HttpResponse.json([])),
    http.get(`${config.api.url}/projects/1/milestones`, () =>
      HttpResponse.json([
        { id: 7, name: 'Genesis and Exodus', bookIds: [1, 2] },
        { id: 8, name: 'Later books', bookIds: [] },
      ])
    ),
    http.patch(milestoneUrl, async ({ request }) => {
      patches.push(await request.json());
      return patch();
    })
  );
  return patches;
}

function renderDialog() {
  return renderWithProviders(
    <ManageMilestoneBooksDialog
      isOpen
      milestoneId={7}
      projectId={1}
      sourceBibleId={3}
      onClose={vi.fn()}
    />
  );
}

/** Each row has its own Move button, in list order: Genesis, then Exodus. */
const moveButton = (index: number) => screen.getAllByRole('button', { name: 'move' })[index];

describe('ManageMilestoneBooksDialog with no answer from the network (#542)', () => {
  let restoreOnLine = () => {};
  const goOffline = () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    restoreOnLine = () => onLine.mockRestore();
    onlineManager.setOnline(false);
  };
  const comeBackOnline = () => {
    restoreOnLine();
    restoreOnLine = () => {};
    onlineManager.setOnline(true);
  };
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => act(comeBackOnline));

  it('says there is no internet rather than no books when it opens offline, and lists them once back', async () => {
    mockApi();
    goOffline();
    renderDialog();

    expect(await screen.findByText('errorNoInternet')).toBeInTheDocument();
    expect(screen.queryByText('noBooksInMilestone')).not.toBeInTheDocument();

    act(comeBackOnline);

    expect(await screen.findByText('Exodus')).toBeInTheDocument();
    expect(screen.queryByText('errorNoInternet')).not.toBeInTheDocument();
  });

  it('says the server is out of reach when the book list gets no answer', async () => {
    mockApi();
    server.use(
      http.get(`${config.api.url}/project-units/7/book-details`, () => HttpResponse.error())
    );
    renderDialog();

    expect(await screen.findByText('errorServerUnreachable')).toBeInTheDocument();
    expect(screen.queryByText('noBooksInMilestone')).not.toBeInTheDocument();
  });

  it('says there is no internet when a move fails offline, instead of spinning until the connection is back', async () => {
    const patches = mockApi(() => HttpResponse.error());
    const { user } = renderDialog();
    await screen.findByText('Exodus');

    goOffline();
    await user.click(moveButton(1));
    await user.click(await screen.findByRole('menuitem', { name: 'Later books' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('milestoneBookMoveFailed Exodus', {
        description: 'errorNoInternet',
      })
    );
    expect(moveButton(1)).toBeEnabled();
    expect(screen.getByText('Exodus')).toBeInTheDocument();

    // The failed move is not held and sent later on its own.
    act(comeBackOnline);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(patches).toEqual([{ moveBooks: [{ bookId: 2, targetMilestoneId: 8 }] }]);
  });

  it('says there is no internet when a removal fails offline, and keeps the book', async () => {
    mockApi(() => HttpResponse.error());
    const { user } = renderDialog();
    await screen.findByText('Exodus');

    goOffline();
    await user.click(screen.getByRole('button', { name: 'milestoneRemoveBookAriaLabel Exodus' }));
    await user.click(await screen.findByRole('button', { name: 'remove' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('milestoneBookRemoveFailed Exodus', {
        description: 'errorNoInternet',
      })
    );
    expect(screen.getByText('Exodus')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'milestoneRemoveBookAriaLabel Exodus' })
    ).toBeEnabled();
  });

  it('says the server is out of reach when a move gets no answer while online', async () => {
    mockApi(() => HttpResponse.error());
    const { user } = renderDialog();
    await screen.findByText('Exodus');

    await user.click(moveButton(1));
    await user.click(await screen.findByRole('menuitem', { name: 'Later books' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('milestoneBookMoveFailed Exodus', {
        description: 'errorServerUnreachable',
      })
    );
  });
});

describe('ManageMilestoneBooksDialog when the server answers', () => {
  beforeEach(() => vi.clearAllMocks());

  it('moves a book', async () => {
    const patches = mockApi();
    const { user } = renderDialog();
    await screen.findByText('Exodus');

    await user.click(moveButton(1));
    await user.click(await screen.findByRole('menuitem', { name: 'Later books' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('milestoneBookMoved Exodus'));
    expect(toast.error).not.toHaveBeenCalled();
    expect(patches).toEqual([{ moveBooks: [{ bookId: 2, targetMilestoneId: 8 }] }]);
  });

  it('keeps the plain failure toast when the server answers with an error', async () => {
    mockApi(() => HttpResponse.json({ message: 'boom' }, { status: 500 }));
    const { user } = renderDialog();
    await screen.findByText('Exodus');

    await user.click(moveButton(1));
    await user.click(await screen.findByRole('menuitem', { name: 'Later books' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith('milestoneBookMoveFailed Exodus');
  });
});
