import { createElement, type ReactNode } from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { config } from '@/lib/config';
import { type ProjectItem } from '@/lib/types';
import { server } from '@/test/msw/server';
import { createTestQueryClient, renderHook, waitFor } from '@/test/render';

import { type RepeatedWordsResponse } from '../checks.types';

import {
  buildRepeatedWordsRequest,
  buildSntId,
  type CheckVerseInput,
  useRepeatedWordsCheck,
} from './useRepeatedWordsCheck';

const CHECK_URL = `${config.api.url}/ai/tools/greek-room/repeated-words`;

/**
 * A QueryClientProvider wrapper pinned to one client for the test's lifetime,
 * so a `rerender(...)` doesn't swap in a fresh client and reset the cache.
 * (`@/test/render`'s `renderHook` is the raw Testing Library one — no providers.)
 * This file is `.test.ts` (no JSX), so the element is built with `createElement`.
 */
const makeWrapper = () => {
  const queryClient = createTestQueryClient();
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
};

/** A ProjectItem with the fields the check reads; the rest are filler. */
const makeProjectItem = (over: Partial<ProjectItem> = {}): ProjectItem => ({
  chapterAssignmentId: 42,
  projectId: 100,
  projectName: 'Test Project',
  projectUnitId: 7,
  bibleId: 1,
  bibleName: 'Test Bible',
  // `targetLanguage` is the human display NAME; the check must send it as
  // `lang_name`, NOT as `lang_code` (greek-room keys its legitimate-duplicate
  // whitelist on the ISO code). See phase-04 manual smoke (BUG #2, 2026-06-23).
  targetLanguage: 'Spanish',
  // `targetLangCode` is the ISO 639-3 code the check must send as `lang_code`.
  targetLangCode: 'spa',
  bookId: 7,
  // `book` is the human display name; the check must NOT use it for snt_id.
  book: 'Judges',
  chapterStatus: 'draft',
  chapterNumber: 4,
  totalVerses: 24,
  completedVerses: 0,
  submittedTime: null,
  // `bookCode` is the USFM code the check builds snt_id from (W4).
  bookCode: 'JDG',
  sourceLangCode: 'eng',
  ...over,
});

/** A completed-envelope response with the given findings count. */
const makeResponse = (findingsCount = 0): RepeatedWordsResponse => ({
  job_id: 'job-1',
  tool: 'greek-room/repeated-words',
  status: 'completed',
  result: {
    lang_code: 'spa',
    provider: 'greek-room',
    check: 'repeated-words',
    findings: Array.from({ length: findingsCount }, (_, i) => ({
      snt_id: 'JDG 4:3',
      repeated_word: 'the the',
      surf: 'the the',
      start_position: i,
      legitimate: false,
      severity: 0.5,
    })),
    summary: { total_findings: findingsCount, legitimate_count: 0, verse_count: 1 },
  },
  error: null,
  created_at: '2026-06-21T00:00:00Z',
  completed_at: '2026-06-21T00:00:01Z',
});

/** Register a POST handler that captures the request body and returns a body. */
const mockPost = (response: RepeatedWordsResponse = makeResponse(0), status = 200) => {
  const calls: { count: number; lastBody: unknown } = { count: 0, lastBody: undefined };
  server.use(
    http.post(CHECK_URL, async ({ request }) => {
      calls.count += 1;
      calls.lastBody = await request.json();
      return HttpResponse.json(response, { status });
    })
  );
  return calls;
};

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Pure builders
// ---------------------------------------------------------------------------

describe('buildSntId', () => {
  it('formats "{bookCode} {chapter}:{verse}" with the USFM book code', () => {
    expect(buildSntId('JDG', 4, 3)).toBe('JDG 4:3');
  });
});

describe('buildRepeatedWordsRequest', () => {
  it('uses projectItem.bookCode (USFM) not projectItem.book for snt_id', () => {
    const request = buildRepeatedWordsRequest(makeProjectItem(), [
      { verseNumber: 3, content: 'the the cat' },
    ]);
    expect(request.verses[0].snt_id).toBe('JDG 4:3');
  });

  it('drops empty/whitespace-only verses', () => {
    const verses: CheckVerseInput[] = [
      { verseNumber: 1, content: '   ' },
      { verseNumber: 2, content: '' },
      { verseNumber: 3, content: 'real content' },
    ];
    const request = buildRepeatedWordsRequest(makeProjectItem(), verses);
    expect(request.verses).toHaveLength(1);
    expect(request.verses[0]).toEqual({ snt_id: 'JDG 4:3', text: 'real content' });
  });

  it('carries the snake_case wire shape: language + project_unit_id, no project fields', () => {
    const request = buildRepeatedWordsRequest(makeProjectItem(), [
      { verseNumber: 3, content: 'x' },
    ]);
    // toEqual (not toMatchObject) so a stray `project_id` / `project_name`
    // fails: fluent-api resolves the project from the unit server-side (#420).
    expect(request).toEqual({
      // lang_code is the ISO 639-3 CODE; lang_name is the human display NAME.
      lang_code: 'spa',
      lang_name: 'Spanish',
      project_unit_id: 7,
      verses: [{ snt_id: 'JDG 4:3', text: 'x' }],
    });
  });

  it('sends the ISO code as lang_code and the display name as lang_name (BUG #2 regression)', () => {
    // Greek-room keys its legitimate-duplicate whitelist on the ISO 639-3 code
    // (e.g. "eng" recognises "truly truly"); sending the display name ("English")
    // silently disables legitimate-duplicate suppression. lang_code MUST be the
    // code, lang_name the name. See phase-04 manual smoke (BUG #2, 2026-06-23).
    const request = buildRepeatedWordsRequest(
      makeProjectItem({ targetLanguage: 'English', targetLangCode: 'eng' }),
      [{ verseNumber: 3, content: 'truly truly' }]
    );
    expect(request.lang_code).toBe('eng');
    expect(request.lang_name).toBe('English');
    // Guard against a regression that sends the name as the code.
    expect(request.lang_code).not.toBe('English');
  });

  it('falls back to "<unknown>" when targetLangCode is empty (no crash)', () => {
    // `targetLangCode` is a required `string` (BUG #3 made it non-optional so
    // the compiler catches any ProjectItem constructor that omits it). The runtime
    // fallback still degrades gracefully: an empty/whitespace code becomes
    // "<unknown>" on the wire rather than producing undefined/empty.
    const request = buildRepeatedWordsRequest(
      makeProjectItem({ targetLanguage: 'English', targetLangCode: '' }),
      [{ verseNumber: 3, content: 'truly truly' }]
    );
    // greek-room just won't match any legitimate whitelist for an unknown code.
    expect(request.lang_code).toBe('<unknown>');
    expect(request.lang_name).toBe('English');
  });

  it('sends the project unit id, never the project id (#420 regression)', () => {
    // The fixture deliberately uses a non-identity mapping (unit 123 belongs to
    // project 100). Sending the unit id under `project_id` is what made fluent-api
    // authorize against the wrong project and 404 every real request.
    const request = buildRepeatedWordsRequest(
      makeProjectItem({ projectUnitId: 123, projectId: 100 }),
      [{ verseNumber: 3, content: 'x' }]
    );
    expect(request.project_unit_id).toBe(123);
    expect(request).not.toHaveProperty('project_id');
  });
});

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

describe('useRepeatedWordsCheck — enabled gating', () => {
  it('does not fire when disabled', async () => {
    const calls = mockPost();
    const { result } = renderHook(
      () =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content: 'the the' }],
          saveCounter: 0,
          enabled: false,
        }),
      { wrapper: makeWrapper() }
    );
    // A disabled query is `fetchStatus: 'idle'` — assert it stays there instead
    // of sleeping on a fixed timer to "prove a negative" (W7). If the query
    // ever fired, `fetchStatus` would flip to 'fetching' and this would fail.
    await waitFor(() => expect(result.current.fetchStatus).toBe('idle'));
    expect(result.current.isFetching).toBe(false);
    expect(calls.count).toBe(0);
  });

  it('does not fire when no verse has content (even if enabled)', async () => {
    const calls = mockPost();
    const { result } = renderHook(
      () =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content: '   ' }],
          saveCounter: 0,
          enabled: true,
        }),
      { wrapper: makeWrapper() }
    );
    // With no verse content the query is disabled (`enabled && hasContent`), so
    // it stays `fetchStatus: 'idle'` — assert that rather than a fixed sleep (W7).
    await waitFor(() => expect(result.current.fetchStatus).toBe('idle'));
    expect(result.current.isFetching).toBe(false);
    expect(calls.count).toBe(0);
  });

  it('fires and returns the completed envelope when enabled with content', async () => {
    const calls = mockPost(makeResponse(2));
    const { result } = renderHook(
      () =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content: 'the the' }],
          saveCounter: 0,
          enabled: true,
        }),
      { wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.status).toBe('completed');
    expect(result.current.data?.result?.findings).toHaveLength(2);

    // Assert the request body that actually went on the wire (W6): the hook
    // must POST the snake_case shape assembled by buildRepeatedWordsRequest
    // — the ISO code as lang_code, the display name as lang_name, and the
    // milestone's project_unit_id (fluent-api resolves the project, #420).
    expect(calls.count).toBe(1);
    expect(calls.lastBody).toEqual({
      lang_code: 'spa',
      lang_name: 'Spanish',
      project_unit_id: 7,
      verses: [{ snt_id: 'JDG 4:3', text: 'the the' }],
    });
  });
});

describe('useRepeatedWordsCheck — as-checked verse-text snapshot (hydration)', () => {
  it('hydrates the settled result with verseTextBySntId keyed by buildSntId (non-empty filter mirrored)', async () => {
    mockPost(makeResponse(1));
    const { result } = renderHook(
      () =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [
            { verseNumber: 1, content: 'the the cat' },
            // Empty / whitespace-only verses are NOT sent to the check, so they
            // must not appear in the snapshot either (keys mirror the request).
            { verseNumber: 2, content: '   ' },
            { verseNumber: 3, content: 'more the the' },
          ],
          saveCounter: 0,
          enabled: true,
        }),
      { wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // The snapshot travels WITH the findings (hydrated onto the same settled
    // result) and keys the as-checked verse text by the same buildSntId the
    // findings carry — so the card can window offsets against the exact text
    // that was checked, never the live drafting text.
    const snapshot = result.current.data?.verseTextBySntId;
    expect(snapshot?.get(buildSntId('JDG', 4, 1))).toBe('the the cat');
    expect(snapshot?.get(buildSntId('JDG', 4, 3))).toBe('more the the');
    expect(snapshot?.has(buildSntId('JDG', 4, 2))).toBe(false);
    expect(snapshot?.size).toBe(2);
  });
});

describe('useRepeatedWordsCheck — saveCounter re-fires', () => {
  it('re-runs the check when saveCounter changes', async () => {
    const calls = mockPost(makeResponse(1));
    const { result, rerender } = renderHook(
      (saveCounter: number) =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content: 'the the' }],
          saveCounter,
          enabled: true,
        }),
      { initialProps: 0, wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls.count).toBe(1);

    rerender(1);
    await waitFor(() => expect(calls.count).toBe(2));
  });

  it('keeps the last findings while the check after an auto-save runs (#651)', async () => {
    let release = () => {};
    let calls = 0;
    server.use(
      http.post(CHECK_URL, async () => {
        calls += 1;
        if (calls > 1) await new Promise<void>(resolve => (release = resolve));
        return HttpResponse.json(makeResponse(calls === 1 ? 1 : 0));
      })
    );
    const { result, rerender } = renderHook(
      (saveCounter: number) =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content: 'the the' }],
          saveCounter,
          enabled: true,
        }),
      { initialProps: 0, wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.data?.result?.findings).toHaveLength(1));

    rerender(1);
    await waitFor(() => expect(calls).toBe(2));
    expect(result.current.isPlaceholderData).toBe(true);
    expect(result.current.data?.result?.findings).toHaveLength(1);

    release();
    await waitFor(() => expect(result.current.data?.result?.findings).toHaveLength(0));
    expect(result.current.isPlaceholderData).toBe(false);
  });

  it('drops the last findings once the check stops running', async () => {
    mockPost(makeResponse(1));
    const { result, rerender } = renderHook(
      ({ saveCounter, content }: { saveCounter: number; content: string }) =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content }],
          saveCounter,
          enabled: true,
        }),
      { initialProps: { saveCounter: 0, content: 'the the' }, wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.data?.result?.findings).toHaveLength(1));

    rerender({ saveCounter: 1, content: '' });
    expect(result.current.data).toBeUndefined();
  });

  it('does not bring back findings from before a failed check while the next one runs', async () => {
    let calls = 0;
    let release = () => {};
    server.use(
      http.post(CHECK_URL, async () => {
        calls += 1;
        if (calls === 2) return HttpResponse.json({ message: 'failed' }, { status: 502 });
        if (calls === 3) await new Promise<void>(resolve => (release = resolve));
        return HttpResponse.json(makeResponse(calls === 1 ? 1 : 0));
      })
    );
    const { result, rerender } = renderHook(
      (saveCounter: number) =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content: 'the the' }],
          saveCounter,
          enabled: true,
        }),
      { initialProps: 0, wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.data?.result?.findings).toHaveLength(1));

    rerender(1);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();

    rerender(2);
    await waitFor(() => expect(calls).toBe(3));
    expect(result.current.isPlaceholderData).toBe(false);
    expect(result.current.data).toBeUndefined();

    release();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.result?.findings).toHaveLength(0);
  });

  it('does not bring back findings from before the check stopped running', async () => {
    let calls = 0;
    let release = () => {};
    server.use(
      http.post(CHECK_URL, async () => {
        calls += 1;
        if (calls === 2) await new Promise<void>(resolve => (release = resolve));
        return HttpResponse.json(makeResponse(calls === 1 ? 1 : 0));
      })
    );
    const { result, rerender } = renderHook(
      ({ saveCounter, content }: { saveCounter: number; content: string }) =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content }],
          saveCounter,
          enabled: true,
        }),
      { initialProps: { saveCounter: 0, content: 'the the' }, wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.data?.result?.findings).toHaveLength(1));

    // Every verse emptied: the check stops running.
    rerender({ saveCounter: 1, content: '' });
    expect(result.current.data).toBeUndefined();

    rerender({ saveCounter: 2, content: 'A new verse' });
    await waitFor(() => expect(calls).toBe(2));
    expect(result.current.data).toBeUndefined();

    release();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.result?.findings).toHaveLength(0);
  });

  it('shows no findings once every verse is emptied, before the next auto-save', async () => {
    mockPost(makeResponse(1));
    const { result, rerender } = renderHook(
      (content: string) =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content }],
          saveCounter: 0,
          enabled: true,
        }),
      { initialProps: 'the the', wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.data?.result?.findings).toHaveLength(1));

    // Every verse emptied; the auto-save that moves saveCounter on hasn't happened yet.
    rerender('');
    await waitFor(() => expect(result.current.data).toBeUndefined());
  });

  it('never shows a check that settles after every verse was emptied', async () => {
    let release: (() => void) | undefined;
    server.use(
      http.post(CHECK_URL, async () => {
        await new Promise<void>(resolve => (release = resolve));
        return HttpResponse.json(makeResponse(1));
      })
    );
    const queryClient = createTestQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    let settled = false;
    const unsubscribe = queryClient.getQueryCache().subscribe(event => {
      if (event.type === 'updated' && event.action.type === 'success') settled = true;
    });
    const { result, rerender } = renderHook(
      (content: string) =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content }],
          saveCounter: 0,
          enabled: true,
        }),
      { initialProps: 'the the', wrapper }
    );
    // The check is in flight: its request reached the server and waits there.
    await waitFor(() => expect(release).toBeDefined());

    rerender('');
    release?.();
    // The check from before the stop settles, under a key the stopped check no longer reads.
    await waitFor(() => expect(settled).toBe(true));
    unsubscribe();
    expect(result.current.data).toBeUndefined();
  });

  it('never serves the results of an earlier visit to a new visit of the chapter', async () => {
    // The app's cache: results outlive the drafting page for gcTime (5 minutes).
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    let calls = 0;
    let release = () => {};
    server.use(
      http.post(CHECK_URL, async () => {
        calls += 1;
        if (calls === 2) await new Promise<void>(resolve => (release = resolve));
        return HttpResponse.json(makeResponse(calls === 1 ? 1 : 0));
      })
    );
    const useVisit = () =>
      useRepeatedWordsCheck({
        projectItem: makeProjectItem(),
        verses: [{ verseNumber: 3, content: 'the the' }],
        saveCounter: 0,
        enabled: true,
      });

    const first = renderHook(useVisit, { wrapper });
    await waitFor(() => expect(first.result.current.data?.result?.findings).toHaveLength(1));
    first.unmount();

    const second = renderHook(useVisit, { wrapper });
    expect(second.result.current.data).toBeUndefined();
    await waitFor(() => expect(calls).toBe(2));
    expect(second.result.current.data).toBeUndefined();

    release();
    await waitFor(() => expect(second.result.current.data?.result?.findings).toHaveLength(0));
    second.unmount();
    queryClient.clear();
  });
});

describe('useRepeatedWordsCheck — error handling', () => {
  it('surfaces a non-2xx as query.isError (no retry)', async () => {
    mockPost(makeResponse(0), 502);
    const { result } = renderHook(
      () =>
        useRepeatedWordsCheck({
          projectItem: makeProjectItem(),
          verses: [{ verseNumber: 3, content: 'the the' }],
          saveCounter: 0,
          enabled: true,
        }),
      { wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe('buildRepeatedWordsRequest — additional edge cases', () => {
  it('sends only verses with non-empty content (mixed empty and non-empty)', () => {
    const request = buildRepeatedWordsRequest(makeProjectItem(), [
      { verseNumber: 1, content: 'real text' },
      { verseNumber: 2, content: '' },
      { verseNumber: 3, content: '   ' },
      { verseNumber: 4, content: 'more text' },
    ]);
    expect(request.verses).toHaveLength(2);
    expect(request.verses.map(v => v.snt_id)).toEqual(['JDG 4:1', 'JDG 4:4']);
  });

  it('sends an empty verses array when all content is blank', () => {
    const request = buildRepeatedWordsRequest(makeProjectItem(), [
      { verseNumber: 1, content: '' },
      { verseNumber: 2, content: '   ' },
    ]);
    expect(request.verses).toHaveLength(0);
  });

  it('builds snt_id from chapterNumber on projectItem (not a hardcoded chapter)', () => {
    const request = buildRepeatedWordsRequest(makeProjectItem({ chapterNumber: 12 }), [
      { verseNumber: 5, content: 'text' },
    ]);
    expect(request.verses[0].snt_id).toBe('JDG 12:5');
  });

  it('uses whitespace-trimmed targetLangCode — empty after trim falls back to <unknown>', () => {
    const request = buildRepeatedWordsRequest(makeProjectItem({ targetLangCode: '   ' }), [
      { verseNumber: 1, content: 'text' },
    ]);
    expect(request.lang_code).toBe('<unknown>');
  });

  it('sends the TRIMMED code, not the padded value (a padded " spa " becomes "spa")', () => {
    // greek-room keys its legitimate-duplicate whitelist on the EXACT code, so a
    // padded code (" spa ") would match nothing and silently disable suppression
    // (the BUG #2 failure mode). The guard must forward the trimmed value, not
    // just use the trim to test truthiness. See phase-04 manual smoke (BUG #2).
    const request = buildRepeatedWordsRequest(makeProjectItem({ targetLangCode: ' spa ' }), [
      { verseNumber: 1, content: 'text' },
    ]);
    expect(request.lang_code).toBe('spa');
  });
});
