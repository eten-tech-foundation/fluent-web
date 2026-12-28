import { onlineManager } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { config } from '@/lib/config';
import { type User } from '@/lib/types';
import { server } from '@/test/msw/server';
import { act, renderWithProviders, screen, waitFor, within } from '@/test/render';
import { initShippedI18n } from '@/test/shipped-i18n';

import { TermsSplash } from './TermsSplash';

const VERSION = '2026-01-09';
const NEW_VERSION = '2027-01-01';
const OLD_VERSION = '2025-06-01';

const CHANGED = 'The terms have changed. Please read them again before you continue.';
const SAVE_FAILED = "We couldn't save your answer. Check your connection and try again.";

const yohana: User = {
  id: 7,
  username: 'pl-3f2a',
  firstName: 'Yohana M',
  email: 'pl-3f2a@fluent.invalid',
  kind: 'project_level',
  termsVersion: null,
  currentTermsVersion: VERSION,
};

const onAccepted = vi.fn();

type Answer = () => Response | Promise<Response>;

const accepted: Answer = () => HttpResponse.json({ termsVersion: VERSION });
const notCurrent: Answer = () => HttpResponse.json({ message: 'Not current' }, { status: 409 });
const apiFails: Answer = () => new HttpResponse(null, { status: 500 });
const noAnswer: Answer = () => HttpResponse.error();

/** Gives each acceptance the next answer, then accepts. Returns the bodies sent so far. */
function answerAcceptances(...answers: Answer[]): unknown[] {
  const sent: unknown[] = [];
  server.use(
    http.post(`${config.api.url}/users/me/terms-acceptance`, async ({ request }) => {
      sent.push(await request.json());
      return (answers.shift() ?? accepted)();
    })
  );
  return sent;
}

function answerProfile(answer: Answer): void {
  server.use(
    http.get(`${config.api.url}/users/email/:email`, ({ params }) =>
      params.email === yohana.email ? answer() : new HttpResponse(null, { status: 404 })
    )
  );
}

function renderSplash(profile: Partial<User> = {}) {
  const { user, unmount } = renderWithProviders(
    <TermsSplash user={{ ...yohana, ...profile }} version={VERSION} onAccepted={onAccepted} />
  );
  const continueButton = screen.getByRole('button', { name: 'Continue' });
  return { continueButton, pressContinue: () => user.click(continueButton), unmount };
}

beforeEach(async () => {
  await initShippedI18n();
  onAccepted.mockClear();
});

describe('TermsSplash', () => {
  it('introduces Fluent and links to the legal pages', () => {
    renderSplash();

    expect(screen.getByRole('heading', { level: 1, name: 'Welcome to Fluent' })).toBeVisible();
    expect(screen.getByText(/^Signed in as/)).toHaveTextContent('Signed in as Yohana M');
    expect(
      screen.getAllByRole('listitem').map(point => within(point).getByRole('heading').textContent)
    ).toEqual(['Write in your language', 'Check it together', 'You decide the words']);
    for (const [name, href] of [
      ['Terms of Use', '/legal/terms'],
      ['Privacy Policy', '/legal/privacy'],
    ]) {
      const link = screen.getByRole('link', { name });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAttribute('target', '_blank');
    }
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each(['Ana <3 "B" & C', 'يوحنا'])('shows the name %s as the manager typed it', name => {
    renderSplash({ firstName: name });

    expect(screen.getByText(name).tagName).toBe('BDI');
  });

  it('records the version on screen and goes on', async () => {
    const sent = answerAcceptances();
    const { pressContinue } = renderSplash();

    await pressContinue();

    await waitFor(() => expect(onAccepted).toHaveBeenCalledOnce());
    expect(sent).toEqual([{ termsVersion: VERSION }]);
  });

  it('cannot be pressed again while the answer is on its way', async () => {
    let answer = (): void => {};
    const held = new Promise<void>(resolve => {
      answer = resolve;
    });
    const sent = answerAcceptances(() => held.then(accepted));
    const { continueButton, pressContinue } = renderSplash();

    await pressContinue();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(continueButton).toBeDisabled();
    await pressContinue();
    answer();

    await waitFor(() => expect(onAccepted).toHaveBeenCalledOnce());
    expect(sent).toHaveLength(1);
  });

  it('tells someone who accepted an older version that the terms changed', () => {
    renderSplash({ termsVersion: OLD_VERSION });

    expect(screen.getByRole('alert')).toHaveTextContent(CHANGED);
  });

  it('asks again with the new version when the terms change while it is open', async () => {
    const sent = answerAcceptances(notCurrent);
    answerProfile(() => HttpResponse.json({ ...yohana, currentTermsVersion: NEW_VERSION }));
    const { pressContinue } = renderSplash();

    await pressContinue();

    expect(await screen.findByRole('alert')).toHaveTextContent(CHANGED);
    expect(onAccepted).not.toHaveBeenCalled();

    await pressContinue();

    await waitFor(() => expect(onAccepted).toHaveBeenCalledOnce());
    expect(sent).toEqual([{ termsVersion: VERSION }, { termsVersion: NEW_VERSION }]);
  });

  it('goes on when another tab already accepted the new version', async () => {
    const sent = answerAcceptances(notCurrent);
    answerProfile(() =>
      HttpResponse.json({ ...yohana, termsVersion: NEW_VERSION, currentTermsVersion: NEW_VERSION })
    );
    const { pressContinue } = renderSplash();

    await pressContinue();

    await waitFor(() => expect(onAccepted).toHaveBeenCalledOnce());
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['the API fails', apiFails],
    ['there is no answer', noAnswer],
    ['the profile cannot be read after a 409', notCurrent],
  ])('keeps the page open to try again when %s', async (_case, firstAnswer) => {
    answerAcceptances(firstAnswer);
    answerProfile(apiFails);
    const { continueButton, pressContinue } = renderSplash({ termsVersion: OLD_VERSION });

    await pressContinue();

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(SAVE_FAILED));
    expect(onAccepted).not.toHaveBeenCalled();
    expect(continueButton).toBeEnabled();

    await pressContinue();

    await waitFor(() => expect(onAccepted).toHaveBeenCalledOnce());
  });

  it('looks the same when the file with the texts does not load', async () => {
    const pages = async () => {
      answerAcceptances(apiFails);
      const { pressContinue, unmount } = renderSplash({ termsVersion: OLD_VERSION });
      const opened = screen.getByRole('main').innerHTML;
      await pressContinue();
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(SAVE_FAILED));
      const failed = screen.getByRole('main').innerHTML;
      unmount();
      return { opened, failed };
    };
    const shipped = await pages();

    await initShippedI18n({});

    expect(await pages()).toEqual(shipped);
  });

  describe('while the browser is offline', () => {
    afterEach(() => {
      act(() => onlineManager.setOnline(true));
    });

    it('says at once that the answer was not saved', async () => {
      answerAcceptances(noAnswer);
      const { pressContinue } = renderSplash();
      act(() => onlineManager.setOnline(false));

      await pressContinue();

      expect(await screen.findByRole('alert')).toHaveTextContent(SAVE_FAILED);
    });
  });
});
