import { useState } from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand';

import type {
  ChapterCommentsResponse,
  CommentChapterFilter,
  CommentItem as CommentItemType,
  CommentScope,
  CommentThread,
  ComposerTargetSelection,
} from '@/features/comments/comments.types';
import { CommentItem } from '@/features/comments/components/CommentItem';
import { CommentsPanel } from '@/features/comments/components/CommentsPanel';
import {
  formatCommentTimestamp,
  formatFullCommentDateTime,
  formatPericopeRange,
} from '@/features/comments/lib/format-comment';
import { PlaybackRegistryProvider } from '@/features/tts';
import { config } from '@/lib/config';
import type { DisplayMode } from '@/store/store';
import { server } from '@/test/msw/server';

beforeAll(() => {
  if (typeof HTMLElement.prototype.hasPointerCapture !== 'function') {
    HTMLElement.prototype.hasPointerCapture = () => false;
  }
  if (typeof HTMLElement.prototype.setPointerCapture !== 'function') {
    HTMLElement.prototype.setPointerCapture = () => {};
  }
  if (typeof HTMLElement.prototype.releasePointerCapture !== 'function') {
    HTMLElement.prototype.releasePointerCapture = () => {};
  }
  if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
    HTMLElement.prototype.scrollIntoView = () => {};
  }
});

function makeComment(overrides: Partial<CommentItemType> = {}): CommentItemType {
  return {
    id: 1,
    threadId: 10,
    isTopLevel: true,
    author: {
      id: 11,
      displayName: 'Translator One',
      role: 'translator',
      roleLabel: 'Translator',
    },
    mediaType: 'text',
    body: 'First comment body',
    audio: null,
    createdAt: '2026-06-15T11:55:00.000Z',
    canDelete: false,
    deleteDisabledReason: null,
    ...overrides,
  };
}

function makeThread(overrides: Partial<CommentThread> = {}): CommentThread {
  return {
    id: 10,
    projectUnitId: 50,
    chapterAssignmentId: 1,
    workflowStage: 'community_check',
    targetType: 'verse',
    bibleTextId: 100,
    bookId: 42,
    bookName: 'Luke',
    bookCode: 'LUK',
    pericopeNumber: null,
    startChapterNumber: 4,
    startVerseNumber: 3,
    endChapterNumber: 4,
    endVerseNumber: 3,
    status: 'open',
    resolvedAt: null,
    resolvedBy: null,
    createdAt: '2026-06-15T11:55:00.000Z',
    isReadOnly: false,
    startedInChapterNumber: null,
    startedInBookName: null,
    canReply: true,
    canResolve: true,
    canReopen: false,
    canDeleteThread: true,
    topLevelComment: makeComment(),
    replies: [],
    ...overrides,
  };
}

function makeChapterCommentsResponse(
  overrides: Partial<ChapterCommentsResponse> = {}
): ChapterCommentsResponse {
  return {
    chapterAssignmentId: 1,
    projectUnitId: 50,
    bookId: 42,
    bookName: 'Luke',
    bookCode: 'LUK',
    chapterNumber: 4,
    currentStage: { id: 'community_check', label: 'Community Check' },
    selectedStage: { id: 'community_check', label: 'Community Check', isCurrent: true },
    canComment: true,
    openThreadCount: 1,
    stages: [
      {
        id: 'community_check',
        label: 'Community Check',
        position: 2,
        isCurrent: true,
        threadCount: 1,
        openThreadCount: 1,
      },
      {
        id: 'peer_check',
        label: 'Peer Check',
        position: 1,
        isCurrent: false,
        threadCount: 2,
        openThreadCount: 0,
      },
    ],
    threads: [],
    adjacentThreads: [],
    chapterCommentability: { '4': true },
    ...overrides,
  };
}

function PanelHarness({
  hidden = false,
  data,
  displayMode = 'verse',
  activeVerseNumber = 3,
  currentChapterNumber = 4,
  activePericope = null,
  currentUserId = 11,
  initialScope = 'verse',
  initialTarget = null,
  onSelectThreadFromChapter = vi.fn(),
  focusedThreadId = null,
  onRefresh,
}: {
  hidden?: boolean;
  data?: ChapterCommentsResponse;
  displayMode?: DisplayMode;
  activeVerseNumber?: number;
  currentChapterNumber?: number;
  activePericope?: {
    pericopeNumber: string;
    verses: Array<{ chapterNumber: number; verseNumber: number }>;
  } | null;
  currentUserId?: number;
  initialScope?: CommentScope;
  initialTarget?: ComposerTargetSelection;
  focusedThreadId?: number | null;
  onRefresh?: () => void;
  onSelectThreadFromChapter?: (thread: CommentThread) => void;
}) {
  const [selectedStage, setSelectedStage] = useState<string | undefined>(data?.selectedStage.id);
  const [scope, setScope] = useState<CommentScope>(initialScope);
  const [filter, setFilter] = useState<CommentChapterFilter>({ status: 'open', mine: false });
  const [draftStore] = useState(() => createStore<string>(() => ''));
  const [target, setTarget] = useState<ComposerTargetSelection>(initialTarget);

  if (hidden) return null;
  return (
    <CommentsPanel
      activePericope={activePericope}
      activeVerseNumber={activeVerseNumber}
      bookName='Luke'
      chapterAssignmentId={1}
      chapterFilter={filter}
      composerTarget={target}
      currentChapterNumber={currentChapterNumber}
      currentUserId={currentUserId}
      data={data}
      displayMode={displayMode}
      draftStore={draftStore}
      focusedThreadId={focusedThreadId}
      isError={false}
      isLoading={false}
      scope={scope}
      selectedStage={selectedStage}
      onChangeChapterFilter={setFilter}
      onChangeComposerTarget={setTarget}
      onChangeScope={setScope}
      onChangeStage={setSelectedStage}
      onRefresh={onRefresh}
      onSelectThreadFromChapter={onSelectThreadFromChapter}
    />
  );
}

function renderWithQuery(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('formatCommentTimestamp and formatPericopeRange (WCC-1 / WCC-8)', () => {
  it('formats relative times up to 7 days and switches to short date after 7 days', () => {
    const now = new Date('2026-11-10T12:00:00.000Z');
    expect(formatCommentTimestamp('2026-11-10T11:55:00.000Z', now)).toBe('5m ago');
    expect(formatCommentTimestamp('2026-11-10T10:00:00.000Z', now)).toBe('2h ago');
    expect(formatCommentTimestamp('2026-11-09T15:00:00.000Z', now)).toBe('Yesterday');
    expect(formatCommentTimestamp('2026-11-03T12:00:00.000Z', now)).toBe('7d ago');
    expect(formatCommentTimestamp('2026-11-03T11:59:59.000Z', now)).toBe('Nov 3');
    expect(formatCommentTimestamp('2026-10-28T12:00:00.000Z', now)).toBe('Oct 28');
  });

  it('formats single-chapter and cross-chapter pericope ranges cleanly', () => {
    expect(
      formatPericopeRange({
        bookName: 'Luke',
        startChapterNumber: 4,
        startVerseNumber: 38,
        endChapterNumber: 4,
        endVerseNumber: 44,
      })
    ).toBe('Luke 4:38-44');
    expect(
      formatPericopeRange({
        bookName: 'Luke',
        startChapterNumber: 4,
        startVerseNumber: 38,
        endChapterNumber: 5,
        endVerseNumber: 11,
      })
    ).toBe('Luke 4:38-5:11');
  });
});

describe('CommentItem display behavior (WCC-1)', () => {
  it('collapses comments over 5 explicit lines with Show more and Show less toggles', async () => {
    const user = userEvent.setup();
    const sixLines = 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6';
    renderWithQuery(<CommentItem comment={makeComment({ body: sixLines })} />);

    expect(screen.queryByText(/Line 6/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText(/Line 6/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show less' }));
    expect(screen.queryByText(/Line 6/)).not.toBeInTheDocument();
  });

  it('shows the full timestamp in the viewer’s timezone on hover', async () => {
    const user = userEvent.setup();
    const createdAt = '2026-10-28T21:30:00Z';
    renderWithQuery(<CommentItem comment={makeComment({ createdAt })} />);
    const timestamp = screen.getByRole('time');
    await user.hover(timestamp);
    const tooltip = await screen.findByRole('tooltip');
    const local = new Date(createdAt);
    expect(tooltip).toHaveTextContent(formatFullCommentDateTime(createdAt));
    expect(tooltip.textContent).toContain(
      local.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    );
    expect(tooltip.textContent).toContain('GMT');
  });

  it('updates relative times for both roots and replies without reopening Comments', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 9, 28, 12));
      const thread = makeThread({
        topLevelComment: makeComment({
          createdAt: new Date(Date.now() - 4 * 60_000).toISOString(),
        }),
        replies: [makeComment({ id: 2, isTopLevel: false, createdAt: new Date().toISOString() })],
      });
      renderWithQuery(<PanelHarness data={makeChapterCommentsResponse({ threads: [thread] })} />);
      expect(screen.getByText('4m ago')).toBeVisible();
      expect(screen.getByText('Just now')).toBeVisible();
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.getByText('5m ago')).toBeVisible();
      expect(screen.getByText('1m ago')).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it('plays, seeks, pauses and resets an audio comment using the verse player', async () => {
    const user = userEvent.setup();
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    try {
      const { container, unmount } = renderWithQuery(
        <PlaybackRegistryProvider>
          <CommentItem
            comment={makeComment({
              mediaType: 'audio',
              body: null,
              audio: {
                contentType: 'audio/mp4',
                sizeBytes: 1234,
                durationSeconds: 18,
                downloadUrl: 'https://cdn.test.local/audio.m4a',
              },
            })}
          />
        </PlaybackRegistryProvider>
      );

      const audio = container.querySelector('audio')!;
      expect(audio).toHaveAttribute('src', 'https://cdn.test.local/audio.m4a');
      expect(screen.getByText('0:18')).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Play' }));
      expect(play).toHaveBeenCalledOnce();
      const slider = screen.getByRole('slider');
      fireEvent.keyDown(slider, { key: 'ArrowRight' });
      expect(audio.currentTime).toBe(1);
      fireEvent.timeUpdate(audio);
      expect(slider).toHaveAttribute('aria-valuenow', '6');
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      expect(pause).toHaveBeenCalledOnce();
      await user.click(screen.getByRole('button', { name: 'Play' }));
      fireEvent.ended(audio);
      expect(audio.currentTime).toBe(0);
      expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
      unmount();
    } finally {
      play.mockRestore();
      pause.mockRestore();
    }
  });

  it('shows an unavailable message for audio without a download URL', () => {
    renderWithQuery(
      <CommentItem comment={makeComment({ mediaType: 'audio', audio: null, body: null })} />
    );
    expect(screen.getByText('Audio comment unavailable')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
  });
});

describe('CommentsPanel stage scoping, composer, replies, resolve, and delete (WCC-1/2/3)', () => {
  it('renders empty state when active verse has no threads in current stage', () => {
    renderWithQuery(<PanelHarness data={makeChapterCommentsResponse()} />);
    expect(screen.getByRole('heading', { name: 'Luke 4:3' })).toBeInTheDocument();
    expect(screen.getByText('No comments on this verse yet.')).toBeInTheDocument();
  });

  it.each(['draft', 'complete'])(
    'keeps existing threads readable without a composer or Reply in %s',
    stage => {
      const currentStage = { id: stage, label: stage };
      const data = makeChapterCommentsResponse({
        currentStage,
        selectedStage: { ...currentStage, isCurrent: true },
        stages: [
          { ...currentStage, position: 1, isCurrent: true, threadCount: 1, openThreadCount: 1 },
        ],
        canComment: false,
        chapterCommentability: { '4': false },
        threads: [makeThread({ workflowStage: stage, isReadOnly: true, canReply: false })],
      });
      renderWithQuery(<PanelHarness data={data} />);
      expect(screen.getByText('First comment body')).toBeVisible();
      expect(screen.queryByPlaceholderText('Add a comment…')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reply' })).not.toBeInTheDocument();
    }
  );

  it('shows read-only banner, Left open badge, and hides composer/actions for earlier stage', () => {
    const pastThread = makeThread({
      id: 99,
      workflowStage: 'peer_check',
      status: 'left_open',
      isReadOnly: true,
      canReply: false,
      canResolve: false,
      canReopen: false,
      canDeleteThread: false,
      topLevelComment: makeComment({
        author: {
          id: 12,
          displayName: 'Peer Checker One',
          role: 'peer_checker',
          roleLabel: 'Peer Checker',
        },
        body: 'Needs review from peer check',
      }),
    });

    const data = makeChapterCommentsResponse({
      selectedStage: { id: 'peer_check', label: 'Peer Check', isCurrent: false },
      threads: [pastThread],
    });

    renderWithQuery(<PanelHarness data={data} />);

    expect(screen.getByText('Comments from Peer Check are read-only.')).toBeInTheDocument();
    expect(screen.getByText('Left open')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Add a comment…')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reply' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Comment actions' })).not.toBeInTheDocument();
  });

  it('prevents duplicate posts and clears the saved draft after reopening the panel', async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const response = new Promise<void>(resolve => {
      finish = resolve;
    });
    server.use(
      http.post(`${config.api.url}/chapter-assignments/1/comments`, async () => {
        await response;
        return HttpResponse.json(makeThread());
      })
    );
    const client = new QueryClient();
    const data = makeChapterCommentsResponse({});
    const panel = (hidden: boolean) => (
      <QueryClientProvider client={client}>
        <PanelHarness data={data} hidden={hidden} />
      </QueryClientProvider>
    );
    const view = render(panel(false));
    await user.type(screen.getByPlaceholderText('Add a comment…'), 'Post once');
    await user.click(screen.getByRole('button', { name: 'Comment' }));
    view.rerender(panel(true));
    view.rerender(panel(false));
    expect(screen.getByRole('button', { name: 'Comment' })).toBeDisabled();
    expect(screen.getByPlaceholderText('Add a comment…')).toHaveValue('Post once');
    view.rerender(panel(true));
    finish();
    await waitFor(() => expect(client.isMutating()).toBe(0));
    view.rerender(panel(false));
    expect(screen.getByPlaceholderText('Add a comment…')).toHaveValue('');
  });

  it('retains drafts when posting fails, refreshes a thread on opening Reply, and allows retry', async () => {
    const user = userEvent.setup();
    const refresh = vi.fn();
    const post = vi.fn();
    const reply = vi.fn();
    server.use(
      http.post(`${config.api.url}/chapter-assignments/1/comments`, () => {
        post();
        return HttpResponse.json({ message: 'Retry later' }, { status: 409 });
      }),
      http.post(`${config.api.url}/comments/threads/10/replies`, () => {
        reply();
        return HttpResponse.json({ message: 'Retry later' }, { status: 409 });
      })
    );
    renderWithQuery(
      <PanelHarness
        data={makeChapterCommentsResponse({ threads: [makeThread()] })}
        onRefresh={refresh}
      />
    );
    const draft = screen.getByPlaceholderText('Add a comment…');
    await user.type(draft, 'Do not lose this');
    const button = screen.getByRole('button', { name: 'Comment' });
    await user.click(button);
    await waitFor(() => {
      expect(post).toHaveBeenCalledOnce();
      expect(button).toBeEnabled();
    });
    expect(draft).toHaveValue('Do not lose this');
    await user.click(screen.getByRole('button', { name: 'Reply' }));
    expect(refresh).toHaveBeenCalledOnce();
    const input = screen.getByPlaceholderText('Reply…');
    await user.type(input, 'Retain reply');
    const send = screen.getByRole('button', { name: 'Reply' });
    await user.click(send);
    await waitFor(() => {
      expect(reply).toHaveBeenCalledOnce();
      expect(send).toBeEnabled();
    });
    expect(input).toHaveValue('Retain reply');
  });

  it('reveals a resolved chapter row in its original thread without exposing Reply', async () => {
    const user = userEvent.setup();
    const data = makeChapterCommentsResponse({
      threads: [
        makeThread({
          status: 'resolved',
          resolvedAt: '2026-06-16T11:00:00Z',
          resolvedBy: { id: 17, displayName: 'Resolver' },
        }),
      ],
    });
    data.stages[1].commentCount = 5;
    renderWithQuery(<PanelHarness data={data} focusedThreadId={10} />);
    expect(await screen.findByText('First comment body')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reply' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide resolved' }));
    expect(screen.queryByText('First comment body')).not.toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Workflow stage' }));
    expect(await screen.findByRole('option', { name: 'Peer Check (5)' })).toBeVisible();
  });

  it('posts comment from composer (Enter inserts newline instead of submitting) and replies on single level', async () => {
    const user = userEvent.setup();
    const createPayloads: Array<Record<string, unknown>> = [];
    const replyBodies: string[] = [];

    server.use(
      http.post(`${config.api.url}/chapter-assignments/1/comments`, async ({ request }) => {
        const payload = (await request.json()) as Record<string, unknown>;
        createPayloads.push(payload);
        return HttpResponse.json({ id: 201 }, { status: 201 });
      }),
      http.post(`${config.api.url}/comments/threads/10/replies`, async ({ request }) => {
        const payload = (await request.json()) as { body: string };
        replyBodies.push(payload.body);
        return HttpResponse.json({ id: 202 }, { status: 201 });
      })
    );

    const existingThread = makeThread({
      canResolve: false,
      canDeleteThread: false,
      canReply: true,
      topLevelComment: makeComment({
        author: { id: 14, displayName: 'Observer One', role: 'observer', roleLabel: 'Observer' },
      }),
      replies: [
        makeComment({
          id: 2,
          isTopLevel: false,
          body: 'Existing reply',
          author: {
            id: 11,
            displayName: 'Translator One',
            role: 'translator',
            roleLabel: 'Translator',
          },
        }),
      ],
    });

    renderWithQuery(
      <PanelHarness
        currentUserId={14}
        data={makeChapterCommentsResponse({ threads: [existingThread] })}
      />
    );

    // No Resolve button for observer/peer checker, and single-level replies only (only 1 Reply trigger)
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Reply' })).toHaveLength(1);

    const composer = screen.getByPlaceholderText('Add a comment…');
    const postBtn = screen.getByRole('button', { name: 'Comment' });
    expect(postBtn).toBeDisabled();

    await user.type(composer, 'Line one{Enter}Line two');
    expect(createPayloads).toHaveLength(0);
    expect(postBtn).toBeEnabled();

    await user.click(postBtn);
    await waitFor(() => expect(createPayloads).toHaveLength(1));
    expect(createPayloads[0]).toEqual({
      targetType: 'verse',
      verseNumber: 3,
      body: 'Line one\nLine two',
    });
    expect(composer).toHaveValue('');

    // Reply composer flow
    await user.click(screen.getByRole('button', { name: 'Reply' }));
    const replyBox = screen.getByPlaceholderText('Reply…');
    const replySubmit = screen.getByRole('button', { name: 'Reply' });
    expect(replySubmit).toBeDisabled();
    await user.type(replyBox, 'Observer reply');
    await user.click(replySubmit);
    await waitFor(() => expect(replyBodies).toEqual(['Observer reply']));
  });

  it('supports resolve toggle, reopen, single-comment delete confirmation, and thread delete confirmation', async () => {
    const user = userEvent.setup();
    const resolvedCalls: number[] = [];
    const reopenedCalls: number[] = [];
    const deletedThreadCalls: number[] = [];

    server.use(
      http.post(`${config.api.url}/comments/threads/:threadId/resolve`, ({ params }) => {
        resolvedCalls.push(Number(params.threadId));
        return HttpResponse.json({ id: Number(params.threadId) });
      }),
      http.post(`${config.api.url}/comments/threads/:threadId/reopen`, ({ params }) => {
        reopenedCalls.push(Number(params.threadId));
        return HttpResponse.json({ id: Number(params.threadId) });
      }),
      http.delete(`${config.api.url}/comments/threads/:threadId`, ({ params }) => {
        deletedThreadCalls.push(Number(params.threadId));
        return HttpResponse.json({ deleted: true, threadId: Number(params.threadId) });
      })
    );

    const openThread = makeThread({
      id: 10,
      status: 'open',
      topLevelComment: makeComment({
        id: 1,
        body: 'Top comment with reply',
        canDelete: false,
        deleteDisabledReason: "Comments with replies can't be deleted.",
      }),
      replies: [
        makeComment({
          id: 2,
          isTopLevel: false,
          body: 'Own reply',
          canDelete: true,
        }),
      ],
    });

    const resolvedThread = makeThread({
      id: 20,
      status: 'resolved',
      resolvedAt: '2026-06-14T10:00:00.000Z',
      resolvedBy: { id: 13, displayName: 'PM User' },
      canResolve: false,
      canReopen: true,
      topLevelComment: makeComment({ id: 3, threadId: 20, body: 'Already resolved item' }),
    });

    renderWithQuery(
      <PanelHarness data={makeChapterCommentsResponse({ threads: [openThread, resolvedThread] })} />
    );

    // Resolve open thread
    await user.click(screen.getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(resolvedCalls).toEqual([10]));

    // Delete thread confirmation dialog + disabled Delete comment option when replies exist
    const actionButtons = screen.getAllByRole('button', { name: 'Comment actions' });
    await user.click(actionButtons[0]);
    const disabledDeleteComment = await screen.findByRole('menuitem', { name: 'Delete comment' });
    expect(disabledDeleteComment).toHaveAttribute('aria-disabled', 'true');
    const deleteThreadItem = await screen.findByRole('menuitem', { name: 'Delete thread' });
    await user.click(deleteThreadItem);
    expect(
      screen.getByText("Delete this thread and all its replies? This can't be undone.")
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete thread' }));
    await waitFor(() => expect(deletedThreadCalls).toEqual([10]));

    // Expand resolved threads and reopen
    await user.click(screen.getByRole('button', { name: 'Show resolved (1)' }));
    expect(screen.getByText('Hide resolved')).toBeInTheDocument();
    expect(screen.getByText(/Resolved by PM User/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(reopenedCalls).toEqual([20]));
  });

  it('allows author single-comment delete with confirmation dialog when there are no replies', async () => {
    const user = userEvent.setup();
    const deletedCommentCalls: number[] = [];

    server.use(
      http.delete(`${config.api.url}/comments/:commentId`, ({ params }) => {
        deletedCommentCalls.push(Number(params.commentId));
        return HttpResponse.json({
          deleted: true,
          commentId: Number(params.commentId),
          threadId: 30,
          threadDeleted: true,
        });
      })
    );

    const soloAuthorThread = makeThread({
      id: 30,
      canResolve: false,
      canDeleteThread: false,
      topLevelComment: makeComment({
        id: 31,
        threadId: 30,
        body: 'Deletable own comment',
        canDelete: true,
      }),
    });

    renderWithQuery(
      <PanelHarness data={makeChapterCommentsResponse({ threads: [soloAuthorThread] })} />
    );

    await user.click(screen.getByRole('button', { name: 'Comment actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete comment' }));
    expect(screen.getByText("Delete this comment? This can't be undone.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deletedCommentCalls).toEqual([31]));
  });
});

describe('CommentsPanel Whole chapter view, pericope mode, and cross-chapter pericopes (WCC-4/6/8)', () => {
  it('groups threads by verse and pericope in Whole chapter view with filters and click navigation', async () => {
    const user = userEvent.setup();
    const onSelectThread = vi.fn();

    const crossEndingThread = makeThread({
      id: 101,
      targetType: 'pericope',
      pericopeNumber: 'p4_38',
      startChapterNumber: 4,
      startVerseNumber: 38,
      endChapterNumber: 5,
      endVerseNumber: 11,
      startedInChapterNumber: 4,
      startedInBookName: 'Luke',
      isReadOnly: true,
      canReply: false,
      canResolve: false,
      canDeleteThread: false,
      topLevelComment: makeComment({
        id: 1010,
        threadId: 101,
        body: 'Cross chapter feedback',
      }),
    });

    const peerAuthor = {
      id: 99,
      displayName: 'Peer Checker One',
      role: 'peer_checker' as const,
      roleLabel: 'Peer Checker',
    };

    const verseAudioThread = makeThread({
      id: 102,
      startChapterNumber: 5,
      startVerseNumber: 12,
      endChapterNumber: 5,
      endVerseNumber: 12,
      topLevelComment: makeComment({
        id: 1020,
        threadId: 102,
        mediaType: 'audio',
        body: null,
        author: peerAuthor,
      }),
      replies: [
        makeComment({ id: 1021, isTopLevel: false, body: 'Reply 1', author: peerAuthor }),
        makeComment({ id: 1022, isTopLevel: false, body: 'Reply 2', author: peerAuthor }),
      ],
    });

    const data = makeChapterCommentsResponse({
      chapterNumber: 5,
      threads: [crossEndingThread, verseAudioThread],
      chapterCommentability: { '5': true },
    });

    renderWithQuery(
      <PanelHarness
        currentChapterNumber={5}
        currentUserId={11}
        data={data}
        initialScope='chapter'
        onSelectThreadFromChapter={onSelectThread}
      />
    );

    expect(screen.getByText('Luke 5')).toBeInTheDocument();
    expect(screen.getByText('Pericope: 4:38-5:11')).toBeInTheDocument();
    expect(screen.getByText('Started in Luke 4.')).toBeInTheDocument();
    expect(screen.getByText('Audio comment')).toBeInTheDocument();
    expect(screen.getByText('2 replies')).toBeInTheDocument();

    // Combine Mine with Open -> only crossEndingThread authored by currentUserId 11 stays
    await user.click(screen.getByRole('button', { name: 'Mine' }));
    expect(screen.getByText('Cross chapter feedback')).toBeInTheDocument();
    expect(screen.queryByText('Audio comment')).not.toBeInTheDocument();

    // Switch to Resolved + Mine -> empty filter message
    await user.click(screen.getByRole('button', { name: 'Resolved' }));
    expect(screen.getByText('No comments match these filters.')).toBeInTheDocument();

    // Back to Open without Mine and click verse thread row
    await user.click(screen.getByRole('button', { name: 'Mine' }));
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByText('Audio comment').closest('button')!);
    expect(onSelectThread).toHaveBeenCalledWith(verseAudioThread);
  });

  it('lists the pericope first and keeps all verse groups visible when choosing a verse', async () => {
    const user = userEvent.setup();
    const threads = [3, 4].map(verse =>
      makeThread({
        id: verse,
        startVerseNumber: verse,
        endVerseNumber: verse,
        topLevelComment: makeComment({
          id: verse,
          threadId: verse,
          body: `Text on verse ${verse}`,
        }),
      })
    );

    renderWithQuery(
      <PanelHarness
        activePericope={{
          pericopeNumber: 'p3',
          verses: [3, 4].map(verseNumber => ({ chapterNumber: 4, verseNumber })),
        }}
        data={makeChapterCommentsResponse({ threads })}
        displayMode='pericope'
      />
    );
    const target = screen.getByRole('combobox', { name: 'Comment target' });
    expect(target).toHaveTextContent('Comment on…');
    await user.click(target);
    const options = await screen.findAllByRole('option');
    expect(options.map(option => option.textContent)).toEqual([
      'Pericope (Luke 4:3-4)',
      'Verse 3',
      'Verse 4',
    ]);
    await user.click(options[2]);
    expect(target).toHaveTextContent('Verse 4');
    expect(screen.getByText('Text on verse 3')).toBeVisible();
    expect(screen.getByText('Text on verse 4')).toBeVisible();
  });

  it('requires a target, labels cross-chapter verses and disables unavailable chapters', async () => {
    const user = userEvent.setup();
    const createdPayloads: Array<Record<string, unknown>> = [];

    server.use(
      http.post(`${config.api.url}/chapter-assignments/1/comments`, async ({ request }) => {
        createdPayloads.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ id: 301 }, { status: 201 });
      })
    );

    const pericopeThread = makeThread({
      id: 200,
      targetType: 'pericope',
      pericopeNumber: 'p4_38',
      startChapterNumber: 4,
      startVerseNumber: 38,
      endChapterNumber: 5,
      endVerseNumber: 1,
      topLevelComment: makeComment({ id: 2001, threadId: 200, body: 'Pericope recording note' }),
    });

    const data = makeChapterCommentsResponse({
      chapterNumber: 4,
      threads: [pericopeThread],
      chapterCommentability: { '4': true, '5': false },
    });

    renderWithQuery(
      <PanelHarness
        activePericope={{
          pericopeNumber: 'p4_38',
          verses: [
            { chapterNumber: 4, verseNumber: 44 },
            { chapterNumber: 5, verseNumber: 1 },
          ],
        }}
        activeVerseNumber={44}
        currentChapterNumber={4}
        data={data}
        displayMode='pericope'
      />
    );

    expect(screen.getByRole('button', { name: 'This pericope' })).toBeInTheDocument();
    expect(screen.getByText('Luke 4:44-5:1')).toBeInTheDocument();
    expect(screen.getByText('Pericope: Luke 4:44-5:1')).toBeInTheDocument();

    const composer = screen.getByPlaceholderText('Add a comment…');
    const postBtn = screen.getByRole('button', { name: 'Comment' });

    // Type before selecting target -> still disabled until target picked
    await user.type(composer, 'Whole pericope thought');
    expect(postBtn).toBeDisabled();

    // Open target dropdown
    await user.click(screen.getByRole('combobox', { name: 'Comment target' }));
    const listbox = await screen.findByRole('listbox');
    expect(within(listbox).getByText('Pericope (Luke 4:44-5:1)')).toBeInTheDocument();
    expect(within(listbox).getByText('4:44')).toBeInTheDocument();
    const disabledCrossChapterOption = within(listbox).getByText('5:1').closest('[role="option"]');
    expect(disabledCrossChapterOption).toHaveAttribute('aria-disabled', 'true');

    await user.click(within(listbox).getByText('Pericope (Luke 4:44-5:1)'));
    expect(postBtn).toBeEnabled();

    await user.click(postBtn);
    await waitFor(() => expect(createdPayloads).toHaveLength(1));
    expect(createdPayloads[0]).toEqual({
      targetType: 'pericope',
      pericopeNumber: 'p4_38',
      body: 'Whole pericope thought',
    });
  });

  it.each(['verse', 'chapter'] as const)(
    'offers target tabs in %s mode and keeps the draft when switching',
    async mode => {
      const user = userEvent.setup();
      const createdPayloads: Array<Record<string, unknown>> = [];

      server.use(
        http.post(`${config.api.url}/chapter-assignments/1/comments`, async ({ request }) => {
          createdPayloads.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json({ id: 302 }, { status: 201 });
        })
      );

      const data = makeChapterCommentsResponse({
        chapterNumber: 4,
        chapterCommentability: { '4': true },
      });

      renderWithQuery(
        <PanelHarness
          activePericope={{
            pericopeNumber: 'p4_38',
            verses: [
              { chapterNumber: 4, verseNumber: 38 },
              { chapterNumber: 4, verseNumber: 39 },
            ],
          }}
          activeVerseNumber={38}
          currentChapterNumber={4}
          data={data}
          displayMode={mode}
        />
      );

      expect(screen.queryByRole('combobox', { name: 'Comment target' })).not.toBeInTheDocument();
      const verse = screen.getByRole('tab', { name: 'This verse', selected: true });
      const pericope = screen.getByRole('tab', { name: 'Pericope (Luke 4:38-39)' });
      const draft = screen.getByPlaceholderText('Add a comment…');
      await user.type(draft, 'Note on pericope');
      await user.click(pericope);
      expect(pericope).toHaveAttribute('aria-selected', 'true');
      expect(draft).toHaveValue('Note on pericope');
      await user.keyboard('{ArrowLeft}');
      await waitFor(() => expect(verse).toHaveAttribute('aria-selected', 'true'));
      await user.click(pericope);
      await user.click(screen.getByRole('button', { name: 'Comment' }));

      await waitFor(() => expect(createdPayloads).toHaveLength(1));
      expect(createdPayloads[0]).toEqual({
        targetType: 'pericope',
        pericopeNumber: 'p4_38',
        body: 'Note on pericope',
      });
    }
  );

  it('allows posting to start-chapter pericope in Verse mode when ending chapter cannot be commented on and scrolls thread list after post', async () => {
    const user = userEvent.setup();
    const createdPayloads: Array<Record<string, unknown>> = [];
    const scrollToSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollToSpy;

    server.use(
      http.post(`${config.api.url}/chapter-assignments/1/comments`, async ({ request }) => {
        createdPayloads.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ id: 303 }, { status: 201 });
      })
    );

    const data = makeChapterCommentsResponse({
      chapterNumber: 5,
      canComment: false,
      chapterCommentability: { '4': true, '5': false },
    });

    renderWithQuery(
      <PanelHarness
        activePericope={{
          pericopeNumber: 'p4_38',
          verses: [
            { chapterNumber: 4, verseNumber: 44 },
            { chapterNumber: 5, verseNumber: 1 },
          ],
        }}
        activeVerseNumber={1}
        currentChapterNumber={5}
        data={data}
        displayMode='verse'
      />
    );

    const postBtn = screen.getByRole('button', { name: 'Comment' });
    await user.type(screen.getByPlaceholderText('Add a comment…'), 'Cross-chapter pericope note');
    expect(postBtn).toBeDisabled();

    expect(screen.getByRole('tab', { name: 'This verse' })).toBeDisabled();
    await user.click(screen.getByRole('tab', { name: 'Pericope (Luke 4:44-5:1)' }));
    expect(postBtn).toBeEnabled();

    await user.click(postBtn);
    await waitFor(() => expect(createdPayloads).toHaveLength(1));
    expect(createdPayloads[0]).toEqual({
      targetType: 'pericope',
      pericopeNumber: 'p4_38',
      body: 'Cross-chapter pericope note',
    });
    await waitFor(() => expect(scrollToSpy).toHaveBeenCalled());
  });

  it('shows Left open badge on earlier-stage open threads in Whole chapter view', () => {
    const leftOpenThread = makeThread({
      id: 401,
      status: 'left_open',
      isReadOnly: true,
      canReply: false,
      canResolve: false,
      canDeleteThread: false,
    });
    const data = makeChapterCommentsResponse({
      selectedStage: { id: 'peer_check', label: 'Peer Check', isCurrent: false },
      threads: [leftOpenThread],
    });

    renderWithQuery(<PanelHarness data={data} initialScope='chapter' />);
    expect(screen.getByText('Comments from Peer Check are read-only.')).toBeInTheDocument();
    expect(screen.getByText('Left open')).toBeInTheDocument();
  });
});
