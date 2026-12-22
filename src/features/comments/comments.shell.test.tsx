import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { DraftingHeader } from '@/features/bible/components/DraftingHeader';
import { LeftPanel } from '@/features/checks/components/LeftPanel';
import { CommentIndicatorBadge } from '@/features/comments/components/CommentIndicatorBadge';
import { type ProjectItem } from '@/lib/types';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('@/features/projects/hooks/useProjectWorkflow', () => ({
  useProjectWorkflow: () => ({
    workflowConfig: [],
    getStageLabel: (id: string) => id,
  }),
}));

describe('LeftPanel Comments tab & badge (WCC-1)', () => {
  it('places Comments after Resources and Checks and formats count badge (0 hidden, 2-digit pill, 99+ cap)', () => {
    const baseProps = {
      activeFindingsCount: 0,
      activeTab: 'resources' as const,
      checksContent: <div>Checks body</div>,
      commentsContent: <div>Comments body</div>,
      resourcesContent: <div>Resources body</div>,
      showChecksTab: true,
      onTabChange: vi.fn(),
    };

    const { rerender } = render(<LeftPanel {...baseProps} openThreadCount={0} />);

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map(t => t.textContent.trim())).toEqual(['Resources', 'Checks', 'Comments']);
    const commentsTab = screen.getByRole('tab', { name: 'Comments' });
    expect(commentsTab.querySelector('[aria-hidden="true"]')).toBeNull();

    rerender(<LeftPanel {...baseProps} openThreadCount={4} />);
    expect(screen.getByRole('tab', { name: /Comments/ })).toHaveTextContent('Comments4');

    rerender(<LeftPanel {...baseProps} openThreadCount={15} />);
    expect(screen.getByRole('tab', { name: /Comments/ })).toHaveTextContent('Comments15');

    for (const [count, label] of [
      [99, '99'],
      [100, '99+'],
      [120, '99+'],
    ] as const) {
      rerender(<LeftPanel {...baseProps} openThreadCount={count} />);
      expect(screen.getByTestId('comments-open-count-badge').textContent).toBe(label);
    }
  });

  it.each(['verse', 'pericope'] as const)(
    'caps %s indicators at 99+ while retaining the count',
    variant => {
      const { rerender } = render(<CommentIndicatorBadge count={99} variant={variant} />);
      expect(screen.getByRole('button').textContent).toBe('99');
      rerender(<CommentIndicatorBadge count={100} variant={variant} />);
      expect(screen.getByRole('button', { name: '100 open comments' }).textContent).toBe('99+');
    }
  );
});

describe('DraftingHeader read-only panel toggle (WCC-1 / WCC-3)', () => {
  it('keeps the panel toggle button visible and interactive when readOnly is true', async () => {
    const user = userEvent.setup();
    const onToggleResources = vi.fn();

    render(
      <DraftingHeader
        buttonText={undefined}
        hasAnyError={false}
        isAnythingSaving={false}
        isComplete={false}
        isDraft={false}
        isTranslationComplete={true}
        progressPercentage={100}
        projectItem={
          {
            book: 'Luke',
            chapterNumber: 4,
            chapterStatus: 'community_check',
            projectId: 1,
            bookId: 42,
          } as ProjectItem
        }
        readOnly={true}
        showResources={false}
        onBack={vi.fn()}
        onSubmit={vi.fn(async () => {})}
        onToggleResources={onToggleResources}
      />
    );

    const toggleBtn = screen.getByRole('button', { pressed: false });
    await user.click(toggleBtn);
    expect(onToggleResources).toHaveBeenCalledTimes(1);
  });
});
