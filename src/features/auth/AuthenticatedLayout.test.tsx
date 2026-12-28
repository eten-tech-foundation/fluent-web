import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { config } from '@/lib/config';
import { useAppStore } from '@/store/store';
import { server } from '@/test/msw/server';
import { initShippedI18n } from '@/test/shipped-i18n';

import { AuthenticatedLayout } from './AuthenticatedLayout';

const navigate = vi.fn();
const logout = vi.fn(() => Promise.resolve());
const outletRendered = vi.fn();

const sessionUser = { id: 'u1', email: 'translator@example.org', emailVerified: true };
const session = { user: sessionUser };

vi.mock('@tanstack/react-router', () => ({
  Outlet: () => {
    outletRendered();
    return <div data-testid='outlet' />;
  },
  useLocation: () => ({ pathname: '/', state: {} }),
  useNavigate: () => navigate,
  useSearch: () => ({}),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: session.user,
    isAuthenticated: true,
    isLoading: false,
    logout,
  }),
}));
vi.mock('@/features/header/components/index', () => ({ default: () => <header /> }));
vi.mock('@/components/SettingsModal', () => ({ SettingsModal: () => null }));
vi.mock('@/features/profile/components/EditProfile', () => ({ EditProfile: () => null }));
vi.mock('@/features/flags', () => ({ FlagOverrideChip: () => null }));

const userDetailsUrl = `${config.api.url}/users/email/:email`;

const renderLayout = () => {
  const client = new QueryClient();
  const layout = () => (
    <QueryClientProvider client={client}>
      <AuthenticatedLayout />
    </QueryClientProvider>
  );
  const { rerender } = render(layout());
  return {
    /** What a session read does when another account signed in from another tab. */
    changeSession: (user: typeof sessionUser) => {
      session.user = user;
      rerender(layout());
    },
  };
};

beforeEach(() => {
  navigate.mockClear();
  logout.mockClear();
  outletRendered.mockClear();
  session.user = sessionUser;
});

describe('AuthenticatedLayout when user details fail to load', () => {
  it('shows an error screen once instead of redirecting to /login', async () => {
    let requests = 0;
    server.use(
      http.get(userDetailsUrl, () => {
        requests++;
        return new HttpResponse(null, { status: 404 });
      })
    );

    renderLayout();

    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load your account");
    expect(navigate).not.toHaveBeenCalled();
    expect(requests).toBe(1);
  });

  it('fetches again on Try again and opens the app when it succeeds', async () => {
    let requests = 0;
    server.use(
      http.get(userDetailsUrl, () => {
        requests++;
        return requests === 1
          ? new HttpResponse(null, { status: 503 })
          : HttpResponse.json({ id: 'u1', email: 'translator@example.org', status: 'verified' });
      })
    );

    renderLayout();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByTestId('outlet')).toBeInTheDocument();
    expect(requests).toBe(2);
  });

  it('does not refresh on window focus while the error screen is up', async () => {
    let requests = 0;
    server.use(
      http.get(userDetailsUrl, () => {
        requests++;
        return requests === 1
          ? new HttpResponse(null, { status: 503 })
          : HttpResponse.json({ id: 'u1', email: 'translator@example.org', status: 'verified' });
      })
    );

    renderLayout();
    await screen.findByRole('alert');
    window.dispatchEvent(new Event('focus'));
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(requests).toBe(1);
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('signs the user out from the error screen', async () => {
    server.use(http.get(userDetailsUrl, () => new HttpResponse(null, { status: 404 })));

    renderLayout();
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

    expect(logout).toHaveBeenCalledOnce();
  });
});

describe('AuthenticatedLayout and the terms', () => {
  const VERSION = '2026-01-09';
  const NEW_VERSION = '2027-01-01';

  const projectLevelUser = {
    id: 7,
    username: 'pl-3f2a',
    firstName: 'Yohana M',
    email: 'translator@example.org',
    status: 'verified',
    kind: 'project_level',
    termsVersion: null,
    currentTermsVersion: VERSION,
  };

  /** Answers each read of the profile with the next one, and then keeps the last. */
  const answerProfiles = (...profiles: object[]) => {
    server.use(
      http.get(userDetailsUrl, () =>
        HttpResponse.json(profiles.length > 1 ? profiles.shift() : profiles[0])
      )
    );
  };

  const answerAcceptances = () => {
    const sent: unknown[] = [];
    server.use(
      http.post(`${config.api.url}/users/me/terms-acceptance`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ termsVersion: VERSION });
      })
    );
    return sent;
  };

  /** Comes back to the tab, which loads the profile again, and waits for the new name to arrive. */
  const refocusUntilNamed = async (firstName: string) => {
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(useAppStore.getState().userdetail?.firstName).toBe(firstName));
  };

  const splash = () => screen.queryByRole('heading', { name: 'Welcome to Fluent' });

  beforeAll(async () => {
    await initShippedI18n();
  });

  it('shows the terms instead of the app to a Project-Level User who has not accepted them', async () => {
    answerProfiles(projectLevelUser);

    renderLayout();

    await waitFor(() => expect(splash()).toBeInTheDocument());
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    expect(outletRendered).not.toHaveBeenCalled();
  });

  it('opens the app after Continue, without navigating', async () => {
    answerProfiles(projectLevelUser);
    answerAcceptances();

    renderLayout();
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));

    expect(await screen.findByTestId('outlet')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(splash()).not.toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each([
    ['a standard user', { kind: 'standard' }],
    ['a Project-Level User who accepted this version', { termsVersion: VERSION }],
    ['a Project-Level User while the API sends no version', { currentTermsVersion: undefined }],
  ])('opens the app at once for %s', async (_who, profile) => {
    answerProfiles({ ...projectLevelUser, ...profile });

    renderLayout();

    expect(await screen.findByTestId('outlet')).toBeInTheDocument();
    expect(splash()).not.toBeInTheDocument();
  });

  it('sends the version the page opened with after the profile loads again', async () => {
    answerProfiles(projectLevelUser, {
      ...projectLevelUser,
      firstName: 'Yohana N',
      currentTermsVersion: NEW_VERSION,
    });
    const sent = answerAcceptances();

    renderLayout();
    const continueButton = await screen.findByRole('button', { name: 'Continue' });
    await refocusUntilNamed('Yohana N');
    await userEvent.click(continueButton);

    expect(await screen.findByTestId('outlet')).toBeInTheDocument();
    expect(sent).toEqual([{ termsVersion: VERSION }]);
  });

  it('starts over when another account signs in from another tab', async () => {
    answerProfiles(projectLevelUser, { ...projectLevelUser, firstName: 'Ana' });

    const { changeSession } = renderLayout();
    expect(await screen.findByText('Yohana M')).toBeInTheDocument();
    changeSession({ ...sessionUser, id: 'u2' });

    expect(await screen.findByText('Ana')).toBeInTheDocument();
    expect(screen.queryByText('Yohana M')).not.toBeInTheDocument();
  });

  it('does not interrupt someone at work when the terms change', async () => {
    const accepted = { ...projectLevelUser, termsVersion: VERSION };
    answerProfiles(accepted, {
      ...accepted,
      firstName: 'Yohana N',
      currentTermsVersion: NEW_VERSION,
    });

    renderLayout();
    await screen.findByTestId('outlet');
    await refocusUntilNamed('Yohana N');

    expect(screen.getByTestId('outlet')).toBeInTheDocument();
    expect(splash()).not.toBeInTheDocument();
  });
});
