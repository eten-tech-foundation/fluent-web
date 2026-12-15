import { type ReactNode } from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchAssistantLanguages, streamPassageBriefing } from './assistant.client';
import {
  ASSISTANT_QUERY_DEFAULTS,
  assistantLanguagesQueryKey,
  passageBriefingQueryKey,
  passageBriefingQueryOptions,
  useSuccessorBriefing,
  selectedPassageBriefingRequest,
  startPassageBriefingAttempt,
  usePassageBriefing,
  useAssistantLanguages,
} from './assistant.queries';
import {
  AssistantBriefingError,
  type PassageBriefingBaseRequest,
  type PassageBriefingData,
  type PassageBriefingRequest,
} from './assistant.types';

const assistantFlag = vi.hoisted(() => ({ enabled: true }));
vi.mock('@/features/flags', () => ({ useFeatureFlag: () => assistantFlag.enabled }));

vi.mock('./assistant.client', () => ({
  fetchAssistantLanguages: vi.fn(),
  streamPassageBriefing: vi.fn(),
}));

const baseRequest: PassageBriefingRequest = {
  projectId: 1,
  bookCode: 'JHN',
  chapter: 3,
  activeVerse: 1,
  outputLanguage: 'en',
  grounding: null,
  ignoreCache: false,
  attempt: 0,
  persistentIgnoreCache: false,
};
const baseRequestIdentity: PassageBriefingBaseRequest = {
  projectId: baseRequest.projectId,
  bookCode: baseRequest.bookCode,
  chapter: baseRequest.chapter,
  activeVerse: baseRequest.activeVerse,
  outputLanguage: baseRequest.outputLanguage,
  grounding: baseRequest.grounding,
  ignoreCache: baseRequest.ignoreCache,
};

const completeData = (source: string): PassageBriefingData => ({
  source,
  phase: 'complete',
  metadata: {
    attemptId: 'attempt',
    operationVersion: 'v1',
    cacheEpoch: '1',
    outputContractVersion: 'fluent-widgets-v1',
    references: ['JHN 3:1'],
  },
  outputLanguage: 'en',
  cacheHit: false,
});

const clients = new Set<QueryClient>();
function harness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.add(client);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

beforeEach(() => {
  vi.clearAllMocks();
  assistantFlag.enabled = true;
});

afterEach(() => {
  for (const client of clients) client.clear();
  clients.clear();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('paused briefing ownership', () => {
  it.each([false, true])('retires abandoned starts during debounce (cached: %s)', async cached => {
    onlineManager.setOnline(false);
    const { client, wrapper } = harness();
    const key = passageBriefingQueryKey(baseRequest);
    if (cached) client.setQueryData(key, completeData('previous'), { updatedAt: 1 });
    const view = renderHook(
      (enabled: boolean) => usePassageBriefing(client, baseRequest, enabled),
      { wrapper, initialProps: true }
    );
    expect(view.result.current.isPaused).toBe(true);
    view.rerender(false);
    await act(async () => Promise.resolve());
    expect(client.getQueryState(key)?.fetchStatus).toBe('idle');
    await act(async () => onlineManager.setOnline(true));
    expect(streamPassageBriefing).not.toHaveBeenCalled();
    if (cached) expect(client.getQueryData(key)).toEqual(completeData('previous'));
  });

  it('keeps a cached paused start owned across observer replacement and shared detach', async () => {
    onlineManager.setOnline(false);
    vi.mocked(streamPassageBriefing).mockResolvedValue(completeData('new'));
    const { client, wrapper } = harness();
    const key = passageBriefingQueryKey(baseRequest);
    client.setQueryData(key, completeData('previous'), { updatedAt: 1 });
    const view = renderHook(
      ([current, next]: boolean[]) => {
        usePassageBriefing(client, baseRequest, current);
        usePassageBriefing(client, baseRequest, next);
      },
      { wrapper, initialProps: [true, false] }
    );
    view.rerender([false, true]);
    await act(async () => Promise.resolve());
    expect(client.getQueryState(key)?.fetchStatus).toBe('paused');
    view.rerender([true, true]);
    view.rerender([true, false]);
    await act(async () => onlineManager.setOnline(true));
    await waitFor(() => expect(client.getQueryData(key)).toEqual(completeData('new')));
    expect(streamPassageBriefing).toHaveBeenCalledTimes(1);
  });
});

describe('Assistant resource recovery', () => {
  it('uses finite native backoff by default, then recovers on reconnect only once', async () => {
    vi.useFakeTimers();
    const { client, wrapper } = harness();
    const stream = vi.mocked(streamPassageBriefing).mockRejectedValue(new Error('transport'));
    renderHook(() => usePassageBriefing(client, baseRequest, true), { wrapper });
    const key = passageBriefingQueryKey(baseRequest);
    for (const [count, delay] of [1000, 2000, 4000].entries()) {
      await act(async () => vi.advanceTimersByTimeAsync(delay - 1));
      expect(stream).toHaveBeenCalledTimes(count + 1);
      await act(async () => vi.advanceTimersByTimeAsync(1));
    }
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(stream).toHaveBeenCalledTimes(4);
    expect(client.getQueryState(key)?.status).toBe('error');
    stream.mockResolvedValue(completeData('recovered'));
    for (let i = 0; i < 2; i++) {
      onlineManager.setOnline(false);
      await act(async () => onlineManager.setOnline(true));
    }
    expect(stream).toHaveBeenCalledTimes(5);
    expect(client.getQueryData(key)).toEqual(completeData('recovered'));
  });

  it('honors an ordinary rate limit hint before a successful native retry', async () => {
    vi.useFakeTimers();
    const { client, wrapper } = harness();
    const stream = vi
      .mocked(streamPassageBriefing)
      .mockRejectedValueOnce(new AssistantBriefingError('rate_limited', true, 9))
      .mockResolvedValue(completeData('ready'));
    renderHook(() => usePassageBriefing(client, baseRequest, true), { wrapper });
    await act(async () => vi.advanceTimersByTimeAsync(8999));
    expect(stream).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(stream).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(passageBriefingQueryKey(baseRequest))).toEqual(
      completeData('ready')
    );
  });

  it('honors the largest whole-second delay the browser can schedule', () => {
    const error = new AssistantBriefingError('rate_limited', true, 2_147_483);
    expect(ASSISTANT_QUERY_DEFAULTS.retry(0, error)).toBe(true);
    expect(ASSISTANT_QUERY_DEFAULTS.retryDelay(0, error)).toBe(2_147_483_000);
  });

  it.each([
    new AssistantBriefingError('rate_limited', true, 2_147_484),
    new AssistantBriefingError('network_error', false),
    new AssistantBriefingError('generation_busy', true, 1, 'admission_exhausted'),
    new AssistantBriefingError('timed_out', true, undefined, 'accepted_stream'),
    new AssistantBriefingError('invalid_configuration', true),
    new AssistantBriefingError('malformed_upstream_response', true),
    new AssistantBriefingError('response_safety_limit', true),
  ])('does not replay %s on a timer, reconnect or remount', async error => {
    vi.useFakeTimers();
    const { client, wrapper } = harness();
    const stream = vi.mocked(streamPassageBriefing).mockRejectedValue(error);
    const useBriefing = () => usePassageBriefing(client, baseRequest, true);
    const view = renderHook(useBriefing, { wrapper });
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(client.getQueryState(passageBriefingQueryKey(baseRequest))?.status).toBe('error');
    onlineManager.setOnline(false);
    await act(async () => onlineManager.setOnline(true));
    view.unmount();
    renderHook(useBriefing, { wrapper });
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it('starts an offline Force fresh once, with no replay on failure', async () => {
    vi.useFakeTimers();
    onlineManager.setOnline(false);
    const { client, wrapper } = harness();
    startPassageBriefingAttempt(client, baseRequestIdentity, true);
    const request = selectedPassageBriefingRequest(client, baseRequestIdentity);
    const stream = vi
      .mocked(streamPassageBriefing)
      .mockRejectedValue(new AssistantBriefingError('network_error', true));
    const useBriefing = () => usePassageBriefing(client, request, true);
    const view = renderHook(useBriefing, { wrapper });
    expect(stream).not.toHaveBeenCalled();
    await act(async () => onlineManager.setOnline(true));
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    onlineManager.setOnline(false);
    await act(async () => onlineManager.setOnline(true));
    view.unmount();
    renderHook(useBriefing, { wrapper });
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it('keeps the remounted language query usable when a previous backoff ends offline', async () => {
    vi.useFakeTimers();
    const { client, wrapper } = harness();
    const key = assistantLanguagesQueryKey(1, null);
    const languages = {
      languages: [{ code: 'en', displayName: 'English' }],
      defaultLanguage: 'en',
      englishFallback: 'en',
    };
    const discover = vi
      .mocked(fetchAssistantLanguages)
      .mockRejectedValueOnce(new AssistantBriefingError('network_error', true))
      .mockResolvedValue(languages);
    const useLanguages = () => useAssistantLanguages(1, null, true);
    const first = renderHook(useLanguages, { wrapper });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(client.getQueryState(key)?.fetchFailureCount).toBe(1);
    first.unmount();
    renderHook(useLanguages, { wrapper });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    onlineManager.setOnline(false);
    await act(async () => vi.advanceTimersByTimeAsync(1100));
    await act(async () => onlineManager.setOnline(true));
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(discover).toHaveBeenCalledTimes(2);
    expect(client.getQueryState(key)).toMatchObject({
      fetchStatus: 'idle',
      status: 'success',
      data: languages,
    });
  });

  it('does not send another language request if offline backoff outlives the last owner', async () => {
    vi.useFakeTimers();
    const { wrapper } = harness();
    const discover = vi
      .mocked(fetchAssistantLanguages)
      .mockRejectedValue(new AssistantBriefingError('network_error', true));
    const view = renderHook(() => useAssistantLanguages(1, null, true), { wrapper });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    onlineManager.setOnline(false);
    view.unmount();
    await act(async () => vi.advanceTimersByTimeAsync(1100));
    // Keep the client mounted to exercise actual online notifications.
    renderHook(() => useAssistantLanguages(2, null, false), { wrapper });
    await act(async () => onlineManager.setOnline(true));
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(discover).toHaveBeenCalledTimes(1);
  });

  it.each(['unmount', 'disabled', 'superseded', 'cleared'])(
    'rechecks demand before an admission retry (%s)',
    async reason => {
      vi.useFakeTimers();
      const { client, wrapper } = harness();
      const real = await vi.importActual<{ streamPassageBriefing: typeof streamPassageBriefing }>(
        './assistant.client'
      );
      vi.mocked(streamPassageBriefing).mockImplementationOnce(real.streamPassageBriefing);
      const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        Response.json(
          {
            code: 'generation_busy',
            retryable: true,
            retryAfter: 1,
          },
          { status: 429 }
        )
      );
      const view = renderHook(() => usePassageBriefing(client, baseRequest, true), { wrapper });
      await act(async () => vi.advanceTimersByTimeAsync(100));
      expect(fetcher).toHaveBeenCalledTimes(1);
      if (reason === 'unmount') view.unmount();
      else if (reason === 'disabled') {
        assistantFlag.enabled = false;
        view.rerender();
      } else if (reason === 'cleared') client.clear();
      else startPassageBriefingAttempt(client, baseRequestIdentity, true);
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(fetcher).toHaveBeenCalledTimes(1);
      if (reason !== 'cleared')
        expect(client.getQueryState(passageBriefingQueryKey(baseRequest))).toMatchObject({
          fetchStatus: 'idle',
          error: null,
        });
    }
  );

  it('rejects a retired nonce even if reconnect wins the race with React', async () => {
    onlineManager.setOnline(false);
    const { client, wrapper } = harness();
    renderHook(() => usePassageBriefing(client, baseRequest, true), { wrapper });
    startPassageBriefingAttempt(client, baseRequestIdentity, true);
    await act(async () => onlineManager.setOnline(true));
    expect(streamPassageBriefing).not.toHaveBeenCalled();
    expect(client.getQueryState(passageBriefingQueryKey(baseRequest))?.fetchStatus).toBe('idle');
  });

  it('drops an abandoned successor and language discovery when the feature turns off', async () => {
    onlineManager.setOnline(false);
    const { client, wrapper } = harness();
    const view = renderHook(
      () => {
        useAssistantLanguages(1, null, true);
        useSuccessorBriefing(client, baseRequestIdentity, true);
      },
      { wrapper }
    );
    expect(client.getQueryState(passageBriefingQueryKey(baseRequest))?.fetchStatus).toBe('paused');
    assistantFlag.enabled = false;
    view.rerender();
    await act(async () => onlineManager.setOnline(true));
    expect(streamPassageBriefing).not.toHaveBeenCalled();
    expect(fetchAssistantLanguages).not.toHaveBeenCalled();
  });

  it('allows a current observer to recover an exhausted prewarm', async () => {
    vi.useFakeTimers();
    const { client, wrapper } = harness();
    const stream = vi
      .mocked(streamPassageBriefing)
      .mockRejectedValue(new AssistantBriefingError('network_error', true));
    renderHook(() => useSuccessorBriefing(client, baseRequestIdentity, true), { wrapper });
    await act(async () => vi.advanceTimersByTimeAsync(8000));
    expect(stream).toHaveBeenCalledTimes(4);
    stream.mockResolvedValue(completeData('current'));
    renderHook(() => usePassageBriefing(client, baseRequest, true), { wrapper });
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(client.getQueryData(passageBriefingQueryKey(baseRequest))).toEqual(
      completeData('current')
    );
    expect(stream).toHaveBeenCalledTimes(5);
  });
});

describe('passage briefing query ownership', () => {
  it('blocks language, briefing and prefetch requests when the merged flag is off', async () => {
    assistantFlag.enabled = false;
    const { client, wrapper } = harness();
    renderHook(
      () => {
        useAssistantLanguages(1, null, true);
        useSuccessorBriefing(client, baseRequestIdentity, true);
        usePassageBriefing(client, baseRequest, true);
      },
      { wrapper }
    );
    await act(async () => Promise.resolve());
    expect(fetchAssistantLanguages).not.toHaveBeenCalled();
    expect(streamPassageBriefing).not.toHaveBeenCalled();
  });

  it('pins expensive-query defaults and carries every bounded choice in the key', () => {
    const client = new QueryClient();
    const options = passageBriefingQueryOptions(client, baseRequest);
    expect(options).toMatchObject({
      staleTime: ASSISTANT_QUERY_DEFAULTS.staleTime,
      gcTime: ASSISTANT_QUERY_DEFAULTS.gcTime,
      refetchOnWindowFocus: false,
    });
    const configured = passageBriefingQueryKey({ ...baseRequest, grounding: 'configured' });
    const sameLanguage = passageBriefingQueryKey({
      ...baseRequest,
      grounding: 'output_language',
    });
    const english = passageBriefingQueryKey({ ...baseRequest, grounding: 'english' });
    expect(
      new Set([JSON.stringify(configured), JSON.stringify(sameLanguage), JSON.stringify(english)])
        .size
    ).toBe(3);
    expect(passageBriefingQueryKey({ ...baseRequest, ignoreCache: true })).not.toEqual(
      passageBriefingQueryKey(baseRequest)
    );
    expect(
      passageBriefingQueryOptions(client, {
        ...baseRequest,
        ignoreCache: true,
        persistentIgnoreCache: false,
        attempt: 1,
      })
    ).toMatchObject({ staleTime: Infinity, refetchOnMount: false });
    expect(
      passageBriefingQueryOptions(client, {
        ...baseRequest,
        ignoreCache: true,
        persistentIgnoreCache: true,
      })
    ).toMatchObject({ staleTime: 0, refetchOnMount: 'always' });
    expect(passageBriefingQueryKey({ ...baseRequest, activeVerse: 2 })).not.toEqual(
      passageBriefingQueryKey(baseRequest)
    );
    expect(passageBriefingQueryKey({ ...baseRequest, outputLanguage: 'hi' })).not.toEqual(
      passageBriefingQueryKey(baseRequest)
    );
  });

  it('is silent while disabled and triggers when opened', async () => {
    vi.mocked(streamPassageBriefing).mockResolvedValue(completeData('done'));
    const { client, wrapper } = harness();
    const { rerender } = renderHook(
      ({ enabled }) => usePassageBriefing(client, baseRequest, enabled),
      { wrapper, initialProps: { enabled: false } }
    );
    expect(streamPassageBriefing).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await waitFor(() => expect(streamPassageBriefing).toHaveBeenCalledTimes(1));
  });

  it('folds same-key observers into one producer', async () => {
    let finish: ((data: PassageBriefingData) => void) | undefined;
    vi.mocked(streamPassageBriefing).mockImplementation(
      () => new Promise(resolve => (finish = resolve))
    );
    const { client, wrapper } = harness();
    renderHook(
      () => [
        usePassageBriefing(client, baseRequest, true),
        usePassageBriefing(client, baseRequest, true),
      ],
      { wrapper }
    );
    await waitFor(() => expect(streamPassageBriefing).toHaveBeenCalledTimes(1));
    await act(async () => finish?.(completeData('done')));
  });

  it('resolves a successor touch to its already successful selected retry', async () => {
    const { client, wrapper } = harness();
    startPassageBriefingAttempt(client, baseRequestIdentity, false);
    const selectedRetry = selectedPassageBriefingRequest(client, baseRequestIdentity);
    expect(selectedRetry).toMatchObject({ attempt: 1, ignoreCache: false });
    client.setQueryData(passageBriefingQueryKey(selectedRetry), completeData('retried'));

    renderHook(() => useSuccessorBriefing(client, baseRequestIdentity, true), { wrapper });
    await act(async () => Promise.resolve());
    expect(streamPassageBriefing).not.toHaveBeenCalled();
    expect(client.getQueryData(passageBriefingQueryKey(selectedRetry))).toMatchObject({
      source: 'retried',
      phase: 'complete',
    });
  });

  it('preserves a selected one-shot bypass in successor identity', () => {
    const { client } = harness();
    startPassageBriefingAttempt(client, baseRequestIdentity, true);

    expect(selectedPassageBriefingRequest(client, baseRequestIdentity)).toMatchObject({
      attempt: 1,
      ignoreCache: true,
      persistentIgnoreCache: false,
    });
  });

  it('joins a successor selected retry that is already in flight', async () => {
    let finish: ((data: PassageBriefingData) => void) | undefined;
    vi.mocked(streamPassageBriefing).mockImplementation(
      () => new Promise(resolve => (finish = resolve))
    );
    const { client, wrapper } = harness();
    startPassageBriefingAttempt(client, baseRequestIdentity, false);
    const selectedRetry = selectedPassageBriefingRequest(client, baseRequestIdentity);
    const retry = renderHook(() => usePassageBriefing(client, selectedRetry, true), { wrapper });
    await waitFor(() => expect(streamPassageBriefing).toHaveBeenCalledTimes(1));

    renderHook(() => useSuccessorBriefing(client, baseRequestIdentity, true), { wrapper });
    expect(streamPassageBriefing).toHaveBeenCalledTimes(1);
    await act(async () => finish?.(completeData('joined retry')));
    await waitFor(() => expect(retry.result.current.data?.source).toBe('joined retry'));
    expect(streamPassageBriefing).toHaveBeenCalledTimes(1);
  });

  it('isolates stale-key deltas and lets an unobserved producer finish into its own cache', async () => {
    const pending = new Map<
      number,
      {
        publish: (data: PassageBriefingData) => void;
        resolve: (data: PassageBriefingData) => void;
      }
    >();
    vi.mocked(streamPassageBriefing).mockImplementation(
      (request, publish) =>
        new Promise(resolve => pending.set(request.activeVerse, { publish, resolve }))
    );
    const { client, wrapper } = harness();
    const { result, rerender, unmount } = renderHook(
      ({ request }) => usePassageBriefing(client, request, true),
      { wrapper, initialProps: { request: baseRequest } }
    );
    await waitFor(() => expect(pending.has(1)).toBe(true));

    const secondRequest = { ...baseRequest, activeVerse: 2 };
    rerender({ request: secondRequest });
    await waitFor(() => expect(pending.has(2)).toBe(true));
    act(() => pending.get(1)?.publish({ ...completeData('old delta'), phase: 'streaming' }));
    expect(result.current.data?.source).not.toBe('old delta');

    unmount();
    await act(async () => pending.get(1)?.resolve(completeData('old complete')));
    expect(client.getQueryData(passageBriefingQueryKey(baseRequest))).toMatchObject({
      source: 'old complete',
      phase: 'complete',
    });
  });

  it('does not give ordinary cacheable work TanStack cancellation authority', async () => {
    let finish: ((data: PassageBriefingData) => void) | undefined;
    vi.mocked(streamPassageBriefing).mockImplementation(
      () => new Promise(resolve => (finish = resolve))
    );
    const { client, wrapper } = harness();
    const view = renderHook(() => usePassageBriefing(client, baseRequest, true), { wrapper });
    await waitFor(() => expect(streamPassageBriefing).toHaveBeenCalledTimes(1));

    expect(vi.mocked(streamPassageBriefing).mock.calls[0][2]).toBeUndefined();
    view.unmount();
    await act(async () => finish?.(completeData('preserved')));
    expect(client.getQueryData(passageBriefingQueryKey(baseRequest))).toMatchObject({
      source: 'preserved',
      phase: 'complete',
    });
  });

  it('lets TanStack cancel a private effective ignore-cache attempt after unmount', async () => {
    let receivedSignal: AbortSignal | undefined;
    vi.mocked(streamPassageBriefing).mockImplementation(
      (_request, _publish, signal) =>
        new Promise((_resolve, reject) => {
          receivedSignal = signal;
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        })
    );
    const ignored = { ...baseRequest, ignoreCache: true, persistentIgnoreCache: false };
    const { client, wrapper } = harness();
    const view = renderHook(() => usePassageBriefing(client, ignored, true), { wrapper });
    await waitFor(() => expect(receivedSignal).toBeInstanceOf(AbortSignal));
    expect(receivedSignal?.aborted).toBe(false);

    view.unmount();
    await waitFor(() => expect(receivedSignal?.aborted).toBe(true));
  });
});
