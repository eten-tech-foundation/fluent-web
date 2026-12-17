import { CancelledError } from '@tanstack/react-query';
import { z } from 'zod';

import { config } from '@/lib/config';

import { ASSISTANT_ACTIONS } from './assistant.actions';
import { fetchWithAssistantAdmission } from './assistant.admission';
import {
  assistantDelivery,
  assistantFrames,
  assistantResponseJson,
  malformedStream,
  AssistantUtf8Size,
  type AssistantDelivery,
} from './assistant.stream';
import { briefingIntegrityMetadataSchema } from './assistant.turn.types';
import {
  AssistantBriefingError,
  BRIEFING_LIMITS,
  type AssistantFailureCode,
  type AssistantLanguagesResponse,
  type PassageBriefingData,
  type PassageBriefingRequest,
} from './assistant.types';

const languageCodeSchema = z.string().min(1).max(20);
const languagesResponseSchema = z
  .object({
    languages: z
      .array(z.object({ code: languageCodeSchema, displayName: z.string().min(1).max(100) }))
      .max(100),
    defaultLanguage: languageCodeSchema,
    englishFallback: languageCodeSchema,
  })
  .superRefine((value, context) => {
    const codes = new Set(value.languages.map(language => language.code));
    if (!codes.has(value.defaultLanguage) || !codes.has(value.englishFallback)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Unknown default language' });
    }
  });

const startedSchema = z.object({
  type: z.literal('briefing_started'),
  attemptId: z.string().min(1).max(100),
  operationVersion: z.string().min(1).max(64),
  cacheEpoch: z.string().min(1).max(64),
  outputContractVersion: z.string().min(1).max(64),
  references: z.array(z.string().min(1).max(100)).max(1000),
});
const deltaSchema = z.object({ type: z.literal('briefing_delta'), delta: z.string() });
const replaceSchema = z.object({ type: z.literal('briefing_replace'), markdown: z.string() });
const completeSchema = z.object({
  type: z.literal('briefing_complete'),
  markdown: z.string(),
  operationVersion: z.string().min(1).max(64),
  cacheEpoch: z.string().min(1).max(64),
  outputContractVersion: z.string().min(1).max(64),
  outputLanguage: languageCodeSchema,
  cacheHit: z.boolean().optional(),
});
const errorSchema = z.object({
  type: z.literal('briefing_error'),
  code: z.string().min(1).max(64),
  retryable: z.boolean(),
  retryAfter: z.number().int().nonnegative().optional(),
});
// A malformed optional hint must not discard a denial or an exhausted admission.
const httpErrorSchema = z.object({
  code: errorSchema.shape.code.optional().catch(undefined),
  retryable: errorSchema.shape.retryable.optional().catch(undefined),
  retryAfter: errorSchema.shape.retryAfter.catch(undefined),
});
const streamEventSchema = z.discriminatedUnion('type', [
  startedSchema,
  deltaSchema,
  replaceSchema,
  completeSchema,
  errorSchema,
]);

type StreamEvent = z.infer<typeof streamEventSchema>;

const FAILURE_CODES = new Set<AssistantFailureCode>([
  'invalid_request',
  'invalid_configuration',
  'unsupported_language',
  'context_too_large',
  'response_safety_limit',
  'rate_limited',
  'generation_busy',
  'timed_out',
  'temporarily_unavailable',
  'malformed_upstream_response',
]);

function normalizedFailure(code: string): AssistantFailureCode {
  return FAILURE_CODES.has(code as AssistantFailureCode)
    ? (code as AssistantFailureCode)
    : 'temporarily_unavailable';
}

export function buildPassageBriefingBody(request: PassageBriefingRequest): Record<string, unknown> {
  return {
    actions: ASSISTANT_ACTIONS,
    bookCode: request.bookCode,
    chapter: request.chapter,
    activeVerse: request.activeVerse,
    outputLanguage: request.outputLanguage,
    ...(request.grounding === null ? {} : { grounding: request.grounding }),
    ...(request.ignoreCache ? { ignore_cache: true } : {}),
  };
}

async function responseFailure(
  response: Response,
  delivery: AssistantDelivery,
  admissionChecked = false
): Promise<AssistantBriefingError> {
  // Keep the HTTP classification even if the optional details never arrive.
  let code =
    response.status === 429
      ? 'rate_limited'
      : response.status === 413
        ? 'context_too_large'
        : response.status === 400
          ? 'invalid_request'
          : 'temporarily_unavailable';
  let retryable = response.status === 408 || response.status === 429 || response.status >= 500;
  let retryAfterSeconds: number | undefined;
  try {
    const parsed = httpErrorSchema.parse(await assistantResponseJson(response, delivery));
    code = parsed.code ?? code;
    retryable = retryable && parsed.retryable !== false;
    retryAfterSeconds = parsed.retryAfter;
  } catch (failure) {
    if (retryable && failure instanceof AssistantBriefingError && failure.code === 'timed_out')
      throw failure;
    // Never surface an arbitrary server body or upstream/provider detail.
  }
  // Only the briefing POST passed through the bounded admission loop.
  const exhausted =
    admissionChecked && response.status === 429 && code === 'generation_busy' && retryable;
  return new AssistantBriefingError(
    normalizedFailure(code),
    retryable,
    retryAfterSeconds,
    exhausted ? 'admission_exhausted' : undefined
  );
}

export async function fetchAssistantLanguages(
  projectId: number,
  persistedSelection: string | null,
  signal?: AbortSignal
): Promise<AssistantLanguagesResponse> {
  const delivery = assistantDelivery(signal);
  try {
    const url = new URL(`${config.api.url}/projects/${String(projectId)}/assistant/languages`);
    if (persistedSelection) url.searchParams.set('selected', persistedSelection);
    const response = await delivery.wait(
      fetch(url, {
        credentials: 'include',
        signal: delivery.signal,
      })
    );
    delivery.activity();
    if (!response.ok) throw await responseFailure(response, delivery);
    let body: unknown;
    try {
      body = await assistantResponseJson(response, delivery);
    } catch (error) {
      if (error instanceof AssistantBriefingError) throw error;
      throw malformedStream();
    }
    const parsed = languagesResponseSchema.safeParse(body);
    if (!parsed.success) throw malformedStream();
    return parsed.data;
  } catch (error) {
    if (error instanceof AssistantBriefingError) throw error;
    throw new AssistantBriefingError('network_error', true);
  } finally {
    delivery.close();
  }
}

export async function* parseAssistantEventStream(
  body: ReadableStream<Uint8Array>,
  delivery?: AssistantDelivery
): AsyncGenerator<StreamEvent & Record<string, unknown>> {
  for await (const raw of assistantFrames(body, delivery)) {
    const event = streamEventSchema.safeParse(raw);
    if (!event.success) throw malformedStream();
    yield { ...(raw as Record<string, unknown>), ...event.data };
  }
}

function commitIntegrity(
  current: PassageBriefingData,
  event: Record<string, unknown>
): PassageBriefingData {
  if (event.continuationUnavailable !== undefined) {
    if (
      event.continuationUnavailable !== 'temporarily_unavailable' &&
      event.continuationUnavailable !== 'context_too_large'
    )
      throw malformedStream();
    if (
      event.contextReceipt !== undefined ||
      event.prefix !== undefined ||
      event.protocol !== undefined
    )
      throw malformedStream();
    return {
      ...current,
      integrity: undefined,
      continuationUnavailable: event.continuationUnavailable,
    };
  }
  if (
    event.protocol === undefined &&
    event.contextReceipt === undefined &&
    event.prefix === undefined &&
    event.operationId === undefined
  ) {
    if (current.integrity) throw malformedStream();
    return current;
  }
  if (current.continuationUnavailable) throw malformedStream();
  const parsed = briefingIntegrityMetadataSchema.safeParse({
    protocol: event.protocol,
    contextReceipt: event.contextReceipt,
    operationId: event.operationId,
    prefix: event.prefix,
  });
  if (!parsed.success || !parsed.data.prefix) throw malformedStream();
  const metadata = parsed.data;
  const prefix = parsed.data.prefix;
  const previous = current.integrity;
  if (!previous && event.type !== 'briefing_started') throw malformedStream();
  const complete = event.type === 'briefing_complete';
  const expected =
    event.type === 'briefing_started'
      ? 0
      : (previous?.prefix.sequence ?? 0) +
        (event.type === 'briefing_delta' || event.type === 'briefing_replace' ? 1 : 0);
  if (
    metadata.operationId !== current.metadata?.attemptId ||
    (previous && metadata.contextReceipt !== previous.contextReceipt) ||
    prefix.sequence !== expected ||
    prefix.complete !== complete
  )
    throw malformedStream();
  return {
    ...current,
    integrity: {
      contextReceipt: metadata.contextReceipt,
      operationId: metadata.operationId,
      prefix: { ...prefix, markdown: current.source },
    },
  };
}

export async function streamPassageBriefing(
  request: PassageBriefingRequest,
  publish: (data: PassageBriefingData) => void,
  signal?: AbortSignal,
  beforeAdmissionRetry?: () => void
): Promise<PassageBriefingData> {
  const delivery = assistantDelivery(signal);
  let accepted = false;
  try {
    let response: Response;
    try {
      response = await delivery.wait(
        fetchWithAssistantAdmission(
          `${config.api.url}/projects/${String(request.projectId)}/assistant/briefing`,
          {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildPassageBriefingBody(request)),
            signal: delivery.signal,
          },
          delivery,
          beforeAdmissionRetry
        )
      );
      delivery.activity();
    } catch (error) {
      if (error instanceof AssistantBriefingError || error instanceof CancelledError) throw error;
      throw new AssistantBriefingError('network_error', true);
    }
    if (!response.ok) throw await responseFailure(response, delivery, true);
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
      throw new AssistantBriefingError('malformed_upstream_response', true);
    }

    accepted = true;
    let current: PassageBriefingData = {
      source: '',
      phase: 'streaming',
      awaitingContent: true,
      metadata: null,
      outputLanguage: request.outputLanguage,
      cacheHit: false,
    };
    publish(current);
    const size = new AssistantUtf8Size();
    let started = false;
    let completed = false;
    for await (const event of parseAssistantEventStream(response.body, delivery)) {
      if (completed) throw new AssistantBriefingError('malformed_upstream_response', true);
      if (event.type === 'briefing_started') {
        if (started) throw new AssistantBriefingError('malformed_upstream_response', true);
        started = true;
        current = {
          ...current,
          metadata: {
            attemptId: event.attemptId,
            operationVersion: event.operationVersion,
            cacheEpoch: event.cacheEpoch,
            outputContractVersion: event.outputContractVersion,
            references: event.references,
          },
        };
      } else if (event.type === 'briefing_delta' || event.type === 'briefing_replace') {
        if (!started) throw new AssistantBriefingError('malformed_upstream_response', true);
        current = {
          ...current,
          awaitingContent:
            current.awaitingContent && event.type === 'briefing_delta' && !event.delta,
          source: event.type === 'briefing_replace' ? event.markdown : current.source + event.delta,
        };
        const answerBytes =
          event.type === 'briefing_replace'
            ? size.replace(event.markdown)
            : size.append(event.delta);
        if (answerBytes > BRIEFING_LIMITS.sourceBytes)
          throw new AssistantBriefingError('response_safety_limit', false);
      } else if (event.type === 'briefing_error') {
        if (!started) throw new AssistantBriefingError('malformed_upstream_response', true);
        commitIntegrity(current, event);
        throw new AssistantBriefingError(
          normalizedFailure(event.code),
          event.retryable,
          event.retryAfter
        );
      } else {
        if (
          !started ||
          current.metadata === null ||
          current.source !== event.markdown ||
          current.metadata.operationVersion !== event.operationVersion ||
          current.metadata.cacheEpoch !== event.cacheEpoch ||
          current.metadata.outputContractVersion !== event.outputContractVersion ||
          request.outputLanguage !== event.outputLanguage
        ) {
          throw new AssistantBriefingError('malformed_upstream_response', true);
        }
        completed = true;
        current = {
          ...current,
          phase: 'complete',
          awaitingContent: false,
          cacheHit: event.cacheHit === true,
        };
      }
      current = commitIntegrity(current, event);
      // Completion becomes observable only after the stream closes cleanly. Until then a trailing
      // event, truncated frame, or reader failure can still invalidate the provider response.
      if (!completed) publish(current);
    }
    if (current.phase !== 'complete') throw new AssistantBriefingError('stream_incomplete', true);
    publish(current);
    return current;
  } catch (error) {
    if (!accepted) throw error;
    // Even a stream that delivered no frames or retracted its whole answer may have cost work.
    const failure = error instanceof AssistantBriefingError ? error : malformedStream();
    throw new AssistantBriefingError(
      failure.code,
      failure.retryable,
      failure.retryAfterSeconds,
      'accepted_stream'
    );
  } finally {
    delivery.close();
  }
}
