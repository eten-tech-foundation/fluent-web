import { onlineManager } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExportProjectDialog } from '@/features/projects/components/ExportProjectDialog';
import { config } from '@/lib/config';
import { server } from '@/test/msw/server';
import { act, renderWithProviders, screen } from '@/test/render';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const exportUrl = `${config.api.url}/project-units/7/usfm`;

const books = [
  { bookId: 1, engDisplayName: 'Genesis', code: 'GEN', completedChapters: 0, totalChapters: 50 },
];

function renderDialog() {
  return renderWithProviders(
    <ExportProjectDialog
      isOpen
      books={books}
      projectName='Demo'
      projectUnitId={7}
      onClose={vi.fn()}
    />
  );
}

const exportButton = () => screen.getByRole('button', { name: 'Export' });

describe('ExportProjectDialog when the export fails (#542)', () => {
  // The browser and React Query both lose the connection, as on a real disconnect.
  let restoreOnLine = () => {};
  const goOffline = () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    restoreOnLine = () => onLine.mockRestore();
    onlineManager.setOnline(false);
  };
  afterEach(() =>
    act(() => {
      restoreOnLine();
      restoreOnLine = () => {};
      onlineManager.setOnline(true);
    })
  );

  it('says there is no internet when it fails offline, instead of waiting or the browser error', async () => {
    server.use(http.post(exportUrl, () => HttpResponse.error()));
    const { user } = renderDialog();
    goOffline();

    await user.click(exportButton());

    expect(await screen.findByText('errorNoInternet')).toBeInTheDocument();
    expect(screen.queryByText(/fetch/i)).not.toBeInTheDocument();
    expect(exportButton()).toBeEnabled();
  });

  it('says the server is out of reach when the request gets no answer while online', async () => {
    server.use(http.post(exportUrl, () => HttpResponse.error()));
    const { user } = renderDialog();

    await user.click(exportButton());

    expect(await screen.findByText('errorServerUnreachable')).toBeInTheDocument();
    expect(exportButton()).toBeEnabled();
  });

  it('still shows the message the server sends with an error', async () => {
    server.use(
      http.post(exportUrl, () => HttpResponse.json({ message: 'Export broke' }, { status: 500 }))
    );
    const { user } = renderDialog();

    await user.click(exportButton());

    expect(await screen.findByText('Export broke')).toBeInTheDocument();
  });
});
