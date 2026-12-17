import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ASSISTANT_ACTIONS } from './assistant.actions';
import {
  buildPassageBriefingBody,
  fetchAssistantLanguages,
  parseAssistantEventStream,
  streamPassageBriefing,
} from './assistant.client';
import { ASSISTANT_QUERY_DEFAULTS } from './assistant.queries';
import { AssistantBriefingError, type PassageBriefingRequest } from './assistant.types';

const encoder = new TextEncoder();
const request: PassageBriefingRequest = {
  projectId: 17,
  bookCode: 'JHN',
  chapter: 3,
  activeVerse: 16,
  outputLanguage: 'en',
  grounding: null,
  ignoreCache: false,
  attempt: 0,
  persistentIgnoreCache: false,
};
const started = {
  type: 'briefing_started',
  attemptId: 'attempt-1',
  operationVersion: 'passage-briefing-v1',
  cacheEpoch: '1',
  outputContractVersion: 'fluent-widgets-v1',
  references: ['JHN 3:16'],
};
const complete = {
  type: 'briefing_complete',
  markdown: 'Hello world',
  operationVersion: 'passage-briefing-v1',
  cacheEpoch: '1',
  outputContractVersion: 'fluent-widgets-v1',
  outputLanguage: 'en',
};

function frame(event: { type: string } & Record<string, unknown>): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function byteStream(chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

function streamThenFail(source: string): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream({
    pull(controller) {
      if (!sent) {
        sent = true;
        controller.enqueue(encoder.encode(source));
        return;
      }
      controller.error(new Error('reader failed after terminal event'));
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const events = [];
  for await (const event of parseAssistantEventStream(stream)) events.push(event);
  return events;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Assistant API client', () => {
  it('retries a disconnected language body but rejects corrupt JSON, encoding and schema', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const languages = {
      languages: [{ code: 'hi', displayName: 'Hindi' }],
      defaultLanguage: 'hi',
      englishFallback: 'hi',
    };
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode('{"languages":'));
              controller.error(new TypeError('connection closed'));
            },
          })
        )
      )
      .mockResolvedValueOnce(Response.json(languages));
    const discover = () =>
      client.fetchQuery({
        ...ASSISTANT_QUERY_DEFAULTS,
        queryKey: ['languages'],
        staleTime: 0,
        queryFn: () => fetchAssistantLanguages(1, null),
      });
    try {
      const pending = discover();
      await vi.advanceTimersByTimeAsync(1000);
      await expect(pending).resolves.toEqual(languages);
      expect(fetcher).toHaveBeenCalledTimes(2);
      for (const body of ['{', new Uint8Array([0xff]), '{}']) {
        fetcher.mockResolvedValueOnce(new Response(body));
        await expect(discover()).rejects.toMatchObject({ code: 'malformed_upstream_response' });
      }
      expect(fetcher).toHaveBeenCalledTimes(5);
    } finally {
      client.clear();
    }
  });

  it.each([400, 401, 403, 413])('never retries HTTP %s even if its body stalls', async status => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(new ReadableStream(), { status }));
    try {
      for (const [key, queryFn] of [
        ['languages', () => fetchAssistantLanguages(1, null)],
        ['briefing', () => streamPassageBriefing(request, () => undefined)],
      ] as const) {
        const pending = client.fetchQuery<unknown>({
          ...ASSISTANT_QUERY_DEFAULTS,
          queryKey: [key],
          queryFn,
        });
        const denial = expect(pending).rejects.toMatchObject({
          retryable: false,
          code:
            status === 413
              ? 'context_too_large'
              : status === 400
                ? 'invalid_request'
                : 'temporarily_unavailable',
        });
        await vi.advanceTimersByTimeAsync(600_000);
        await denial;
      }
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      client.clear();
    }
  });

  it('builds selector-only requests and sends bounded diagnostics only when active', () => {
    expect(buildPassageBriefingBody(request)).toEqual({
      actions: ASSISTANT_ACTIONS,
      bookCode: 'JHN',
      chapter: 3,
      activeVerse: 16,
      outputLanguage: 'en',
    });
    const diagnostic = buildPassageBriefingBody({
      ...request,
      grounding: 'english',
      ignoreCache: true,
    });
    expect(diagnostic).toEqual({
      actions: ASSISTANT_ACTIONS,
      bookCode: 'JHN',
      chapter: 3,
      activeVerse: 16,
      outputLanguage: 'en',
      grounding: 'english',
      ignore_cache: true,
    });
    expect(JSON.stringify(diagnostic)).not.toMatch(/source|target|draft|provider|instruction/i);
  });

  it('parses every byte-boundary split, CRLF, comments, and multiline data', async () => {
    const source = `: keepalive\r\nevent: briefing_started\r\ndata: ${JSON.stringify(started)}\r\n\r\n`;
    for (let split = 0; split <= source.length; split += 1) {
      await expect(
        collect(byteStream([source.slice(0, split), source.slice(split)]))
      ).resolves.toEqual([started]);
    }
    const multiline =
      'event: briefing_delta\ndata: {"type":"briefing_delta",\ndata: "delta":"x"}\n\n';
    await expect(collect(byteStream([multiline]))).resolves.toEqual([
      { type: 'briefing_delta', delta: 'x' },
    ]);
  });

  it('publishes accumulated deltas under its own bounded delivery signal', async () => {
    let init: RequestInit | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, requestInit) => {
      init = requestInit;
      return Promise.resolve(
        new Response(
          byteStream([
            frame(started),
            frame({ type: 'briefing_delta', delta: 'Hello ' }),
            frame({ type: 'briefing_delta', delta: 'world' }),
            frame(complete),
          ]),
          { headers: { 'Content-Type': 'text/event-stream' } }
        )
      );
    });
    const updates: string[] = [];
    const result = await streamPassageBriefing(request, data => updates.push(data.source));

    expect(updates).toContain('Hello ');
    expect(updates).toContain('Hello world');
    expect(result).toMatchObject({ source: 'Hello world', phase: 'complete', cacheHit: false });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('passes an explicitly authorized private-attempt cancellation signal to fetch', async () => {
    const controller = new AbortController();
    let receivedSignal: AbortSignal | null | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      receivedSignal = init?.signal;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      });
    });

    const result = streamPassageBriefing(request, () => undefined, controller.signal);
    expect(receivedSignal).toBeInstanceOf(AbortSignal);
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: 'network_error', retryable: true });
  });

  it('accepts a purple-wash fact only from an explicit completed cacheHit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        byteStream([
          frame(started),
          frame({ type: 'briefing_delta', delta: 'Hello world' }),
          frame({ ...complete, cacheHit: true }),
        ]),
        { headers: { 'Content-Type': 'text/event-stream' } }
      )
    );
    await expect(streamPassageBriefing(request, () => undefined)).resolves.toMatchObject({
      cacheHit: true,
    });
  });

  it('never publishes completion before terminal stream validation succeeds', async () => {
    const terminal = frame({ ...complete, cacheHit: true });
    const prefix = frame(started) + frame({ type: 'briefing_delta', delta: 'Hello world' });
    const invalidStreams = [
      byteStream([prefix, terminal, frame({ type: 'briefing_delta', delta: 'trailing' })]),
      byteStream([prefix, terminal, 'event: briefing_delta\ndata: {"type":"briefing_delta"']),
      streamThenFail(prefix + terminal),
    ];
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    for (const body of invalidStreams) {
      fetchMock.mockResolvedValueOnce(
        new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
      );
      const publications: Array<{ phase: string; cacheHit: boolean }> = [];
      await expect(
        streamPassageBriefing(request, data => {
          publications.push({ phase: data.phase, cacheHit: data.cacheHit });
        })
      ).rejects.toBeDefined();
      expect(publications).not.toContainEqual(expect.objectContaining({ phase: 'complete' }));
      expect(publications).not.toContainEqual(expect.objectContaining({ cacheHit: true }));
    }
  });

  it('maps the API retryAfter wire field into the internal retry delay', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        byteStream([
          frame(started),
          frame({
            type: 'briefing_error',
            code: 'rate_limited',
            retryable: true,
            retryAfter: 17,
          }),
        ]),
        { headers: { 'Content-Type': 'text/event-stream' } }
      )
    );
    await expect(streamPassageBriefing(request, () => undefined)).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 17,
      replayBlockedBy: 'accepted_stream',
    });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'rate_limited', retryable: true, retryAfter: 9 }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await expect(streamPassageBriefing(request, () => undefined)).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 9,
      replayBlockedBy: undefined,
    });
  });

  it('blocks automatic replay from SSE acceptance, including empty and retracted output', async () => {
    for (const chunks of [
      [],
      [
        frame(started),
        frame({ type: 'briefing_delta', delta: 'partial' }),
        frame({ type: 'briefing_replace', markdown: '' }),
      ],
    ]) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(byteStream(chunks), { headers: { 'Content-Type': 'text/event-stream' } })
      );
      const updates: string[] = [];
      await expect(
        streamPassageBriefing(request, data => updates.push(data.source))
      ).rejects.toMatchObject({
        code: 'stream_incomplete',
        retryable: true,
        replayBlockedBy: 'accepted_stream',
      });
      expect(updates.at(-1)).toBe('');
    }
  });

  it('preserves denial and admission exhaustion separately from ordinary rate limits', async () => {
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ code: 'temporarily_unavailable', retryable: true }, { status: 403 })
      )
      .mockResolvedValueOnce(
        Response.json(
          { code: 'generation_busy', retryable: true, retryAfter: 121 },
          { status: 429 }
        )
      );
    await expect(streamPassageBriefing(request, () => undefined)).rejects.toMatchObject({
      retryable: false,
    });
    await expect(streamPassageBriefing(request, () => undefined)).rejects.toMatchObject({
      code: 'generation_busy',
      retryable: true,
      replayBlockedBy: 'admission_exhausted',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('rejects provider errors, invalid ordering, completion mismatches, and unexpected EOF', async () => {
    const cases = [
      [frame(started), frame({ type: 'briefing_error', code: 'timed_out', retryable: true })],
      [frame({ type: 'briefing_delta', delta: 'before start' })],
      [frame(started), frame(started)],
      [frame(started), frame({ type: 'briefing_delta', delta: 'prefix' }), frame(complete)],
      [
        frame(started),
        frame({ type: 'briefing_delta', delta: 'Hello world' }),
        frame(complete),
        frame({ type: 'briefing_delta', delta: 'after complete' }),
      ],
      [frame(started), frame({ type: 'briefing_delta', delta: 'prefix' })],
    ];
    for (const chunks of cases) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(byteStream(chunks), { headers: { 'Content-Type': 'text/event-stream' } })
      );
      await expect(streamPassageBriefing(request, () => undefined)).rejects.toBeInstanceOf(
        AssistantBriefingError
      );
    }
  });
});
