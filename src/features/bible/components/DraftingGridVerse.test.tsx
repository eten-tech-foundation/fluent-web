import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  DraftingGridVerse,
  type OpenVerseCommentsOptions,
} from '@/features/bible/components/DraftingGridVerse';
import type { PericopeBadgeInfo } from '@/features/comments/comments.types';
import { type Source, type TargetVerse } from '@/lib/types';

const SOURCE_VERSES: Source[] = [
  { id: 101, verseNumber: 38, text: 'Source verse 38' },
  { id: 102, verseNumber: 39, text: 'Source verse 39' },
];

const TARGET_VERSES: TargetVerse[] = [
  { verseNumber: 38, content: 'Draft 38' },
  { verseNumber: 39, content: 'Draft 39' },
];

const renderVerseGrid = ({
  readOnly = false,
  commentCountsByVerse,
  pericopeStartComments,
  onOpenVerseComments = vi.fn(),
}: {
  readOnly?: boolean;
  commentCountsByVerse?: Partial<Record<string, number>>;
  pericopeStartComments?: Map<number, PericopeBadgeInfo>;
  onOpenVerseComments?: (verseNumber: number, options?: OpenVerseCommentsOptions) => void;
} = {}) =>
  render(
    <DraftingGridVerse
      activeVerseId={38}
      aiSuggestions={{}}
      bibleContentError={false}
      bibleContentLoading={false}
      bibleVerseMap={new Map()}
      commentCountsByVerse={commentCountsByVerse}
      effectiveRevealedVerses={new Set([38])}
      getPericopeStyle={(_verseNumber, isActive, base) =>
        `${base} ${isActive ? 'border-primary' : ''}`
      }
      handleActiveVerseChange={vi.fn()}
      handleKeyDown={vi.fn()}
      handleTextChange={vi.fn()}
      isAiActive={false}
      isAiThresholdMet={false}
      pericopeStartComments={pericopeStartComments}
      readOnly={readOnly}
      selectedPanel={1}
      sourceVerses={SOURCE_VERSES}
      suggestionStatus='idle'
      textareaRefs={{ current: {} }}
      verseRefs={{ current: {} }}
      verses={TARGET_VERSES}
      onLayoutChange={vi.fn()}
      onOpenVerseComments={onOpenVerseComments}
    />
  );

describe('DraftingGridVerse comments integration (WCC-5 / WCC-8)', () => {
  it('shows feedback without revealing an inactive draft field', () => {
    renderVerseGrid({ commentCountsByVerse: { '39': 1 } });
    expect(screen.getByRole('button', { name: 'Comments on verse 39' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Translation for verse 39')).not.toBeInTheDocument();
  });

  it('renders verse comment indicator with open count only when > 0 and opens verse comments on click', async () => {
    const user = userEvent.setup();
    const onOpenVerseComments = vi.fn();

    renderVerseGrid({
      commentCountsByVerse: { '38': 2, '39': 0 },
      onOpenVerseComments,
    });

    const badge38 = screen.getByRole('button', { name: 'Comments on verse 38' });
    const draftCard = screen.getByLabelText('Translation for verse 38').closest('.border-2');
    expect(draftCard).toContainElement(badge38);
    expect(draftCard).toContainElement(screen.getByTestId('verse-38-add-comment'));
    expect(badge38).toHaveTextContent('2');
    expect(screen.queryByRole('button', { name: /Comments on verse 39/ })).not.toBeInTheDocument();

    await user.click(badge38);
    expect(onOpenVerseComments).toHaveBeenCalledWith(38, { focusComposer: false });
  });

  it('shows Add comment control for every role including readOnly observers and focuses composer on click', async () => {
    const user = userEvent.setup();
    const onOpenVerseComments = vi.fn();

    renderVerseGrid({
      readOnly: true,
      commentCountsByVerse: { '39': 1 },
      onOpenVerseComments,
    });

    expect(screen.getByRole('button', { name: 'Comments on verse 39' })).toHaveTextContent('1');

    const addBtn38 = screen.getByTestId('verse-38-add-comment');
    expect(addBtn38).toHaveAttribute('aria-label', 'Add comment');
    expect(screen.getByText('Draft 38').closest('.border-2')).toContainElement(addBtn38);

    await user.click(addBtn38);
    expect(onOpenVerseComments).toHaveBeenCalledWith(38, { focusComposer: true });
  });

  it('renders distinct pericope comment indicator on the first verse of a pericope', async () => {
    const user = userEvent.setup();
    const onOpenVerseComments = vi.fn();
    const pericopeStartComments = new Map<number, PericopeBadgeInfo>([
      [
        38,
        {
          pericopeNumber: 'p38',
          count: 3,
          tooltip: 'Comments on Luke 4:38-44',
        },
      ],
    ]);

    renderVerseGrid({
      commentCountsByVerse: { '38': 1 },
      pericopeStartComments,
      onOpenVerseComments,
    });

    const pericopeBadge = screen.getByRole('button', { name: 'Comments on Luke 4:38-44' });
    expect(pericopeBadge).toHaveTextContent('3');
    expect(screen.getByRole('button', { name: 'Comments on verse 38' })).toHaveTextContent('1');

    await user.click(pericopeBadge);
    expect(onOpenVerseComments).toHaveBeenCalledWith(38, {
      focusComposer: false,
      targetPericopeNumber: 'p38',
    });
  });
});
