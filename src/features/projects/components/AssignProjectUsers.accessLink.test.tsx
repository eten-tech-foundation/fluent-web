import { defaultScheduler, notifyManager } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '@/components/ui/sonner';
import { type AccessLinkAction } from '@/features/projects/hooks/useAccessUsers';
import { type ProjectUser } from '@/features/projects/hooks/useProjectUsers';
import { config } from '@/lib/config';
import { ROLES } from '@/lib/types';
import { server } from '@/test/msw/server';
import { act, fireEvent, renderWithProviders, screen, waitFor, within } from '@/test/render';
import { initShippedI18n } from '@/test/shipped-i18n';

import { AssignProjectUsers } from './AssignProjectUsers';

vi.mock('@/store/store', () => ({
  useAppStore: () => ({ userdetail: { id: 99, username: 'admin', lastActiveOrgId: 1 } }),
}));

type User = ReturnType<typeof renderWithProviders>['user'];
type Answer = () => Response | Promise<Response>;

const projectUrl = `${config.api.url}/projects/5`;
const personUrl = (userId: number | string) => `${projectUrl}/access-users/${userId}`;
const linkUrl = (userId: number | string) => `${personUrl(userId)}/link`;
const actionUrl = (action: AccessLinkAction, userId: number | string) =>
  `${personUrl(userId)}/${action === 'regenerate' ? 'link/regenerate' : action}`;

/** The button that opens the question of each action. Restore access asks none. */
const OPENERS = { regenerate: 'Regenerate link', revoke: 'Revoke access' } as const;
/** The button that sends the request of each action. */
const SENDERS = { regenerate: 'Regenerate', revoke: 'Revoke', restore: 'Restore access' } as const;

const REGENERATED =
  'New link created. The old link no longer works, and devices that used it were signed out.';
const REVOKED = 'Access revoked. Devices that used the link were signed out.';
const RESTORED = "Access restored with a new link. The old link still doesn't work.";
const ALREADY_REVOKED = "This person's access was already revoked.";
const ALREADY_RESTORED = "This person's access was already restored.";
const NO_CONNECTION = "Couldn't reach the server. Check your connection and try again.";
const API_FAILURE = 'Access links are not configured';
const nameTaken = (name: string) =>
  `"${name}" is already used by someone with an access link in this project. Choose a different name.`;

const TEAM_2 = 3;
const TABLET_3 = 4;

const person = (
  userId: number,
  displayName: string,
  kind: ProjectUser['kind'],
  roleName: string = ROLES.PROJECT_TRANSLATOR
): ProjectUser => ({
  projectId: 5,
  userId,
  displayName,
  kind,
  status: 'verified',
  roleID: 5,
  roleName,
});

/** What the API has. A test that changes it stands for someone else at work on the same project. */
let team: ProjectUser[];
let links: Record<number, string>;
/** Whose link was read, in order. The API records each read. */
let viewings: number[];
/** What the API was asked to do, in order. */
let requests: AccessLinkAction[];
/** The changes of name that the API was asked for, in order. */
let renames: unknown[];

const onTeam = (userId: number) => team.find(member => member.userId === userId)!;

const changePerson = (userId: number, change: Partial<ProjectUser>) => {
  team = team.map(member => (member.userId === userId ? { ...member, ...change } : member));
};

const refused = (message: string) => HttpResponse.json({ message }, { status: 409 });
const apiFails = () => HttpResponse.json({ message: API_FAILURE }, { status: 503 });

const readLink = (userId: number) => {
  if (onTeam(userId).status === 'inactive') {
    return refused('This Project-Level User is revoked. Restore them first');
  }
  viewings.push(userId);
  return HttpResponse.json({ accessLinkUrl: links[userId] });
};

const perform = (action: AccessLinkAction, userId: number) => {
  requests.push(action);
  const isRevoked = onTeam(userId).status === 'inactive';
  if (isRevoked && action !== 'restore') {
    return refused('This Project-Level User is revoked. Restore them first');
  }
  if (!isRevoked && action === 'restore') return refused('This Project-Level User is not revoked');

  changePerson(userId, { status: action === 'revoke' ? 'inactive' : 'verified' });
  if (action === 'revoke') return new HttpResponse(null, { status: 204 });
  links[userId] += '-renewed';
  return HttpResponse.json({ accessLinkUrl: links[userId] });
};

const rename = (userId: number, change: { displayName: string }) => {
  renames.push(change);
  if (onTeam(userId).status === 'inactive') {
    return refused('This Project-Level User is revoked. Restore them first');
  }
  const wanted = change.displayName.toLowerCase();
  const others = team.filter(member => member.userId !== userId);
  if (others.some(({ displayName }) => displayName.toLowerCase() === wanted)) {
    return refused('Display name is already taken in this project');
  }
  changePerson(userId, change);
  return HttpResponse.json({ user: { id: userId, ...change }, role: ROLES.PROJECT_TRANSLATOR });
};

/** The next request for Team 2 gets this answer. */
const answerNext = (action: AccessLinkAction, answer: Answer) =>
  server.use(http.post(actionUrl(action, TEAM_2), answer, { once: true }));
const answerNextRename = (answer: Answer) =>
  server.use(http.patch(personUrl(TEAM_2), answer, { once: true }));
const answerNextRead = (answer: Answer) =>
  server.use(http.get(linkUrl(TEAM_2), answer, { once: true }));

/** An answer that waits until the test releases it. */
function held(answer: Answer): { answer: Answer; release: () => void } {
  let release = () => {};
  const released = new Promise<void>(resolve => {
    release = resolve;
  });
  return { answer: () => released.then(answer), release };
}

const accessWindow = () => screen.getByRole('dialog', { name: 'Access Link' });
const linkField = () => within(accessWindow()).findByRole('textbox', { name: 'Access link' });
const noLinkField = () =>
  expect(screen.queryByRole('textbox', { name: 'Access link' })).not.toBeInTheDocument();
const button = (name: string) => within(accessWindow()).getByRole('button', { name });
const nameField = () => within(accessWindow()).getByRole('textbox', { name: /Display Name/ });
const noNameField = () =>
  expect(screen.queryByRole('textbox', { name: /Display Name/ })).not.toBeInTheDocument();

// The open window hides the card from screen readers, and these look at it even then.
const row = (name: string) =>
  screen.getByRole('row', { name: new RegExp(`^${name} `), hidden: true });
const badge = (name: string) =>
  within(row(name)).getByRole('button', { name: /^(Access link|Revoked)$/, hidden: true });

const closeButtonOfRevoked = () =>
  within(accessWindow()).getAllByRole('button', { name: 'Close' })[1];
const qrCode = () =>
  within(accessWindow()).getByRole('img', { name: 'QR code for the access link' }).innerHTML;
const namesOnCard = () =>
  screen
    .getAllByRole('row', { hidden: true })
    .slice(1)
    .map(({ textContent }) => /^(Alice|Ana|Tablet 3|Team 2)/.exec(textContent)?.[0]);
const toastOnScreen = () => document.querySelector('[data-sonner-toast]');

async function renderCard() {
  const { user, unmount } = renderWithProviders(
    <>
      <AssignProjectUsers
        chapterAssignments={[]}
        organizationId={1}
        projectId={5}
        users={[]}
        usersLoading={false}
      />
      <Toaster />
    </>
  );
  await screen.findByRole('row', { name: /^Alice / });
  return { user, unmount };
}

async function openWindowOf(name: string) {
  const { user, unmount } = await renderCard();
  await user.click(badge(name));
  return { user, unmount };
}

/** Opens the window of Team 2 and goes as far as the button that sends the request. */
async function getReadyTo(action: AccessLinkAction) {
  if (action === 'restore') changePerson(TEAM_2, { status: 'inactive' });
  const { user } = await openWindowOf('Team 2');
  if (action !== 'restore') {
    await linkField();
    await user.click(button(OPENERS[action]));
  }
  return { user };
}

/** Opens the window of Team 2 with their name in the field. */
async function startRenaming() {
  const { user } = await openWindowOf('Team 2');
  await linkField();
  await user.click(button('Rename'));
  return { user };
}

async function closeWindow(user: User) {
  await user.click(button('Done'));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

function startApi() {
  team = [
    person(1, 'Alice', 'standard'),
    person(TEAM_2, 'Team 2', 'project_level'),
    person(TABLET_3, 'Tablet 3', 'project_level', ROLES.PROJECT_OBSERVER),
  ];
  links = {
    [TEAM_2]: 'https://fluent.example/a/link-of-team-2',
    [TABLET_3]: 'https://fluent.example/a/link-of-tablet-3',
  };
  viewings = [];
  requests = [];
  renames = [];
}

beforeEach(async () => {
  await initShippedI18n();
  startApi();
  server.use(
    http.get(`${projectUrl}/users`, () => HttpResponse.json(team)),
    http.get(linkUrl(':userId'), ({ params }) => readLink(Number(params.userId))),
    http.patch(personUrl(':userId'), async ({ params, request }) =>
      rename(Number(params.userId), (await request.json()) as { displayName: string })
    ),
    ...(['regenerate', 'revoke', 'restore'] as const).map(action =>
      http.post(actionUrl(action, ':userId'), ({ params }) =>
        perform(action, Number(params.userId))
      )
    )
  );
});

afterEach(() => notifyManager.setScheduler(defaultScheduler));

describe('Project Team card: Access Link window (#664)', () => {
  it('opens the link of the person from their badge', async () => {
    const { user } = await renderCard();
    expect(badge('Team 2')).toHaveTextContent('Access link');
    expect(badge('Team 2')).toHaveAccessibleDescription('Show access link');

    await user.click(badge('Team 2'));

    expect(await linkField()).toHaveValue(links[TEAM_2]);
    expect(accessWindow()).toHaveTextContent('Team 2 (Translator)');
    expect(accessWindow()).toHaveTextContent(
      'Have them scan the QR code on their device, or send them the link.'
    );
    expect(
      within(accessWindow()).getByRole('img', { name: 'QR code for the access link' })
    ).toBeInTheDocument();
    expect(accessWindow()).toHaveTextContent(
      'Anyone with this link can sign in as Team 2. Click their "Access link" badge on the Project Team card to see it again.'
    );
    expect(viewings).toEqual([TEAM_2]);
  });

  it('marks who is revoked, and their badge opens a window without a link', async () => {
    changePerson(TEAM_2, { status: 'inactive' });
    const { user } = await renderCard();
    expect(badge('Team 2')).toHaveTextContent('Revoked');
    expect(badge('Team 2')).toHaveAccessibleDescription('Restore access');
    expect(badge('Tablet 3')).toHaveTextContent('Access link');
    const name = (text: string) => within(row(text)).getByText(text);
    expect(name('Team 2')).toHaveClass('text-muted-foreground');
    expect(name('Tablet 3')).not.toHaveClass('text-muted-foreground');

    await user.click(badge('Team 2'));

    expect(accessWindow()).toHaveTextContent('Team 2 (Translator) · Access revoked');
    expect(accessWindow()).toHaveTextContent(
      "This person can't sign in. Their old link no longer works. Restoring access creates a new link."
    );
    expect(
      within(accessWindow())
        .getAllByRole('button')
        .map(({ textContent, ariaLabel }) => ariaLabel ?? textContent)
    ).toEqual(['Close', 'Close', 'Restore access']);
    noLinkField();
    expect(screen.queryByRole('img', { name: 'QR code for the access link' })).toBeNull();
    expect(viewings).toEqual([]);
  });

  it('says why the link did not load, and loads it on Try again', async () => {
    server.use(http.get(linkUrl(TEAM_2), apiFails, { once: true }));
    const { user } = await openWindowOf('Team 2');

    expect(await screen.findByRole('alert')).toHaveTextContent(API_FAILURE);
    noLinkField();

    await user.click(button('Try again'));

    expect(await linkField()).toHaveValue(links[TEAM_2]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says in our words that the link did not load without a connection', async () => {
    server.use(http.get(linkUrl(TEAM_2), () => HttpResponse.error()));
    await openWindowOf('Team 2');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't reach the server. Check your connection and try again."
    );
  });

  it('shows the person as revoked when someone else revoked them first', async () => {
    const { user } = await renderCard();
    changePerson(TEAM_2, { status: 'inactive' });

    await user.click(badge('Team 2'));

    expect(await screen.findByText(/Access revoked/)).toBeInTheDocument();
    await waitFor(() => expect(badge('Team 2')).toHaveTextContent('Revoked'));
    expect(button('Restore access')).toBeEnabled();
  });

  it('asks for the link on each opening, and never shows the one of someone else', async () => {
    const { user } = await openWindowOf('Team 2');
    await linkField();
    await closeWindow(user);

    for (const [name, userId] of [
      ['Team 2', TEAM_2],
      ['Tablet 3', TABLET_3],
    ] as const) {
      links[userId] = `https://fluent.example/a/newer-link-of-${userId}`;
      const slow = held(() => readLink(userId));
      server.use(http.get(linkUrl(userId), slow.answer, { once: true }));

      await user.click(badge(name));
      expect(accessWindow()).toHaveTextContent(name);
      noLinkField();
      slow.release();

      expect(await linkField()).toHaveValue(links[userId]);
      await closeWindow(user);
    }
    expect(viewings).toEqual([TEAM_2, TEAM_2, TABLET_3]);
  });

  it.each<[string, (user: User) => Promise<void>]>([
    ['Done', user => user.click(button('Done'))],
    ['the X', user => user.click(button('Close'))],
    ['Esc', user => user.keyboard('{Escape}')],
  ])('gives the focus back to the badge after %s', async (_way, close) => {
    const { user } = await openWindowOf('Team 2');
    await linkField();

    await close(user);

    await waitFor(() => expect(badge('Team 2')).toHaveFocus());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stays open when the manager clicks outside it', async () => {
    const { user } = await openWindowOf('Team 2');
    await linkField();

    await user.click(document.querySelector('[data-slot="dialog-overlay"]')!);

    expect(accessWindow()).toBeInTheDocument();
  });

  it('stays open when the project team does not load again', async () => {
    const { user } = await openWindowOf('Team 2');
    await linkField();

    server.use(http.get(`${projectUrl}/users`, () => new Response(null, { status: 500 })));
    act(() => {
      window.dispatchEvent(new Event('visibilitychange'));
    });
    await screen.findByText('Error: Loading users failed.');

    expect(await linkField()).toHaveValue(links[TEAM_2]);
    expect(accessWindow()).toHaveTextContent('Team 2 (Translator)');
    await closeWindow(user);
  });

  it('asks before it creates a new link, and shows the new one at once', async () => {
    changePerson(TEAM_2, { displayName: 'Ana <3' });
    const { user } = await openWindowOf('Ana <3');
    const oldLink = links[TEAM_2];
    expect(await linkField()).toHaveValue(oldLink);
    const oldQrCode = qrCode();
    await user.click(button('Copy'));
    await within(accessWindow()).findByRole('button', { name: 'Copied' });

    await user.click(button('Regenerate link'));

    const question = within(accessWindow()).getByRole('group', { name: /^Create a new link/ });
    expect(question).toHaveTextContent(
      'Create a new link for Ana <3? The current link will stop working, and any device using it will be signed out.'
    );
    expect(within(question).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    for (const name of ['Regenerate link', 'Revoke access', 'Done']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(requests).toEqual([]);

    await user.click(button('Regenerate'));

    expect(await screen.findByText(REGENERATED)).toHaveFocus();
    expect(await linkField()).toHaveValue(links[TEAM_2]);
    expect(links[TEAM_2]).not.toBe(oldLink);
    expect(qrCode()).not.toBe(oldQrCode);
    expect(button('Copy')).toBeInTheDocument();
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(button('Regenerate link')).toBeInTheDocument();
    expect(button('Done')).toBeInTheDocument();
    expect(requests).toEqual(['regenerate']);
    expect(viewings).toEqual([TEAM_2]);
  });

  it('asks before it revokes, and leaves no link on the screen', async () => {
    const { user } = await openWindowOf('Team 2');
    await linkField();

    await user.click(button('Revoke access'));

    const question = within(accessWindow()).getByRole('group', { name: /^Revoke/ });
    expect(question).toHaveTextContent(
      "Revoke Team 2's access? Their link will stop working, and any device using it will be signed out. You can restore access later with a new link."
    );
    expect(within(question).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(requests).toEqual([]);

    await user.click(button('Revoke'));

    expect(await screen.findByText(REVOKED)).toBeInTheDocument();
    expect(accessWindow()).toHaveTextContent('Team 2 (Translator) · Access revoked');
    noLinkField();
    expect(screen.queryByRole('img', { name: 'QR code for the access link' })).toBeNull();
    // Not on Restore access, where pressing Enter once too often would undo it.
    expect(closeButtonOfRevoked()).toHaveFocus();
    expect(closeButtonOfRevoked()).toHaveAccessibleDescription(REVOKED);
    expect(badge('Team 2')).toHaveTextContent('Revoked');
    expect(requests).toEqual(['revoke']);
  });

  it('leaves the question only when it can say what happened', async () => {
    const { user } = await getReadyTo('revoke');
    // The window hears about the new state before the action is over, as it can in a browser.
    notifyManager.setScheduler(callback => callback());

    await user.click(button('Revoke'));

    await screen.findByText(REVOKED);
    expect(closeButtonOfRevoked()).toHaveFocus();
  });

  it('restores with a new link', async () => {
    const oldLink = links[TEAM_2];
    const { user } = await getReadyTo('restore');

    await user.click(button('Restore access'));

    expect(await screen.findByText(RESTORED)).toHaveFocus();
    expect(await linkField()).toHaveValue(links[TEAM_2]);
    expect(links[TEAM_2]).not.toBe(oldLink);
    expect(badge('Team 2')).toHaveTextContent('Access link');
    expect(requests).toEqual(['restore']);
    expect(viewings).toEqual([]);
  });

  it.each<[string, (user: User) => Promise<void>]>([
    ['Cancel', user => user.click(button('Cancel'))],
    ['Esc', user => user.keyboard('{Escape}')],
  ])('asks nothing of the API on %s, and goes back to the button', async (_way, giveUp) => {
    const { user } = await openWindowOf('Team 2');
    await linkField();

    for (const opener of Object.values(OPENERS)) {
      await user.click(button(opener));
      expect(screen.getByRole('group')).toBeInTheDocument();
      await giveUp(user);
      expect(screen.queryByRole('group')).not.toBeInTheDocument();
      expect(button(opener)).toHaveFocus();
    }
    expect(requests).toEqual([]);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('goes back to the button with an older notice on the screen too', async () => {
    const { user } = await getReadyTo('regenerate');
    await user.click(button('Regenerate'));
    const notice = await screen.findByText(REGENERATED);

    for (const opener of [...Object.values(OPENERS), 'Rename']) {
      await user.click(button(opener));
      await user.keyboard('{Escape}');
      expect(button(opener)).toHaveFocus();
      expect(notice).toBeInTheDocument();
    }
  });

  it.each<{ action: AccessLinkAction; done: boolean; says: string }>([
    { action: 'regenerate', done: true, says: REGENERATED },
    { action: 'regenerate', done: false, says: NO_CONNECTION },
    { action: 'revoke', done: true, says: REVOKED },
    { action: 'revoke', done: false, says: NO_CONNECTION },
    { action: 'restore', done: true, says: RESTORED },
    { action: 'restore', done: false, says: NO_CONNECTION },
  ])(
    'says what happened when no answer came ($action, done: $done)',
    async ({ action, done, says }) => {
      const { user } = await getReadyTo(action);
      const newRead = held(() => readLink(TEAM_2));
      answerNextRead(newRead.answer);
      answerNext(action, () => {
        if (done) perform(action, TEAM_2);
        return HttpResponse.error();
      });

      await user.click(button(SENDERS[action]));

      // Nobody knows yet if the old link still works.
      await waitFor(noLinkField);
      expect(screen.queryByText(says)).not.toBeInTheDocument();
      newRead.release();

      const message = await screen.findByText(says);
      const isRevoked = onTeam(TEAM_2).status === 'inactive';
      if (isRevoked) noLinkField();
      else expect(await linkField()).toHaveValue(links[TEAM_2]);
      expect(badge('Team 2')).toHaveTextContent(isRevoked ? 'Revoked' : 'Access link');
      if (says === NO_CONNECTION) {
        expect(button(action === 'restore' ? 'Restore access' : OPENERS[action])).toHaveFocus();
      } else {
        expect(isRevoked ? closeButtonOfRevoked() : message).toHaveFocus();
      }
    }
  );

  it('waits for the link to tell about a new one when it does not load either', async () => {
    const { user } = await getReadyTo('regenerate');
    answerNextRead(apiFails);
    answerNext('regenerate', () => {
      perform('regenerate', TEAM_2);
      return HttpResponse.error();
    });

    await user.click(button('Regenerate'));

    expect(await screen.findByRole('alert')).toHaveTextContent(API_FAILURE);
    noLinkField();
    expect(screen.queryByText(REGENERATED)).not.toBeInTheDocument();
    expect(button('Regenerate link')).toHaveFocus();

    await user.click(button('Try again'));

    expect(await screen.findByText(REGENERATED)).toHaveFocus();
    expect(await linkField()).toHaveValue(links[TEAM_2]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('believes the card about a Revoke when the link does not load either', async () => {
    const { user } = await getReadyTo('revoke');
    answerNextRead(apiFails);
    answerNext('revoke', () => {
      perform('revoke', TEAM_2);
      return HttpResponse.error();
    });

    await user.click(button('Revoke'));

    expect(await screen.findByText(REVOKED)).toBeInTheDocument();
    expect(closeButtonOfRevoked()).toHaveFocus();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not call the link new when it never saw the old one', async () => {
    answerNextRead(apiFails);
    const { user } = await openWindowOf('Team 2');
    await screen.findByText(API_FAILURE);
    answerNext('regenerate', () => HttpResponse.error());

    await user.click(button('Regenerate link'));
    await user.click(button('Regenerate'));

    expect(await screen.findByText(NO_CONNECTION)).toBeInTheDocument();
    expect(await linkField()).toHaveValue(links[TEAM_2]);
    expect(screen.queryByText(REGENERATED)).not.toBeInTheDocument();
  });

  it('restores on the second try when the link does not load after the first', async () => {
    const { user } = await getReadyTo('restore');
    answerNextRead(apiFails);
    answerNext('restore', () => {
      perform('restore', TEAM_2);
      return HttpResponse.error();
    });

    await user.click(button('Restore access'));
    expect(await screen.findByRole('alert')).toHaveTextContent(NO_CONNECTION);
    expect(accessWindow()).toHaveTextContent('Team 2 (Translator) · Access revoked');
    await user.click(button('Restore access'));

    expect(await screen.findByText(ALREADY_RESTORED)).toHaveFocus();
    expect(await linkField()).toHaveValue(links[TEAM_2]);
  });

  it.each<AccessLinkAction>(['regenerate', 'revoke', 'restore'])(
    'says so when someone else changed the access first (%s)',
    async action => {
      const { user } = await getReadyTo(action);
      perform(action === 'restore' ? 'restore' : 'revoke', TEAM_2);

      await user.click(button(SENDERS[action]));

      if (action === 'restore') {
        expect(await screen.findByText(ALREADY_RESTORED)).toHaveFocus();
        expect(await linkField()).toHaveValue(links[TEAM_2]);
        expect(badge('Team 2')).toHaveTextContent('Access link');
      } else {
        expect(await screen.findByText(ALREADY_REVOKED)).toBeInTheDocument();
        noLinkField();
        expect(closeButtonOfRevoked()).toHaveFocus();
        expect(closeButtonOfRevoked()).toHaveAccessibleDescription(ALREADY_REVOKED);
        expect(badge('Team 2')).toHaveTextContent('Revoked');
      }
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }
  );

  it('still regenerates and revokes when the link does not load', async () => {
    answerNextRead(apiFails);
    const { user } = await openWindowOf('Team 2');
    await screen.findByText(API_FAILURE);

    await user.click(button('Regenerate link'));
    await user.click(button('Regenerate'));
    expect(await screen.findByText(REGENERATED)).toBeInTheDocument();
    expect(await linkField()).toHaveValue(links[TEAM_2]);
    await closeWindow(user);

    answerNextRead(apiFails);
    await user.click(badge('Team 2'));
    await screen.findByText(API_FAILURE);
    await user.click(button('Revoke access'));
    await user.click(button('Revoke'));
    expect(await screen.findByText(REVOKED)).toBeInTheDocument();
  });

  it.each<AccessLinkAction>(['regenerate', 'revoke', 'restore'])(
    'sends one request for a double click, or for Enter pressed twice (%s)',
    async action => {
      const { user } = await getReadyTo(action);
      const slow = held(() => perform(action, TEAM_2));
      answerNext(action, slow.answer);

      await user.dblClick(button(SENDERS[action]));
      await user.keyboard('{Enter}');
      slow.release();

      await screen.findByText(/^(New link created|Access revoked\.|Access restored)/);
      expect(requests).toEqual([action]);
    }
  );

  // The screen can change between the two presses of a double click. The second one then falls on
  // the button that took the place of the first.
  it.each([
    [['Rename'], 'Save'],
    [['Revoke access'], 'Revoke'],
    [['Revoke access', 'Revoke'], 'Restore access'],
    [['Regenerate link', 'Regenerate'], 'Done'],
  ])('ignores the second press of a double click (after %s, on %s)', async (presses, next) => {
    const { user } = await openWindowOf('Team 2');
    await linkField();
    for (const name of presses) await user.click(button(name));
    const newButton = await within(accessWindow()).findByRole('button', { name: next });
    const before = accessWindow().innerHTML;

    // Not prevented, the press would move the focus there, and the next Enter would use the button.
    const wasPrevented = !fireEvent.mouseDown(newButton, { detail: 2 });
    fireEvent.click(newButton, { detail: 2 });

    expect(wasPrevented).toBe(true);
    expect(accessWindow().innerHTML).toBe(before);
  });

  it('selects the whole link on a double click', async () => {
    const { user } = await openWindowOf('Team 2');
    const field = (await linkField()) as HTMLInputElement;

    await user.dblClick(field);

    const { selectionStart, selectionEnd } = field;
    expect(field.value.slice(selectionStart!, selectionEnd!)).toBe(links[TEAM_2]);
  });

  it('selects a word of the name on a double click', async () => {
    const { user } = await startRenaming();
    const field = nameField() as HTMLInputElement;

    await user.dblClick(field);

    const { selectionStart, selectionEnd } = field;
    expect(field.value.slice(selectionStart!, selectionEnd!)).toBe('2');
  });

  // Copying the link is the next thing to do after Regenerate, and the old one may be dead already.
  it.each([
    ['regenerate', REGENERATED],
    ['revoke', REVOKED],
  ] as const)(
    'takes the link off the screen while it is on its way to %s',
    async (action, says) => {
      const { user } = await getReadyTo(action);
      const slow = held(() => perform(action, TEAM_2));
      answerNext(action, slow.answer);

      await user.click(button(SENDERS[action]));

      noLinkField();
      expect(
        within(accessWindow())
          .getAllByRole('button')
          .map(({ textContent, ariaLabel }) => ariaLabel ?? textContent)
      ).toEqual(['Close', 'Rename', SENDERS[action], 'Cancel']);
      slow.release();
      expect(await screen.findByText(says)).toBeInTheDocument();
    }
  );

  it.each<AccessLinkAction>(['regenerate', 'restore'])(
    'holds everything but closing while an action is on its way (%s)',
    async action => {
      const { user } = await getReadyTo(action);
      const slow = held(() => perform(action, TEAM_2));
      answerNext(action, slow.answer);

      const sender = button(SENDERS[action]);
      await user.click(sender);
      if (action === 'regenerate') {
        expect(button('Cancel')).toBeDisabled();
        expect(button('Rename')).toBeDisabled();
      }
      await user.keyboard('{Escape}');
      expect(sender).toHaveFocus();
      // In a browser, a button that gets disabled loses the focus.
      expect(sender).toBeEnabled();
      expect(sender).toHaveAttribute('aria-disabled', 'true');

      await user.click(within(accessWindow()).getAllByRole('button', { name: 'Close' })[0]);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      slow.release();
    }
  );

  it('does not load the link again while an action is on its way', async () => {
    answerNextRead(apiFails);
    const { user } = await openWindowOf('Team 2');
    await screen.findByText(API_FAILURE);
    const slow = held(() => perform('regenerate', TEAM_2));
    answerNext('regenerate', slow.answer);

    await user.click(button('Regenerate link'));
    expect(button('Try again')).toBeEnabled();
    await user.click(button('Regenerate'));
    expect(button('Try again')).toBeDisabled();
    slow.release();

    expect(await screen.findByText(REGENERATED)).toBeInTheDocument();
  });

  it.each([
    ['regenerate', 'Regenerate link: Team 2'],
    ['revoke', 'Revoke access: Team 2'],
    ['restore', 'Restore access: Team 2'],
  ] as const)(
    'says which action failed, and for whom, when the window closed first (%s)',
    async (action, title) => {
      const { user } = await getReadyTo(action);
      const badgeBefore = badge('Team 2').textContent;
      const slow = held(apiFails);
      answerNext(action, slow.answer);

      await user.click(button(SENDERS[action]));
      await user.click(within(accessWindow()).getAllByRole('button', { name: 'Close' })[0]);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(toastOnScreen()).toBeNull();
      slow.release();

      expect(await screen.findByText(API_FAILURE)).toBeInTheDocument();
      expect(toastOnScreen()).toHaveTextContent(title);
      expect(badge('Team 2')).toHaveTextContent(badgeBefore!);
    }
  );

  it.each([
    ['it worked', () => {}],
    ['someone else did it first', () => changePerson(TEAM_2, { status: 'inactive' })],
  ])('says nothing when the window closed first and %s', async (_case, meanwhile) => {
    const { user } = await getReadyTo('revoke');
    const slow = held(() => {
      meanwhile();
      return perform('revoke', TEAM_2);
    });
    answerNext('revoke', slow.answer);

    await user.click(button('Revoke'));
    await user.click(button('Close'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    slow.release();

    await waitFor(() => expect(badge('Team 2')).toHaveTextContent('Revoked'));
    expect(toastOnScreen()).toBeNull();
  });

  it.each<[string, (user: User) => Promise<void>]>([
    ['Enter', user => user.keyboard('{Enter}')],
    ['Save', user => user.click(button('Save'))],
  ])('renames with %s', async (_way, save) => {
    const { user } = await getReadyTo('regenerate');
    await user.click(button('Regenerate'));
    await screen.findByText(REGENERATED);
    expect(namesOnCard()).toEqual(['Alice', 'Tablet 3', 'Team 2']);

    await user.click(button('Rename'));
    const field = nameField() as HTMLInputElement;
    expect(field).toHaveFocus();
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe('Team 2');
    await user.keyboard(' Ana ');
    await save(user);

    await waitFor(noNameField);
    expect(accessWindow()).toHaveTextContent('Ana (Translator)');
    expect(accessWindow()).toHaveTextContent('Anyone with this link can sign in as Ana.');
    expect(namesOnCard()).toEqual(['Alice', 'Ana', 'Tablet 3']);
    expect(button('Rename')).toHaveFocus();
    expect(screen.queryByText(REGENERATED)).not.toBeInTheDocument();
    expect(renames).toEqual([{ displayName: 'Ana' }]);
  });

  it('only closes the field when the name is the same', async () => {
    const { user } = await startRenaming();

    await user.type(nameField(), ' {Enter}');

    noNameField();
    expect(button('Rename')).toHaveFocus();
    expect(renames).toEqual([]);
  });

  it('saves no empty name, and takes 100 characters at most', async () => {
    const { user } = await startRenaming();

    await user.clear(nameField());
    await user.type(nameField(), ' {Enter}');

    expect(button('Save')).toBeDisabled();
    expect(nameField()).toBeInTheDocument();
    expect(renames).toEqual([]);

    await user.clear(nameField());
    await user.paste('W'.repeat(101));
    expect(nameField()).toHaveValue('W'.repeat(100));
  });

  it.each<[string, (user: User) => Promise<void>]>([
    ['Esc', user => user.keyboard('{Escape}')],
    ['Cancel', user => user.click(button('Cancel'))],
  ])('cancels only the edit with %s', async (_way, giveUp) => {
    const { user } = await startRenaming();
    await user.keyboard('Ana');

    await giveUp(user);

    noNameField();
    expect(accessWindow()).toHaveTextContent('Team 2 (Translator)');
    expect(button('Rename')).toHaveFocus();
    expect(renames).toEqual([]);

    await user.click(button('Rename'));
    expect(nameField()).toHaveValue('Team 2');
  });

  it('leaves the edit when the manager asks for something else', async () => {
    const { user } = await startRenaming();
    await user.keyboard('Tablet 3{Enter}');
    await screen.findByText(/is already used/);

    await user.click(button('Revoke access'));

    noNameField();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(button('Cancel'));
    expect(button('Revoke access')).toHaveFocus();
  });

  it('shows a repeated name next to the field', async () => {
    const { user } = await startRenaming();

    await user.keyboard('TABLET 3');
    await user.click(button('Save'));

    expect(await screen.findByRole('alert')).toHaveTextContent(nameTaken('TABLET 3'));
    expect(nameField()).toBeInvalid();
    expect(nameField()).toHaveAccessibleDescription(/is already used by someone/);
    expect(nameField()).toHaveFocus();
    expect(button('Save')).toBeDisabled();

    await user.type(nameField(), '0');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(nameField()).toBeValid();
    await user.click(button('Save'));
    await waitFor(noNameField);
    expect(accessWindow()).toHaveTextContent('TABLET 30 (Translator)');
    expect(renames).toEqual([{ displayName: 'TABLET 3' }, { displayName: 'TABLET 30' }]);
    expect(viewings).toEqual([TEAM_2]);
  });

  it('takes the warning away with the edit', async () => {
    const { user } = await startRenaming();
    await user.keyboard('Tablet 3{Enter}');
    await screen.findByRole('alert');

    await user.click(button('Cancel'));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(button('Rename'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps what was typed when the API fails', async () => {
    const { user } = await startRenaming();
    answerNextRename(apiFails);

    await user.keyboard('Ana');
    await user.click(button('Save'));

    expect(await screen.findByRole('alert')).toHaveTextContent(API_FAILURE);
    expect(nameField()).toHaveValue('Ana');
    expect(button('Save')).toHaveFocus();

    const slow = held(() => rename(TEAM_2, { displayName: 'Ana' }));
    answerNextRename(slow.answer);
    await user.click(button('Save'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    slow.release();

    await waitFor(noNameField);
    expect(accessWindow()).toHaveTextContent('Ana (Translator)');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not rename someone who was revoked first', async () => {
    const { user } = await startRenaming();
    perform('revoke', TEAM_2);

    await user.keyboard('Ana{Enter}');

    expect(await screen.findByText(ALREADY_REVOKED)).toBeInTheDocument();
    expect(accessWindow()).toHaveTextContent('Team 2 (Translator) · Access revoked');
    expect(closeButtonOfRevoked()).toHaveFocus();
    expect(badge('Team 2')).toHaveTextContent('Revoked');
  });

  it('says that the name did not change when the person was revoked and restored', async () => {
    const { user } = await startRenaming();
    const oldLink = links[TEAM_2];
    answerNextRename(() => {
      perform('revoke', TEAM_2);
      const answer = rename(TEAM_2, { displayName: 'Ana' });
      perform('restore', TEAM_2);
      return answer;
    });

    await user.keyboard('Ana{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The name was not changed. Try again.'
    );
    expect(await linkField()).toHaveValue(links[TEAM_2]);
    expect(links[TEAM_2]).not.toBe(oldLink);
    noNameField();
    expect(accessWindow()).toHaveTextContent('Team 2 (Translator)');
    expect(button('Rename')).toHaveFocus();
  });

  it('holds everything but closing while a name is being saved', async () => {
    const { user } = await startRenaming();
    const slow = held(() => rename(TEAM_2, { displayName: 'Ana' }));
    answerNextRename(slow.answer);

    await user.keyboard('Ana{Enter}');
    await user.keyboard('{Enter}n{Escape}');

    expect(nameField()).toHaveValue('Ana');
    for (const name of ['Cancel', 'Regenerate link', 'Revoke access']) {
      expect(button(name)).toBeDisabled();
    }
    expect(await linkField()).toHaveValue(links[TEAM_2]);
    slow.release();
    await waitFor(noNameField);
    expect(accessWindow()).toHaveTextContent('Ana (Translator)');
    expect(renames).toEqual([{ displayName: 'Ana' }]);
  });

  it('says that the name did not change when the window closed first', async () => {
    const { user } = await startRenaming();
    const slow = held(() => rename(TEAM_2, { displayName: 'Tablet 3' }));
    answerNextRename(slow.answer);

    await user.keyboard('Tablet 3{Enter}');
    await closeWindow(user);
    slow.release();

    await waitFor(() => expect(toastOnScreen()).toHaveTextContent(nameTaken('Tablet 3')));
    expect(toastOnScreen()).toHaveTextContent('Rename: Team 2');
  });

  it('reads the same when the file with the texts does not load', async () => {
    const wordsIn = (element: HTMLElement) => [
      element.textContent,
      ...Array.from(element.querySelectorAll('[aria-label], [title]'), child =>
        ['aria-label', 'title'].map(name => child.getAttribute(name))
      ),
    ];
    const everyScreen = async () => {
      startApi();
      answerNextRead(apiFails);
      const { user, unmount } = await renderCard();
      const card = wordsIn(row('Team 2'));
      const seen = [card];
      const see = () => seen.push(wordsIn(accessWindow()));

      await user.click(badge('Team 2'));
      await screen.findByRole('alert');
      see();
      await user.click(button('Try again'));
      await linkField();
      see();
      await user.click(button('Rename'));
      await user.keyboard('Tablet 3{Enter}');
      await screen.findByRole('alert');
      see();
      await user.click(button('Regenerate link'));
      see();
      await user.click(button('Regenerate'));
      await screen.findByText(REGENERATED);
      see();
      await user.click(button('Revoke access'));
      see();
      await user.click(button('Revoke'));
      await screen.findByText(REVOKED);
      see();
      seen.push(wordsIn(row('Team 2')));
      await user.click(button('Restore access'));
      await screen.findByText(RESTORED);
      see();
      perform('revoke', TEAM_2);
      await user.click(button('Revoke access'));
      await user.click(button('Revoke'));
      await screen.findByText(ALREADY_REVOKED);
      perform('restore', TEAM_2);
      await user.click(button('Restore access'));
      await screen.findByText(ALREADY_RESTORED);
      unmount();
      return seen;
    };
    const shipped = await everyScreen();

    await initShippedI18n({});

    expect(await everyScreen()).toEqual(shipped);
  });
});

describe('Project Team card: the row of someone with an access link (#664)', () => {
  it.each<{ name: string; roles: string[] }>([
    { name: 'Team 2', roles: ['Translator', 'Observer'] },
    { name: 'Alice', roles: ['Project Manager', 'Translator', 'Observer'] },
  ])('offers $name the roles $roles', async ({ name, roles }) => {
    const { user } = await renderCard();

    await user.click(within(row(name)).getByRole('button', { name: 'Translator' }));

    const offered = within(screen.getByRole('dialog')).getAllByRole('button');
    expect(offered.map(({ textContent }) => textContent)).toEqual(roles);
  });

  it('shows the role of a revoked person as text', async () => {
    changePerson(TEAM_2, { status: 'inactive' });
    await renderCard();

    expect(within(row('Team 2')).getByText('Translator')).toBeInTheDocument();
    expect(
      within(row('Team 2')).queryByRole('button', { name: 'Translator' })
    ).not.toBeInTheDocument();
    expect(within(row('Tablet 3')).getByRole('button', { name: 'Observer' })).toBeInTheDocument();
  });

  it('offers to remove an account, and nobody who signs in with a link', async () => {
    changePerson(TEAM_2, { status: 'inactive' });
    await renderCard();
    const removal = (name: string) =>
      within(row(name)).queryByRole('button', { name: 'Remove user from project' });

    expect(removal('Alice')).toBeInTheDocument();
    expect(removal('Team 2')).not.toBeInTheDocument();
    expect(removal('Tablet 3')).not.toBeInTheDocument();
  });
});
