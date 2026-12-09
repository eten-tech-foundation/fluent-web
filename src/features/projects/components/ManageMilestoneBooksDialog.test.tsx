import { useState } from 'react';

import { describe, expect, it, vi } from 'vitest';

import { ManageMilestoneBooksDialog } from '@/features/projects/components/ManageMilestoneBooksDialog';
import { renderWithProviders, screen, waitFor } from '@/test/render';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/features/projects/hooks/useBookDetails', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/projects/hooks/useBookDetails')>()),
  useBookDetails: () => ({ data: [], isLoading: false }),
}));

vi.mock('@/features/projects/hooks/useBibleBooks', () => ({
  useBibleBooks: () => ({ data: [] }),
}));

vi.mock('@/features/projects/hooks/useMilestones', () => ({
  useGetMilestones: () => ({ data: [] }),
  useUpdateMilestone: () => ({ mutateAsync: vi.fn() }),
}));

/** The real dialog, opened from state the way MilestoneDetailWrapper opens it (#542). */
function OpenedFromCode({ onCloseAutoFocus }: { onCloseAutoFocus: (event: Event) => void }) {
  const [isOpen, setIsOpen] = useState(true);
  return (
    <ManageMilestoneBooksDialog
      isOpen={isOpen}
      milestoneId={7}
      projectId={1}
      sourceBibleId={3}
      onClose={() => setIsOpen(false)}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  );
}

describe('ManageMilestoneBooksDialog focus (#542)', () => {
  it('hands its onCloseAutoFocus to the dialog, so the caller decides where focus goes on close', async () => {
    const onCloseAutoFocus = vi.fn();
    const { user } = renderWithProviders(<OpenedFromCode onCloseAutoFocus={onCloseAutoFocus} />);

    await screen.findByRole('dialog', { name: 'manageBooks' });
    expect(onCloseAutoFocus).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onCloseAutoFocus).toHaveBeenCalledTimes(1);
  });
});
