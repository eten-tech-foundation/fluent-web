import { useEffect } from 'react';

import {
  CancelledError,
  type QueryClient,
  type QueryKey,
  useQueryClient,
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import { useFeatureFlag } from '@/features/flags';

import { fetchAssistantLanguages, streamPassageBriefing } from './assistant.client';
import {
  AssistantBriefingError,
  ASSISTANT_WEB_REQUEST_VERSION,
  type AssistantLanguagesResponse,
  type PassageBriefingBaseRequest,
  type PassageBriefingData,
  type PassageBriefingRequest,
} from './assistant.types';

// Longer delays can overflow setTimeout and fire immediately.
const MAX_TIMER_DELAY_MS = 2_147_483_647;

function canReplay(error: unknown): boolean {
  if (error instanceof CancelledError || (error instanceof Error && error.name === 'AbortError'))
    return false;
  if (!(error instanceof AssistantBriefingError)) return true;
  if (!error.retryable || error.replayBlockedBy) return false;
  if ((error.retryAfterSeconds ?? 0) * 1000 > MAX_TIMER_DELAY_MS) return false;
  switch (error.code) {
    case 'invalid_request':
    case 'invalid_configuration':
    case 'unsupported_language':
    case 'context_too_large':
    case 'response_safety_limit':
    case 'malformed_upstream_response':
    case 'stream_incomplete':
      return false;
    default:
      return true;
  }
}

export const ASSISTANT_QUERY_DEFAULTS = {
  staleTime: 15 * 60 * 1000,
  gcTime: 60 * 60 * 1000,
  // Match TanStack's browser budget and delay, respecting longer server hints.
  retry: (count: number, error: Error) => count < 3 && canReplay(error),
  retryDelay: (count: number, error: Error) => {
    const hint = error instanceof AssistantBriefingError ? error.retryAfterSeconds : undefined;
    return Math.max(Math.min(1000 * 2 ** count, 30_000), (hint ?? 0) * 1000);
  },
  refetchOnWindowFocus: false,
  refetchOnReconnect: ({ state }: { state: { error: Error | null } }) =>
    state.error && canReplay(state.error) ? ('always' as const) : false,
} as const;

// TanStack cancels pending starts on last detach, but a paused refresh with cached
// data can still run. Let same-commit owners attach before retiring only that pause.
function useRetirePausedQuery(client: QueryClient, queryKey: QueryKey, active: boolean) {
  const query = client.getQueryCache().find({ queryKey });
  useEffect(() => {
    if (!active || !query) return;
    return () => {
      queueMicrotask(() => {
        if (query.state.fetchStatus === 'paused' && query.getObserversCount() === 0)
          void client.cancelQueries({
            queryKey: query.queryKey,
            exact: true,
            predicate: current => current === query,
          });
      });
    };
  }, [active, query, client]);
}

function requireDemand(client: QueryClient, queryKey: QueryKey, retired = false) {
  if (retired || !client.getQueryCache().find({ queryKey })?.getObserversCount()) {
    void client.cancelQueries({ queryKey, exact: true });
    throw new CancelledError({ revert: true });
  }
}

const LANGUAGE_STALE_TIME = 60 * 60 * 1000;

export function assistantLanguagesQueryKey(projectId: number, persisted: string | null) {
  return ['assistant', 'languages', projectId, persisted] as const;
}

export function useAssistantLanguages(
  projectId: number,
  persisted: string | null,
  enabled: boolean
): UseQueryResult<AssistantLanguagesResponse> {
  const assistantEnabled = useFeatureFlag('assistant');
  const client = useQueryClient();
  const active = enabled && assistantEnabled;
  const queryKey = assistantLanguagesQueryKey(projectId, persisted);
  const result = useQuery({
    ...ASSISTANT_QUERY_DEFAULTS,
    queryKey,
    queryFn: () => {
      requireDemand(client, queryKey);
      // Keep the GET's delivery deadlines but let a started lookup finish into its own key.
      // In 5.96.2 cancelling during backoff can pause an already successful remount later.
      return fetchAssistantLanguages(projectId, persisted);
    },
    enabled: query => active && canReplay(query.state.error),
    subscribed: active,
    staleTime: LANGUAGE_STALE_TIME,
  });
  useRetirePausedQuery(client, queryKey, active);
  return result;
}

export function passageBriefingQueryKey(request: PassageBriefingRequest) {
  return [
    'assistant',
    'passage-briefing',
    ASSISTANT_WEB_REQUEST_VERSION,
    request.projectId,
    request.bookCode,
    request.chapter,
    request.activeVerse,
    request.outputLanguage,
    request.grounding,
    request.ignoreCache,
    request.persistentIgnoreCache,
    request.attempt,
  ] as const;
}

type ReadableAnswer = Pick<PassageBriefingData, 'source' | 'metadata'>;

// Never carry admission receipts or other signed state across attempts.
function readableAnswer(data?: ReadableAnswer | null): ReadableAnswer | undefined {
  return data?.source ? { source: data.source, metadata: data.metadata } : undefined;
}

interface PassageBriefingAttempt {
  previous?: ReadableAnswer;
  nonce: number;
  forceFresh: boolean;
  cancelled: boolean;
}

const INITIAL_ATTEMPT: PassageBriefingAttempt = {
  nonce: 0,
  forceFresh: false,
  cancelled: false,
};

export function passageBriefingAttemptQueryKey(request: PassageBriefingBaseRequest) {
  return [
    'assistant',
    'passage-briefing-attempt',
    ASSISTANT_WEB_REQUEST_VERSION,
    request.projectId,
    request.bookCode,
    request.chapter,
    request.activeVerse,
    request.outputLanguage,
    request.grounding,
    request.ignoreCache,
  ] as const;
}

export function usePassageBriefingAttempt(
  request: PassageBriefingBaseRequest
): PassageBriefingAttempt {
  const attempt = useQuery({
    queryKey: passageBriefingAttemptQueryKey(request),
    queryFn: () => Promise.resolve(INITIAL_ATTEMPT),
    initialData: INITIAL_ATTEMPT,
    enabled: false,
    staleTime: Infinity,
    gcTime: ASSISTANT_QUERY_DEFAULTS.gcTime,
  });
  return attempt.data;
}

export function startPassageBriefingAttempt(
  queryClient: QueryClient,
  request: PassageBriefingBaseRequest,
  forceFresh: boolean,
  displayed?: ReadableAnswer | null
): void {
  queryClient.setQueryData<PassageBriefingAttempt>(
    passageBriefingAttemptQueryKey(request),
    previous => ({
      nonce: (previous?.nonce ?? 0) + 1,
      forceFresh,
      cancelled: false,
      previous: readableAnswer(displayed),
    })
  );
}

function markPassageBriefingAttemptCancelled(
  queryClient: QueryClient,
  request: PassageBriefingRequest
): void {
  const baseRequest: PassageBriefingBaseRequest = {
    projectId: request.projectId,
    bookCode: request.bookCode,
    chapter: request.chapter,
    activeVerse: request.activeVerse,
    outputLanguage: request.outputLanguage,
    grounding: request.grounding,
    ignoreCache: request.persistentIgnoreCache,
  };
  queryClient.setQueryData<PassageBriefingAttempt>(
    passageBriefingAttemptQueryKey(baseRequest),
    previous => {
      const current = previous ?? INITIAL_ATTEMPT;
      return current.nonce === request.attempt ? { ...current, cancelled: true } : current;
    }
  );
}

export function selectedPassageBriefingRequest(
  queryClient: QueryClient,
  request: PassageBriefingBaseRequest
): PassageBriefingRequest {
  const attempt =
    queryClient.getQueryData<PassageBriefingAttempt>(passageBriefingAttemptQueryKey(request)) ??
    INITIAL_ATTEMPT;
  return {
    ...request,
    ignoreCache: request.ignoreCache || attempt.forceFresh,
    attempt: attempt.nonce,
    persistentIgnoreCache: request.ignoreCache,
  };
}

export function passageBriefingQueryOptions(
  queryClient: QueryClient,
  request: PassageBriefingRequest
) {
  const queryKey = passageBriefingQueryKey(request);
  const attemptKey = passageBriefingAttemptQueryKey({
    ...request,
    ignoreCache: request.persistentIgnoreCache,
  });
  const oneShotBypass = request.ignoreCache && !request.persistentIgnoreCache;
  return queryOptions({
    ...ASSISTANT_QUERY_DEFAULTS,
    queryKey,
    queryFn: async context => {
      const query = queryClient.getQueryCache().find({ queryKey });
      const checkDemand = () => {
        // Selection can change before React detaches the old observer, including
        // while waiting for admission. Never cancel a replacement cache entry.
        if (queryClient.getQueryCache().find({ queryKey }) !== query)
          throw new CancelledError({ revert: true });
        const selected =
          queryClient.getQueryData<PassageBriefingAttempt>(attemptKey) ?? INITIAL_ATTEMPT;
        requireDemand(
          queryClient,
          queryKey,
          selected.cancelled || selected.nonce !== request.attempt
        );
      };
      checkDemand();
      // A background refresh can replace cached content before any panel displays it.
      // Keep only its read-only text on this exact selection until the first authoritative
      // update, including an empty replacement. Late streams cannot modify newer selections.
      let awaitingContent = true;
      const publish = (data: PassageBriefingData) => {
        if (!query || queryClient.getQueryCache().get(query.queryHash) !== query) return;
        if (awaitingContent) {
          awaitingContent = !!data.awaitingContent;
          const previous = awaitingContent
            ? readableAnswer(queryClient.getQueryData<PassageBriefingData>(queryKey))
            : undefined;
          queryClient.setQueryData<PassageBriefingAttempt>(attemptKey, selected => {
            if (selected?.nonce !== request.attempt) return undefined;
            if (awaitingContent ? !previous : !selected.previous) return undefined;
            return { ...selected, previous };
          });
        }
        queryClient.setQueryData<PassageBriefingData>(queryKey, data);
      };
      // Ordinary paid work deliberately outlives an observer. A private cache-bypass attempt
      // has no shared artifact to preserve, so TanStack may stop it when its last observer leaves.
      if (!request.ignoreCache)
        return streamPassageBriefing(request, publish, undefined, checkDemand);
      const signal = context.signal;
      // TanStack rolls a cancelled query back to its preceding status and data. Keep this
      // terminal fact beside the durable selected-attempt identity so a partial stream cannot
      // masquerade as a reusable success after the panel remounts.
      const markCancelled = () => markPassageBriefingAttemptCancelled(queryClient, request);
      signal.addEventListener('abort', markCancelled, { once: true });
      try {
        return await streamPassageBriefing(request, publish, signal, checkDemand);
      } finally {
        signal.removeEventListener('abort', markCancelled);
      }
    },
    // A successful Force-fresh attempt is a reusable private artifact for this attempt identity.
    // Only another button click advances the nonce and authorizes another bypass request.
    staleTime: request.persistentIgnoreCache
      ? 0
      : oneShotBypass
        ? Infinity
        : ASSISTANT_QUERY_DEFAULTS.staleTime,
    retry: request.ignoreCache ? false : ASSISTANT_QUERY_DEFAULTS.retry,
    refetchOnMount: request.persistentIgnoreCache ? 'always' : !oneShotBypass,
    refetchOnReconnect: request.ignoreCache ? false : ASSISTANT_QUERY_DEFAULTS.refetchOnReconnect,
  });
}

export function usePassageBriefing(
  queryClient: QueryClient,
  request: PassageBriefingRequest,
  enabled: boolean
): UseQueryResult<PassageBriefingData> {
  const assistantEnabled = useFeatureFlag('assistant');
  const queryKey = passageBriefingQueryKey(request);
  const active = assistantEnabled && enabled;
  const result = useQuery({
    ...passageBriefingQueryOptions(queryClient, request),
    subscribed: active,
    enabled: query =>
      active && (!query.state.error || (!request.ignoreCache && canReplay(query.state.error))),
  });
  useRetirePausedQuery(queryClient, queryKey, active);
  return result;
}

export function useSuccessorBriefing(
  client: QueryClient,
  base: PassageBriefingBaseRequest,
  enabled: boolean
) {
  const attempt = usePassageBriefingAttempt(base);
  const request = selectedPassageBriefingRequest(client, base);
  usePassageBriefing(client, request, enabled && !attempt.cancelled && !request.ignoreCache);
}
