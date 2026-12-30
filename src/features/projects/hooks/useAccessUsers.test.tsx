import { type ReactNode } from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  AccessChangedError,
  type AccessLinkAction,
  DisplayNameTakenError,
  useAccessLink,
  useAccessLinkAction,
  useCreateAccessUser,
  useRenameAccessUser,
} from '@/features/projects/hooks/useAccessUsers';
import { type ProjectUser, useProjectUsers } from '@/features/projects/hooks/useProjectUsers';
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

describe('the Access Link of someone on the project team (#664)', () => {
  type Answer = () => Response | Promise<Response>;

  const personUrl = `${createUrl}/7`;
  const newLinkUrl = 'https://fluent.example/a/new-link-of-team-2';

  const theLink =
    (url: string): Answer =>
    () =>
      HttpResponse.json({ accessLinkUrl: url });
  const isRevoked: Answer = () =>
    HttpResponse.json(
      { message: 'This Project-Level User is revoked. Restore them first' },
      { status: 409 }
    );
  const nameTaken: Answer = () =>
    HttpResponse.json(
      { message: 'Display name is already taken in this project' },
      { status: 409 }
    );
  const noAnswer: Answer = () => HttpResponse.error();

  /** An answer that waits until the test releases it. */
  function held(answer: Answer): { answer: Answer; release: () => void } {
    let release = () => {};
    const released = new Promise<void>(resolve => {
      release = resolve;
    });
    return { answer: () => released.then(answer), release };
  }

  const onTeam = (
    userId: number,
    displayName: string,
    status: ProjectUser['status'] = 'verified'
  ): ProjectUser => ({
    projectId: 5,
    userId,
    displayName,
    kind: 'project_level',
    status,
    roleID: 5,
    roleName: ROLES.PROJECT_TRANSLATOR,
  });

  /** What the API answers, and how many times it was asked. */
  let team: ProjectUser[];
  let teamAnswer: Answer;
  let teamReads: number;
  let linkAnswer: Answer;
  let linkReads: number;

  /** The card with the team on it, and the window of person 7 open over it. */
  const openWindow = () => {
    client.setQueryData(['projectUsers', 5], team);
    return renderHook(
      () => {
        const { data: card = [] } = useProjectUsers(5);
        const person = card.find(({ userId }) => userId === 7)!;
        const { data: link, error: linkError } = useAccessLink(5, person);
        return {
          names: card.map(({ displayName }) => displayName),
          status: person.status,
          link,
          linkError,
          change: useAccessLinkAction(5, 7),
          rename: useRenameAccessUser(5, 7),
        };
      },
      { wrapper: Wrapper }
    );
  };

  const everythingAnswered = () => waitFor(() => expect(client.isFetching()).toBe(0));

  beforeEach(() => {
    // The app's client has no defaults, so each hook has to bring what it needs.
    client = new QueryClient();
    team = [onTeam(1, 'Bruno'), onTeam(7, 'Team 2')];
    teamAnswer = () => HttpResponse.json(team);
    teamReads = 0;
    linkAnswer = theLink(accessLinkUrl);
    linkReads = 0;
    server.use(
      http.get(`${config.api.url}/projects/5/users`, () => {
        teamReads += 1;
        return teamAnswer();
      }),
      http.get(`${personUrl}/link`, () => {
        linkReads += 1;
        return linkAnswer();
      })
    );
  });

  afterEach(() => client.clear());

  it('fails at once without a connection', async () => {
    server.use(http.all(`${createUrl}/*`, noAnswer));
    onlineManager.setOnline(false);
    const { result } = openWindow();

    result.current.change.mutate('revoke');
    result.current.rename.mutate('Ana');

    await waitFor(() => {
      expect(result.current.linkError).toBeInstanceOf(NetworkError);
      expect(result.current.change.error).toBeInstanceOf(NetworkError);
      expect(result.current.rename.error).toBeInstanceOf(NetworkError);
    });
  });

  describe('useAccessLink', () => {
    // The API records each read as one more time that someone saw the link.
    it.each([
      ['loaded', theLink(accessLinkUrl)],
      ['failed', noAnswer],
    ])(
      'reads the link once after it %s, whatever brings the manager back',
      async (_how, answer) => {
        linkAnswer = answer;
        openWindow();
        await everythingAnswered();
        expect(linkReads).toBe(1);
        expect(teamReads).toBe(1);

        act(() => {
          window.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new Event('offline'));
          window.dispatchEvent(new Event('online'));
        });

        // The card does read its team again.
        await waitFor(() => expect(teamReads).toBeGreaterThan(1));
        await everythingAnswered();
        expect(linkReads).toBe(1);
      }
    );

    it('asks for nothing when the card already shows the person as revoked', async () => {
      const seen: unknown[] = [];

      renderHook(() => seen.push(useAccessLink(5, onTeam(7, 'Team 2', 'inactive')).data), {
        wrapper: Wrapper,
      });

      await everythingAnswered();
      expect(linkReads).toBe(0);
      expect(new Set(seen)).toEqual(new Set([null]));
    });

    it('answers null when someone else revoked the person first', async () => {
      linkAnswer = () => {
        team = [onTeam(7, 'Team 2', 'inactive')];
        return isRevoked();
      };

      const { result } = openWindow();

      await waitFor(() =>
        expect(result.current).toMatchObject({ link: null, status: 'inactive', linkError: null })
      );
      await everythingAnswered();
      expect(teamReads).toBe(2);
    });

    it('drops the link when the card finds out that the person was revoked', async () => {
      const { result } = openWindow();
      await waitFor(() => expect(result.current.link).toBe(accessLinkUrl));

      team = [onTeam(7, 'Team 2', 'inactive')];
      await act(() => client.invalidateQueries({ queryKey: ['projectUsers', 5] }));
      await waitFor(() => expect(result.current.link).toBeNull());

      // Restored by someone else, they have a new link: this one never works again.
      team = [onTeam(7, 'Team 2')];
      await act(() => client.invalidateQueries({ queryKey: ['projectUsers', 5] }));
      await waitFor(() => expect(result.current.status).toBe('verified'));
      expect(result.current.link).toBeNull();
    });

    it('forgets the link when the window closes', async () => {
      const { result, unmount } = renderHook(() => useAccessLink(5, onTeam(7, 'Team 2')), {
        wrapper: Wrapper,
      });
      await waitFor(() => expect(result.current.data).toBe(accessLinkUrl));

      unmount();

      await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(0));
    });
  });

  describe('useAccessLinkAction', () => {
    it.each<
      [AccessLinkAction, string, Answer, Pick<ProjectUser, 'status'> & { link: string | null }]
    >([
      [
        'regenerate',
        'link/regenerate',
        theLink(newLinkUrl),
        { link: newLinkUrl, status: 'verified' },
      ],
      [
        'revoke',
        'revoke',
        () => new Response(null, { status: 204 }),
        { link: null, status: 'inactive' },
      ],
      ['restore', 'restore', theLink(newLinkUrl), { link: newLinkUrl, status: 'verified' }],
    ])('puts the answer to %s in the window and on the card', async (action, path, answer, now) => {
      team = [onTeam(7, 'Team 2', action === 'restore' ? 'inactive' : 'verified')];
      server.use(http.post(`${personUrl}/${path}`, answer));
      const { result } = openWindow();
      await everythingAnswered();
      // The card reads the team again, and here that answer never comes.
      teamAnswer = held(teamAnswer).answer;

      await act(() => result.current.change.mutateAsync(action));

      await waitFor(() => expect(result.current).toMatchObject(now));
      expect(teamReads).toBe(2);
    });

    // The manager can act while the first read of the link is still on its way.
    it.each<[AccessLinkAction, string, Answer, string | null]>([
      ['regenerate', 'worked', theLink(newLinkUrl), newLinkUrl],
      ['regenerate', 'got no answer', noAnswer, newLinkUrl],
      ['revoke', 'worked', () => new Response(null, { status: 204 }), null],
      ['revoke', 'got no answer', noAnswer, null],
    ])(
      'does not bring the old link back when an older read answers after a %s that %s',
      async (action, _outcome, answer, now) => {
        const older = held(theLink(accessLinkUrl));
        linkAnswer = older.answer;
        server.use(http.post(`${personUrl}/*`, answer));
        const { result } = openWindow();
        await waitFor(() => expect(linkReads).toBe(1));
        linkAnswer = now === null ? isRevoked : theLink(now);
        // The card can't correct the window here.
        teamAnswer = held(teamAnswer).answer;

        result.current.change.mutate(action);
        await waitFor(() => expect(result.current.link).toBe(now));
        older.release();
        await act(() => new Promise(resolve => setTimeout(resolve, 50)));

        expect(result.current.link).toBe(now);
      }
    );

    // The connection can drop after the API did what was asked.
    it.each<[AccessLinkAction, Answer, Pick<ProjectUser, 'status'> & { link: string | null }]>([
      ['regenerate', theLink(newLinkUrl), { link: newLinkUrl, status: 'verified' }],
      ['revoke', isRevoked, { link: null, status: 'inactive' }],
      ['restore', theLink(newLinkUrl), { link: newLinkUrl, status: 'verified' }],
    ])('reads the link again before it says that %s failed', async (action, answer, now) => {
      team = [onTeam(7, 'Team 2', action === 'restore' ? 'inactive' : 'verified')];
      server.use(http.post(`${personUrl}/*`, noAnswer));
      const { result } = openWindow();
      await everythingAnswered();
      const readsBefore = linkReads;
      const again = held(answer);
      linkAnswer = again.answer;
      teamAnswer = held(teamAnswer).answer;

      result.current.change.mutate(action);
      await waitFor(() => expect(linkReads).toBe(readsBefore + 1));
      expect(result.current.change.isPending).toBe(true);
      again.release();

      await waitFor(() => expect(result.current.change.error).toBeInstanceOf(NetworkError));
      expect(result.current).toMatchObject(now);
    });

    it('tells a change by someone else from any other failure', async () => {
      const { result } = openWindow();

      server.use(http.post(`${personUrl}/revoke`, isRevoked));
      await act(() =>
        expect(result.current.change.mutateAsync('revoke')).rejects.toBeInstanceOf(
          AccessChangedError
        )
      );

      server.use(
        http.post(`${personUrl}/revoke`, () =>
          HttpResponse.json({ message: 'Access links are not configured' }, { status: 503 })
        )
      );
      const failure: unknown = await act(() =>
        result.current.change.mutateAsync('revoke').catch((e: unknown) => e)
      );
      expect(failure).toEqual(new Error('Access links are not configured'));
      expect(failure).not.toBeInstanceOf(AccessChangedError);
    });

    it('does not bring the link back to memory when the window closed first', async () => {
      const slow = held(theLink(newLinkUrl));
      server.use(http.post(`${personUrl}/link/regenerate`, slow.answer));
      const { result, unmount } = openWindow();
      await waitFor(() => expect(result.current.link).toBe(accessLinkUrl));
      result.current.change.mutate('regenerate');
      const remembered = () =>
        client
          .getQueryCache()
          .getAll()
          .map(({ queryKey }) => queryKey);

      unmount();
      await waitFor(() => expect(remembered()).toEqual([['projectUsers', 5]]));
      slow.release();

      await waitFor(() => expect(client.getMutationCache().getAll()).toHaveLength(0));
      expect(remembered()).toEqual([['projectUsers', 5]]);
    });
  });

  describe('useRenameAccessUser', () => {
    it('renames the person and moves them to their new place on the card', async () => {
      let sent: unknown;
      server.use(
        http.patch(personUrl, async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({ user: { id: 7, firstName: 'Ana' }, role: team2.role });
        })
      );
      const { result } = openWindow();
      await everythingAnswered();
      expect(result.current.names).toEqual(['Bruno', 'Team 2']);
      teamAnswer = held(teamAnswer).answer;

      await act(() => result.current.rename.mutateAsync('Ana'));

      expect(sent).toEqual({ displayName: 'Ana' });
      await waitFor(() => expect(result.current.names).toEqual(['Ana', 'Bruno']));
      expect(teamReads).toBe(2);
    });

    it('tells a repeated name from a revoked person', async () => {
      const { result } = openWindow();
      await everythingAnswered();

      server.use(http.patch(personUrl, nameTaken));
      await act(() =>
        expect(result.current.rename.mutateAsync('Bruno')).rejects.toBeInstanceOf(
          DisplayNameTakenError
        )
      );
      expect(result.current.link).toBe(accessLinkUrl);

      team = [onTeam(7, 'Team 2', 'inactive')];
      linkAnswer = isRevoked;
      server.use(http.patch(personUrl, isRevoked));
      await act(() =>
        expect(result.current.rename.mutateAsync('Ana')).rejects.toBeInstanceOf(AccessChangedError)
      );
      await waitFor(() => expect(result.current).toMatchObject({ link: null, status: 'inactive' }));
    });
  });
});
