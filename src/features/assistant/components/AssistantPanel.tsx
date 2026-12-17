import { useEffect, useLayoutEffect, useMemo, useState } from 'react';

import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { LoaderCircle, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useFeatureFlag } from '@/features/flags';

import {
  assistantLanguagesQueryKey,
  passageBriefingQueryKey,
  useSuccessorBriefing,
  selectedPassageBriefingRequest,
  startPassageBriefingAttempt,
  useAssistantLanguages,
  usePassageBriefingAttempt,
  usePassageBriefing,
} from '../assistant.queries';
import {
  readAssistantIgnoreCache,
  readAssistantOutputLanguage,
  writeAssistantIgnoreCache,
  writeAssistantOutputLanguage,
} from '../assistant.storage';
import {
  AssistantBriefingError,
  type AssistantGroundingChoice,
  type PassageBriefingBaseRequest,
  type PassageBriefingContext,
  type PassageBriefingData,
  type PassageBriefingRequest,
} from '../assistant.types';

import { useAssistantConversation } from './AssistantConversationProvider';
import { AssistantConversationView, AssistantFailure } from './AssistantConversationView';
import { AssistantMarkdown } from './AssistantMarkdown';

const CONTEXT_DEBOUNCE_MS = 250;

function sameContext(left: PassageBriefingContext, right: PassageBriefingContext): boolean {
  return (
    left.projectId === right.projectId &&
    left.bookCode === right.bookCode &&
    left.chapter === right.chapter &&
    left.activeVerse === right.activeVerse
  );
}

function useDebouncedContext(context: PassageBriefingContext): PassageBriefingContext {
  const [debounced, setDebounced] = useState(context);
  useEffect(() => {
    if (sameContext(context, debounced)) return;
    const timeout = setTimeout(() => setDebounced(context), CONTEXT_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [context, debounced]);
  return debounced;
}

interface AssistantPanelProps {
  context: PassageBriefingContext;
  contextReady: boolean;
  contextError: boolean;
  onRetryContext?: () => void;
  nextContext: PassageBriefingContext | null;
  localForceOn: boolean;
  reference: string | null;
}

export function AssistantPanel({
  context,
  contextReady,
  contextError,
  onRetryContext,
  nextContext,
  localForceOn,
  reference,
}: AssistantPanelProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { owner, state: conversation } = useAssistantConversation();
  useLayoutEffect(() => {
    owner.navigate({ context, ready: contextReady, intent: owner.getSnapshot().intent });
  }, [owner, context, contextReady, conversation.intent]);
  const assistantEnabled = useFeatureFlag('assistant');
  // Storage is intentionally reread once when the active project changes.
  const persistedLanguage = useMemo(readAssistantOutputLanguage, [context.projectId]);
  const [languageProject, setLanguageProject] = useState<number | null>(null);
  const languages = useAssistantLanguages(context.projectId, persistedLanguage, assistantEnabled);
  const outputLanguage = conversation.outputLanguage;
  const setOutputLanguage = (language: string) => owner.configure(language);
  const [ignoreCache, setIgnoreCache] = useState(readAssistantIgnoreCache);
  const grounding = conversation.grounding;
  const setGrounding = (choice: AssistantGroundingChoice) =>
    owner.configure(outputLanguage, choice);
  const debouncedContext = useDebouncedContext(context);

  useEffect(() => {
    const response = languages.data;
    if (!response) return;
    const supported = response.languages.some(language => language.code === outputLanguage);
    if (languageProject !== context.projectId || !supported) {
      owner.configure(response.defaultLanguage);
      setLanguageProject(context.projectId);
    }
  }, [languages.data, outputLanguage, owner, languageProject, context.projectId]);

  useEffect(() => {
    if (!localForceOn && grounding !== 'configured') owner.configure(outputLanguage, 'configured');
  }, [localForceOn, grounding, owner, outputLanguage]);

  const diagnosticGrounding = localForceOn ? grounding : null;
  const storedIgnoreCache = localForceOn && ignoreCache;
  const baseRequest = useMemo<PassageBriefingBaseRequest>(
    () => ({
      ...debouncedContext,
      outputLanguage,
      grounding: diagnosticGrounding,
      ignoreCache: storedIgnoreCache,
    }),
    [debouncedContext, outputLanguage, diagnosticGrounding, storedIgnoreCache]
  );
  const selectedAttempt = usePassageBriefingAttempt(baseRequest);
  const request = useMemo<PassageBriefingRequest>(
    () => ({
      ...baseRequest,
      ignoreCache: baseRequest.ignoreCache || selectedAttempt.forceFresh,
      attempt: selectedAttempt.nonce,
      persistentIgnoreCache: baseRequest.ignoreCache,
    }),
    [baseRequest, selectedAttempt]
  );
  const contextIsCurrent = sameContext(context, debouncedContext);
  const showsBriefing =
    assistantEnabled &&
    languageProject === context.projectId &&
    contextReady &&
    contextIsCurrent &&
    !!languages.data &&
    !languages.isError &&
    outputLanguage !== '' &&
    !conversation.pinned;
  const wantsBriefing = showsBriefing && !selectedAttempt.cancelled;
  const briefing = usePassageBriefing(queryClient, request, wantsBriefing);
  useSuccessorBriefing(
    queryClient,
    { ...baseRequest, ...nextContext },
    wantsBriefing && !!nextContext && !request.ignoreCache && briefing.data?.phase === 'complete'
  );
  useEffect(() => {
    if (!owner.consumeRefresh()) return;
    startPassageBriefingAttempt(queryClient, baseRequest, false);
  }, [owner, conversation.refresh, queryClient, baseRequest]);
  useEffect(() => {
    if (
      contextReady &&
      contextIsCurrent &&
      request.outputLanguage === conversation.outputLanguage &&
      JSON.stringify(selectedPassageBriefingRequest(queryClient, baseRequest)) ===
        JSON.stringify(request)
    ) {
      owner.observeBriefing(briefing.data ?? null, conversation.generation);
    }
  }, [
    owner,
    briefing.data,
    contextReady,
    contextIsCurrent,
    request.outputLanguage,
    conversation.outputLanguage,
    conversation.generation,
    queryClient,
    baseRequest,
    request,
  ]);
  const current = conversation.pinned ?? conversation.briefing;
  const previous =
    !conversation.pinned && (!current || current.awaitingContent)
      ? selectedAttempt.previous
      : undefined;
  const displayedBriefing = previous ?? current;
  const languageKey = assistantLanguagesQueryKey(context.projectId, persistedLanguage);
  const briefingNotice = selectedAttempt.cancelled
    ? 'failed'
    : recoveryNotice(briefing, briefing.data?.phase === 'streaming');
  const languageNotice = showsBriefing && briefingNotice ? null : recoveryNotice(languages);

  const startAttempt = (action: 'forceFresh' | 'retry') => {
    if (!assistantEnabled || !contextReady || !contextIsCurrent) return;
    if (action === 'forceFresh') {
      owner.reset();
      owner.setDraft(conversation.draft);
      owner.consumeRefresh();
    }
    const forceFresh = action === 'forceFresh' || selectedAttempt.forceFresh;
    startPassageBriefingAttempt(queryClient, baseRequest, forceFresh, displayedBriefing);
  };

  const retryLanguages = () => {
    const state = queryClient.getQueryState(languageKey);
    if (assistantEnabled && state && (state.fetchStatus !== 'idle' || state.status === 'error'))
      void languages.refetch({ cancelRefetch: false });
  };

  const retryBriefing = () => {
    const live = selectedPassageBriefingRequest(queryClient, baseRequest);
    if (!showsBriefing || live.attempt !== request.attempt || owner.getSnapshot().pinned) return;
    const state = queryClient.getQueryState<PassageBriefingData>(passageBriefingQueryKey(live));
    if (!state) return;
    if (state.fetchStatus !== 'idle') {
      void briefing.refetch({ cancelRefetch: false });
    } else if (
      selectedAttempt.cancelled ||
      (state.status === 'error' &&
        (live.ignoreCache ||
          state.data?.phase === 'streaming' ||
          (state.error instanceof AssistantBriefingError &&
            state.error.replayBlockedBy === 'accepted_stream')))
    ) {
      // A terminal private or interrupted stream needs a distinct attempt. Selection is
      // synchronous, so a second click before React commits cannot allocate another one.
      startAttempt('retry');
    } else if (state.status === 'error') {
      void briefing.refetch({ cancelRefetch: false });
    }
  };

  const cacheHitWash =
    localForceOn &&
    contextReady &&
    contextIsCurrent &&
    current?.phase === 'complete' &&
    current.cacheHit;

  return (
    <div
      className={`border-border relative m-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border ${cacheHitWash ? 'bg-purple-100/70' : 'bg-background'}`}
      data-cache-hit={cacheHitWash ? 'true' : 'false'}
      style={{ height: 'calc(100% - 1.5rem)' }}
    >
      <div className='border-border border-b px-3 py-3'>
        {reference ? (
          <h2 className='text-foreground mb-2 text-sm font-bold'>{reference}</h2>
        ) : (
          <p className='text-muted-foreground mb-2 text-sm'>
            {contextError
              ? t('assistant.contextUnavailable', 'Passage context unavailable.')
              : t('assistant.resolving', 'Resolving passage…')}
          </p>
        )}
        <div className='flex items-center gap-2'>
          <label
            className='text-muted-foreground text-xs font-semibold'
            htmlFor='assistant-language'
          >
            {t('assistant.outputLanguage', 'Output language')}
          </label>
          <select
            aria-label={t('assistant.outputLanguageLabel', 'Assistant output language')}
            className='border-input bg-background min-w-0 flex-1 rounded-md border px-2 py-1 text-sm'
            disabled={!languages.data || languages.isError}
            id='assistant-language'
            value={outputLanguage}
            onChange={event => {
              setOutputLanguage(event.target.value);
              writeAssistantOutputLanguage(event.target.value);
            }}
          >
            {!languages.data && <option value=''>{t('assistant.loading', 'Loading…')}</option>}
            {languages.data?.languages.map(language => (
              <option key={language.code} value={language.code}>
                {language.displayName}
              </option>
            ))}
          </select>
        </div>
      </div>

      <AssistantConversationView
        enabled={
          assistantEnabled &&
          contextReady &&
          contextIsCurrent &&
          !previous &&
          (!!languages.data || !!conversation.pinned)
        }
      >
        {(submit, questionsEnabled) => (
          <>
            {contextError && onRetryContext && (
              <button
                className='text-destructive border-destructive rounded-md border px-2 py-1 text-sm'
                type='button'
                onClick={onRetryContext}
              >
                <RefreshCw aria-hidden='true' className='mr-1 inline size-4' />
                {t('assistant.retryContext', 'Reload passage context')}
              </button>
            )}
            {assistantEnabled && languageNotice && (
              <ResourceRecovery
                key={JSON.stringify([languageKey, languageNotice])}
                languages
                error={languages.error}
                notice={languageNotice}
                onRetry={retryLanguages}
              />
            )}
            {assistantEnabled &&
              contextReady &&
              contextIsCurrent &&
              outputLanguage &&
              displayedBriefing?.source && (
                <AssistantMarkdown
                  outputContractVersion={displayedBriefing.metadata?.outputContractVersion ?? null}
                  source={displayedBriefing.source}
                  onSuggestedQuestion={questionsEnabled ? submit : undefined}
                />
              )}
            {!conversation.pinned &&
              assistantEnabled &&
              !languageNotice &&
              !briefingNotice &&
              contextReady &&
              outputLanguage &&
              (!contextIsCurrent ||
                (briefing.isFetching && briefing.data?.phase !== 'complete')) && (
                <p className='text-muted-foreground flex items-center gap-2 text-sm' role='status'>
                  <LoaderCircle aria-hidden='true' className='size-4 animate-spin' />
                  {t('assistant.preparing', 'Preparing this passage briefing…')}
                </p>
              )}
            {showsBriefing && briefingNotice && (
              <ResourceRecovery
                key={JSON.stringify([passageBriefingQueryKey(request), briefingNotice])}
                error={briefing.error}
                notice={briefingNotice}
                onRetry={retryBriefing}
              />
            )}
          </>
        )}
      </AssistantConversationView>

      {localForceOn && (
        <div
          className='border-primary/30 bg-background fixed right-4 bottom-4 z-50 w-64 rounded-lg border p-3 text-xs shadow-lg'
          data-testid='assistant-debug-controls'
        >
          <p className='mb-2 font-bold'>{t('assistant.debug', 'Assistant debug')}</p>
          <button
            className='border-input hover:bg-muted mb-3 w-full rounded-md border px-2 py-1.5 font-semibold'
            disabled={
              !contextReady ||
              !contextIsCurrent ||
              !outputLanguage ||
              !assistantEnabled ||
              !languages.data ||
              languages.isError
            }
            type='button'
            onClick={() => startAttempt('forceFresh')}
          >
            {t('assistant.forceFresh', 'Force fresh generation')}
          </button>
          <label className='mb-3 flex items-center gap-2'>
            <input
              checked={ignoreCache}
              type='checkbox'
              onChange={event => {
                setIgnoreCache(event.target.checked);
                writeAssistantIgnoreCache(event.target.checked);
              }}
            />
            {t('assistant.ignoreCache', 'Ignore cache')}
          </label>
          <label className='block font-semibold' htmlFor='assistant-grounding'>
            {t('assistant.grounding', 'Grounding resources')}
          </label>
          <select
            className='border-input bg-background mt-1 w-full rounded-md border px-2 py-1'
            id='assistant-grounding'
            value={grounding}
            onChange={event => setGrounding(event.target.value as AssistantGroundingChoice)}
          >
            <option value='configured'>{t('assistant.configured', 'Configured behavior')}</option>
            <option value='output_language'>
              {t('assistant.sameLanguage', 'Same language as output')}
            </option>
            <option value='english'>{t('assistant.englishResources', 'English resources')}</option>
          </select>
        </div>
      )}
    </div>
  );
}

type RecoveryNotice = 'paused' | 'retrying' | 'failed';

function recoveryNotice(
  query: Pick<UseQueryResult, 'fetchStatus' | 'failureReason' | 'isError'>,
  streaming = false
): RecoveryNotice | null {
  if (query.fetchStatus === 'paused') return 'paused';
  // A partial setQueryData preserves the preceding failureReason during a native retry.
  if (query.fetchStatus === 'fetching')
    return !streaming && query.failureReason ? 'retrying' : null;
  return query.isError ? 'failed' : null;
}

function ResourceRecovery({
  notice,
  error,
  languages = false,
  onRetry,
}: {
  notice: RecoveryNotice;
  error: Error | null;
  languages?: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const [acknowledged, setAcknowledged] = useState(false);
  const failure = error instanceof AssistantBriefingError ? error : null;
  const terminal = notice === 'failed';
  const retryable =
    !terminal || (failure?.retryable !== false && failure?.code !== 'invalid_configuration');
  let message;
  if (notice === 'paused') {
    message = acknowledged
      ? t('assistant.stillOffline', 'Still offline. The request will resume when you reconnect.')
      : t('assistant.offline', 'You’re offline. The request will resume when you reconnect.');
  } else if (notice === 'retrying') {
    message = acknowledged
      ? t('assistant.retryInProgress', 'Retry already in progress.')
      : t('assistant.retrying', 'The request failed. Retrying automatically…');
  } else if (languages && failure?.code !== 'invalid_configuration') {
    message = t('assistant.languagesUnavailable', 'Assistant languages are unavailable right now.');
  }
  return (
    <div className='flex flex-wrap items-center gap-2' role={terminal ? 'alert' : 'status'}>
      {message ? (
        <p className='text-destructive text-sm'>{message}</p>
      ) : (
        <AssistantFailure
          error={failure ?? new AssistantBriefingError('stream_incomplete', true)}
          operation='briefing'
        />
      )}
      {retryable && (
        <button
          className='text-destructive border-destructive shrink-0 rounded-md border px-2 py-1 text-sm'
          type='button'
          onClick={() => {
            onRetry();
            setAcknowledged(true);
          }}
        >
          <RefreshCw aria-hidden='true' className='mr-1 inline size-4' />
          {languages
            ? t('assistant.retryLanguages', 'Retry languages')
            : t('assistant.retry', 'Retry')}
        </button>
      )}
    </div>
  );
}
