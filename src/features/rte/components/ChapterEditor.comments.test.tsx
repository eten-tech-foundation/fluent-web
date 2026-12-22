import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { PericopeBadgeInfo } from '@/features/comments/comments.types';
import { ChapterEditor } from '@/features/rte/components/ChapterEditor';

beforeAll(() => {
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(
    () =>
      [
        { left: 10, top: 10, right: 120, bottom: 28, width: 110, height: 18 },
      ] as unknown as DOMRectList
  );
});

vi.mock('@eten-tech-foundation/platform-editor', () => ({
  Editorial: vi.fn(({ defaultUsj }: { defaultUsj?: unknown }) => (
    <div className='editor-input' data-usj={JSON.stringify(defaultUsj)}>
      <p>
        <span data-marker='v' data-number='1'>
          1
        </span>
        First verse text{' '}
        <span data-marker='v' data-number='2'>
          2
        </span>
        Second verse text
      </p>
    </div>
  )),
}));

describe('ChapterEditor comments integration (WCC-7)', () => {
  it('renders verse and pericope comment badges, lets read-only clicks select a verse, and exposes Add comment on the active outline', async () => {
    const user = userEvent.setup();
    const onActiveVerseChange = vi.fn();
    const onOpenVerseComments = vi.fn();

    render(
      <ChapterEditor
        bookCode='LUK'
        chapterNumber={4}
        commentCountsByVerse={{ '2': 4 }}
        contentKey='luk-4-ro'
        pericopeStartComments={
          new Map<number, PericopeBadgeInfo>([
            [
              1,
              {
                pericopeNumber: 'p1',
                count: 2,
                tooltip: 'Comments on Luke 4:1-2',
              },
            ],
          ])
        }
        readOnly={true}
        targetLanguage='Target'
        verses={[
          { verseNumber: 1, text: 'First verse text', markers: null },
          { verseNumber: 2, text: 'Second verse text', markers: null },
        ]}
        onActiveVerseChange={onActiveVerseChange}
        onOpenVerseComments={onOpenVerseComments}
        onVersesChange={vi.fn()}
      />
    );

    const pericopeBadge = await screen.findByRole('button', { name: 'Comments on Luke 4:1-2' });
    expect(pericopeBadge).toHaveTextContent('2');
    const scripture = document.querySelector('.editor-input');
    expect(scripture?.querySelector('button')).toBeNull();
    const originalText = scripture?.textContent;
    expect(
      scripture
        ?.querySelector<HTMLElement>('[data-number="1"]')
        ?.style.getPropertyValue('--comment-badge-space')
    ).toMatch(/px$/);
    await user.click(pericopeBadge);
    expect(onOpenVerseComments).toHaveBeenCalledWith(1, { targetPericopeNumber: 'p1' });
    expect(onActiveVerseChange).toHaveBeenCalledWith(1);
    await waitFor(() =>
      expect(screen.getByTestId('chapter-active-verse-add-comment')).toBeInTheDocument()
    );

    const verse2Badge = await screen.findByRole('button', { name: 'Comments on verse 2' });
    expect(verse2Badge).toHaveTextContent('4');
    await user.click(verse2Badge);
    expect(onOpenVerseComments).toHaveBeenCalledWith(2);
    expect(onActiveVerseChange).toHaveBeenCalledWith(2);

    // Clicking a verse in read-only mode sets active verse and reveals outline + Add comment
    const verse1Marker = document.querySelector('[data-marker="v"][data-number="1"]')!;
    act(() => {
      fireEvent.click(verse1Marker);
    });
    expect(onActiveVerseChange).toHaveBeenCalledWith(1);

    await waitFor(() =>
      expect(screen.getByTestId('chapter-active-verse-add-comment')).toBeInTheDocument()
    );
    await user.click(screen.getByTestId('chapter-active-verse-add-comment'));
    expect(onOpenVerseComments).toHaveBeenCalledWith(1, { focusComposer: true });
    expect(scripture?.textContent).toBe(originalText);
    expect(scripture?.querySelector('button')).toBeNull();
  });

  it('tracks clicked verse badge in writable ChapterEditor without reverting to old selection', async () => {
    const user = userEvent.setup();
    const onActiveVerseChange = vi.fn();
    const onOpenVerseComments = vi.fn();

    render(
      <ChapterEditor
        bookCode='LUK'
        chapterNumber={4}
        commentCountsByVerse={{ '2': 1 }}
        contentKey='luk-4-rw'
        externalVerseSelection={{ verseNumber: 2, seq: 1 }}
        readOnly={false}
        targetLanguage='Target'
        verses={[
          { verseNumber: 1, text: 'First verse text', markers: null },
          { verseNumber: 2, text: 'Second verse text', markers: null },
        ]}
        onActiveVerseChange={onActiveVerseChange}
        onOpenVerseComments={onOpenVerseComments}
        onVersesChange={vi.fn()}
      />
    );

    expect(onActiveVerseChange).toHaveBeenCalledWith(2);
    const verse2Badge = await screen.findByRole('button', { name: 'Comments on verse 2' });
    await user.click(verse2Badge);
    expect(onOpenVerseComments).toHaveBeenCalledWith(2);
  });
});
