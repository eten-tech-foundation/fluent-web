import { StrictMode } from 'react';

import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

import { AccessLinkPage } from '@/features/auth/AccessLinkPage';
import { authClient } from '@/lib/auth-client';
import type * as AuthClientModule from '@/lib/auth-client';
import { server } from '@/test/msw/server';

const SETTLED = { isPending: false, isRefetching: false };
const useSessionQuery = create(() => SETTLED);

type Fetch = typeof AuthClientModule.authClient.$fetch;

// The sign-in request is the real one, and each test decides when the session query ends. The real
// client loads with the first request, because it keeps the `fetch` it finds and MSW replaces that.
vi.mock('@/lib/auth-client', () => ({
  authClient: {
    $fetch: vi.fn(async (...args: Parameters<Fetch>) => {
      const { authClient: realClient } =
        await vi.importActual<typeof AuthClientModule>('@/lib/auth-client');
      return realClient.$fetch(...args);
    }),
    useSession: () => useSessionQuery(),
  },
}));

const signedIn = () => HttpResponse.json({ redirect: false, token: 'session-token' });
const invalidLink = () =>
  HttpResponse.json(
    { code: 'INVALID_ACCESS_LINK', message: 'Invalid access link' },
    { status: 401 }
  );
const otherUser = () =>
  HttpResponse.json(
    {
      code: 'OTHER_USER_SIGNED_IN',
      message: 'Another user is signed in',
      currentUser: { name: 'Sam Rivera' },
      linkUser: { name: 'Yohana M' },
    },
    { status: 409 }
  );
const serverError = () => new HttpResponse(null, { status: 500 });

/** Answers one sign-in request after the other, and returns the bodies they came with. */
function answerSignIns(...answers: Array<() => Response>): unknown[] {
  const bodies: unknown[] = [];
  server.use(
    http.post('*/sign-in/access-link', async ({ request }) => {
      bodies.push(await request.json());
      return answers[bodies.length - 1]();
    })
  );
  return bodies;
}

describe('AccessLinkPage', () => {
  const realLocation = window.location;
  let history: RouterHistory;
  /** Every time the page left for another one, with the address it had at that moment. */
  let exits: Array<{ to: string; from: string }>;

  function openPage(path = '/a/link-token') {
    window.history.replaceState(null, '', path);
    history = createBrowserHistory();
    const root = createRootRoute();
    const accessLink = createRoute({
      getParentRoute: () => root,
      path: '/a/{-$token}',
      component: AccessLinkPage,
    });
    const router = createRouter({ routeTree: root.addChildren([accessLink]), history });
    // The app renders in StrictMode too.
    render(
      <StrictMode>
        <RouterProvider router={router} />
      </StrictMode>
    );
    return userEvent.setup();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useSessionQuery.setState(SETTLED);
    exits = [];
    // jsdom cannot scroll, which the router does, nor leave the page, and a test cannot replace only
    // `location.replace`.
    vi.stubGlobal('scrollTo', () => {});
    const leave = (to: string) => exits.push({ to, from: realLocation.pathname });
    vi.stubGlobal(
      'location',
      new Proxy({} as Location, {
        get: (_target, key): unknown =>
          key === 'replace' ? leave : Reflect.get(realLocation, key),
      })
    );
  });

  afterEach(() => {
    // Someone who has none of these must never be asked for them.
    expect(document.body).not.toHaveTextContent(/account|password|log ?in/i);
    history.destroy();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('signs in and goes to the app', async () => {
    const bodies = answerSignIns(signedIn);
    openPage();

    expect(await screen.findByRole('heading', { name: 'Opening your link' })).toBeVisible();
    expect(screen.getByText('One moment while we get you to your project.')).toBeVisible();
    await waitFor(() => expect(exits).toEqual([{ to: '/', from: '/a' }]));
    expect(bodies).toEqual([{ token: 'link-token' }]);
  });

  it.each([
    ['is loading', { isPending: true, isRefetching: false }],
    ['is being read again', { isPending: false, isRefetching: true }],
  ])('waits while the current session %s', async (_label, query) => {
    useSessionQuery.setState(query);
    answerSignIns(signedIn);
    openPage();
    await screen.findByRole('heading', { name: 'Opening your link' });
    expect(authClient.$fetch).not.toHaveBeenCalled();

    act(() => useSessionQuery.setState(SETTLED));

    await waitFor(() => expect(exits).toHaveLength(1));
  });

  it('signs in once, however often the session is read again', async () => {
    const readSessionAgain = () => {
      act(() => useSessionQuery.setState({ isPending: false, isRefetching: true }));
      act(() => useSessionQuery.setState(SETTLED));
    };
    answerSignIns(signedIn);
    openPage();
    await waitFor(() => expect(authClient.$fetch).toHaveBeenCalled());

    readSessionAgain();
    await waitFor(() => expect(exits).toHaveLength(1));
    readSessionAgain();

    expect(authClient.$fetch).toHaveBeenCalledTimes(1);
  });

  // The query doesn't show the read that starts when the person comes back to the tab.
  it('stops a session read that is still going on before it leaves', async () => {
    const exitsBeforeStop: number[] = [];
    vi.stubGlobal('stop', () => exitsBeforeStop.push(exits.length));
    answerSignIns(signedIn);
    openPage();

    await waitFor(() => expect(exits).toHaveLength(1));

    expect(exitsBeforeStop).toEqual([0]);
  });

  it('asks before it replaces another user', async () => {
    answerSignIns(otherUser);
    openPage();

    expect(await screen.findByRole('heading', { name: /Continue as/ })).toHaveTextContent(
      /^Continue as Yohana M\?$/
    );
    expect(screen.getByText(/You're signed in as/)).toHaveTextContent(
      /^You're signed in as Sam Rivera\. Continuing replaces that session with Yohana M on this browser\.$/
    );
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([
      'Continue as Yohana M',
      'Stay signed in as Sam Rivera',
    ]);
    expect(exits).toEqual([]);
  });

  it('replaces the session when the person continues', async () => {
    const bodies = answerSignIns(otherUser, signedIn);
    const user = openPage();

    await user.click(await screen.findByRole('button', { name: 'Continue as Yohana M' }));

    expect(screen.getByRole('heading', { name: 'Opening your link' })).toBeVisible();
    await waitFor(() => expect(exits).toEqual([{ to: '/', from: '/a' }]));
    expect(bodies).toEqual([
      { token: 'link-token' },
      { token: 'link-token', replaceSession: true },
    ]);
  });

  it('keeps the current user when they stay', async () => {
    answerSignIns(otherUser);
    const user = openPage();

    await user.click(await screen.findByRole('button', { name: 'Stay signed in as Sam Rivera' }));

    expect(exits).toEqual([{ to: '/', from: '/a' }]);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(authClient.$fetch).toHaveBeenCalledTimes(1);
  });

  it('says that an invalid link no longer works', async () => {
    answerSignIns(invalidLink);
    openPage();

    expect(
      await screen.findByRole('heading', { name: 'This link no longer works.' })
    ).toBeVisible();
    expect(screen.getByText('Ask your project manager for a new one.')).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(realLocation.pathname).toBe('/a');
    expect(exits).toEqual([]);
  });

  it('says the same when that page is loaded again, without the token', async () => {
    openPage('/a');

    expect(
      await screen.findByRole('heading', { name: 'This link no longer works.' })
    ).toBeVisible();
    expect(authClient.$fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['a server error', serverError],
    ['a 429', () => new HttpResponse(null, { status: 429 })],
    ['another 401', () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 })],
    ['another 409', () => HttpResponse.json({ code: 'CONFLICT' }, { status: 409 })],
    [
      'a 409 without the names',
      () =>
        HttpResponse.json(
          { code: 'OTHER_USER_SIGNED_IN', currentUser: {}, linkUser: {} },
          { status: 409 }
        ),
    ],
    ['no connection', () => HttpResponse.error()],
  ])('offers to try again after %s', async (_label, answer) => {
    answerSignIns(answer);
    openPage();

    expect(
      await screen.findByRole('heading', { name: "We couldn't open your link" })
    ).toBeVisible();
    expect(screen.getByText('Check your connection and try again.')).toBeVisible();
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Try again']);
    // Loading the page again tries again too, so the token stays.
    expect(realLocation.pathname).toBe('/a/link-token');
    expect(exits).toEqual([]);
  });

  it('tries the same link again', async () => {
    const bodies = answerSignIns(serverError, signedIn);
    const user = openPage();

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(exits).toEqual([{ to: '/', from: '/a' }]));
    expect(bodies).toEqual([{ token: 'link-token' }, { token: 'link-token' }]);
  });

  it('does not ask again when it tries again after the person continued', async () => {
    const bodies = answerSignIns(otherUser, serverError, signedIn);
    const user = openPage();

    await user.click(await screen.findByRole('button', { name: 'Continue as Yohana M' }));
    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(exits).toHaveLength(1));
    expect(bodies[2]).toEqual({ token: 'link-token', replaceSession: true });
  });

  it('announces each new screen to a screen reader', async () => {
    answerSignIns(invalidLink);
    openPage();
    const opening = await screen.findByRole('heading', { name: 'Opening your link' });
    const liveRegion = opening.closest('[aria-live="polite"]');

    const invalid = await screen.findByRole('heading', { name: 'This link no longer works.' });

    expect(liveRegion).toContainElement(invalid);
  });
});
