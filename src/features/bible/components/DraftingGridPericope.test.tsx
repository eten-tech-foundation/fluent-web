import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DraftingGridPericope,
  PericopeTargetGroup,
} from '@/features/bible/components/DraftingGridPericope';
import { config } from '@/lib/config';
import { type ProjectItem, type Source, type TargetVerse } from '@/lib/types';

/**
 * The editor chunk is loaded on demand, and what the box shows while it travels is the point of
 * this suite. The mocked module resolves only when the test lets it, which is the slow connection
 * the fallback exists for.
 */
const editorChunk = vi.hoisted(() => {
  let arrive = () => {};
  const onTheWire = new Promise<void>(resolve => {
    arrive = resolve;
  });
  return { onTheWire, deliver: () => arrive() };
});

vi.mock('@/features/bible/components/PericopeRteGroup', async () => {
  await editorChunk.onTheWire;
  return { PericopeRteGroup: () => <div data-testid='pericope-rte-group' /> };
});

const GROUP_VERSES: Source[] = [
  { id: 1, verseNumber: 1, text: 'Source 1' },
  { id: 2, verseNumber: 2, text: 'Source 2' },
  { id: 3, verseNumber: 3, text: 'Source 3' },
];

const projectItem = {
  bookCode: 'GEN',
  chapterAssignmentId: 7,
  chapterNumber: 1,
} as ProjectItem;

const renderGroup = () =>
  render(
    <PericopeTargetGroup
      activeVerseId={1}
      aiSuggestions={{}}
      globalNextUntouchedVerse={null}
      groupIndex={0}
      groupVerses={GROUP_VERSES}
      handleActiveVerseChange={vi.fn()}
      handleKeyDown={vi.fn()}
      handleNextClick={vi.fn(() => Promise.resolve())}
      handleNextPericopeClick={vi.fn(() => Promise.resolve())}
      handleTextChange={vi.fn()}
      isAiActive={false}
      isAiThresholdMet={false}
      isTranslationComplete={false}
      pericopes={[{ pericopeNumber: '1', pericopeTitle: null, verses: [] }]}
      projectItem={projectItem}
      readOnly={false}
      sourceVerses={GROUP_VERSES}
      suggestionStatus='idle'
      textareaRefs={{ current: {} }}
      verses={[{ verseNumber: 1, content: '' }] as TargetVerse[]}
    />
  );

describe('PericopeTargetGroup', () => {
  afterEach(() => {
    config.features.rtePericope = false;
  });

  it('holds the box open while the editor chunk is still loading', async () => {
    config.features.rtePericope = true;

    renderGroup();

    // Blank would read as "this pericope has no surface", which is what the translator sees on a
    // slow connection with nothing in the fallback.
    const loading = screen.getByTestId('pericope-editor-loading');
    expect(loading).toBeInTheDocument();
    // Shaped like the pericope that is coming, so the column does not jump when it arrives.
    expect(loading.children).toHaveLength(GROUP_VERSES.length);

    editorChunk.deliver();

    expect(await screen.findByTestId('pericope-rte-group')).toBeInTheDocument();
    expect(screen.queryByTestId('pericope-editor-loading')).not.toBeInTheDocument();
  });

  it('waits for nothing on the textarea path, which is in the main bundle', () => {
    config.features.rtePericope = false;

    renderGroup();

    expect(screen.queryByTestId('pericope-editor-loading')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Translation for verse 1')).toBeInTheDocument();
  });
});

describe('DraftingGridPericope comments integration (WCC-6 / WCC-8)', () => {
  afterEach(() => {
    config.features.rtePericope = false;
  });

  it('shows pericope open count, per-verse badge, and Add comment button in read-only mode', async () => {
    config.features.rtePericope = false;
    const user = userEvent.setup();
    const onOpenPericopeComments = vi.fn();
    const onOpenPericopeVerseBadge = vi.fn();

    render(
      <DraftingGridPericope
        activeVerseId={1}
        aiSuggestions={{}}
        bibleContentError={false}
        bibleContentLoading={false}
        bibleVerseMap={new Map()}
        commentCountsByVerse={{ '2': 3 }}
        globalNextUntouchedVerse={null}
        handleActiveVerseChange={vi.fn()}
        handleKeyDown={vi.fn()}
        handleNextClick={vi.fn(() => Promise.resolve())}
        handleNextPericopeClick={vi.fn(() => Promise.resolve())}
        handleTextChange={vi.fn()}
        isAiActive={false}
        isAiThresholdMet={false}
        isTranslationComplete={false}
        pericopeOpenCounts={new Map([['1', 5]])}
        pericopes={[
          {
            pericopeNumber: '1',
            pericopeTitle: null,
            verses: [
              { chapterNumber: 1, verseNumber: 1 },
              { chapterNumber: 1, verseNumber: 2 },
              { chapterNumber: 1, verseNumber: 3 },
            ],
          },
        ]}
        projectItem={{ ...projectItem, chapterNumber: 1, bibleName: 'Source' } as ProjectItem}
        readOnly={true}
        selectedPanel={1}
        sourceVerses={GROUP_VERSES}
        suggestionStatus='idle'
        textareaRefs={{ current: {} }}
        verseRefs={{ current: {} }}
        verses={GROUP_VERSES.map(v => ({
          verseNumber: v.verseNumber,
          content: `Draft ${v.verseNumber}`,
        }))}
        onOpenPericopeComments={onOpenPericopeComments}
        onOpenPericopeVerseBadge={onOpenPericopeVerseBadge}
      />
    );

    const pericopeBadge = screen.getByRole('button', { name: 'Comments on 1:1-3' });
    expect(pericopeBadge).toHaveTextContent('5');
    await user.click(pericopeBadge);
    expect(onOpenPericopeComments).toHaveBeenCalledWith('1', 1);

    const verseBadge = screen.getByRole('button', { name: 'Comments on verse 2' });
    expect(verseBadge).toHaveTextContent('3');
    await user.click(verseBadge);
    expect(onOpenPericopeVerseBadge).toHaveBeenCalledWith('1', 1, 2);

    const addBtn = screen.getByTestId('pericope-1-add-comment');
    await user.click(addBtn);
    expect(onOpenPericopeComments).toHaveBeenCalledWith('1', 1, { focusComposer: true });
  });
});
