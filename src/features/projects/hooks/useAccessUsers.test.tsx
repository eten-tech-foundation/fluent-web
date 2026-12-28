import { type ReactNode } from 'react';

import { onlineManager, type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DisplayNameTakenError,
  useCreateAccessUser,
} from '@/features/projects/hooks/useAccessUsers';
import { useProjectUsers } from '@/features/projects/hooks/useProjectUsers';
import { NetworkError } from '@/lib/api-utils';
import { config } from '@/lib/config';
import { ROLES } from '@/lib/types';
import { server } from '@/test/msw/server';
import { createTestQueryClient } from '@/test/render';

const createUrl = `${config.api.url}/projects/5/access-users`;
const accessLinkUrl = 'https://fluent.example/a/link-of-team-2';
const team2 = { displayName: 'Team 2', role: ROLES.PROJECT_TRANSLATOR };

const created = () =>
  HttpResponse.json(
    { user: { id: 7, username: 'pl-1', firstName: 'Team 2' }, role: team2.role, accessLinkUrl },
    { status: 201 }
  );

let client: QueryClient;

function Wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  client = createTestQueryClient();
});

afterEach(() => onlineManager.setOnline(true));

describe('useCreateAccessUser (#663)', () => {
  it('creates the person and returns their link', async () => {
    let sent: unknown;
    server.use(
      http.post(createUrl, async ({ request }) => {
        sent = await request.json();
        return created();
      })
    );
    const { result } = renderHook(() => useCreateAccessUser(5), { wrapper: Wrapper });

    await expect(result.current.mutateAsync(team2)).resolves.toEqual({ ...team2, accessLinkUrl });
    expect(sent).toEqual(team2);
  });

  it('tells a repeated name from any other failure', async () => {
    const { result } = renderHook(() => useCreateAccessUser(5), { wrapper: Wrapper });

    server.use(
      http.post(createUrl, () =>
        HttpResponse.json(
          { message: 'Display name is already taken in this project' },
          { status: 409 }
        )
      )
    );
    await expect(result.current.mutateAsync(team2)).rejects.toBeInstanceOf(DisplayNameTakenError);

    server.use(
      http.post(createUrl, () =>
        HttpResponse.json({ message: 'Access links are not configured' }, { status: 503 })
      )
    );
    const failure: unknown = await result.current.mutateAsync(team2).catch((e: unknown) => e);
    expect(failure).toEqual(new Error('Access links are not configured'));
    expect(failure).not.toBeInstanceOf(DisplayNameTakenError);
  });

  it.each([
    ['creates', created],
    // The API can add the person and lose the connection before it answers.
    ['fails', () => HttpResponse.error()],
  ])('loads the project team again after it %s', async (_outcome, answer) => {
    let reads = 0;
    server.use(
      http.get(`${config.api.url}/projects/5/users`, () => {
        reads += 1;
        return HttpResponse.json([]);
      }),
      http.post(createUrl, answer)
    );
    const { result } = renderHook(
      () => ({ team: useProjectUsers(5), create: useCreateAccessUser(5) }),
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(result.current.team.isSuccess).toBe(true));
    expect(reads).toBe(1);

    result.current.create.mutate(team2);

    await waitFor(() => expect(reads).toBe(2));
  });

  it('fails at once without a connection', async () => {
    server.use(http.post(createUrl, () => HttpResponse.error()));
    onlineManager.setOnline(false);
    const { result } = renderHook(() => useCreateAccessUser(5), { wrapper: Wrapper });

    result.current.mutate(team2);

    await waitFor(() => expect(result.current.error).toBeInstanceOf(NetworkError));
  });

  it('forgets the link when the screen closes', async () => {
    server.use(http.post(createUrl, created));
    const { result, unmount } = renderHook(() => useCreateAccessUser(5), { wrapper: Wrapper });
    result.current.mutate(team2);
    await waitFor(() => expect(result.current.data?.accessLinkUrl).toBe(accessLinkUrl));
    expect(client.getMutationCache().getAll()).toHaveLength(1);

    unmount();

    await waitFor(() => expect(client.getMutationCache().getAll()).toHaveLength(0));
  });
});
