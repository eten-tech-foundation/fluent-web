import { useEffect, useState } from 'react';

import { http, HttpResponse } from 'msw';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { type ProjectUser } from '@/features/projects/hooks/useProjectUsers';
import { config } from '@/lib/config';
import { ROLES } from '@/lib/types';
import { server } from '@/test/msw/server';
import { fireEvent, renderWithProviders, screen, waitFor, within } from '@/test/render';
import { initShippedI18n } from '@/test/shipped-i18n';

import { AssignProjectUsers } from './AssignProjectUsers';

vi.mock('@/store/store', () => ({
  useAppStore: () => ({ userdetail: { id: 99, username: 'admin', lastActiveOrgId: 1 } }),
}));

const LINK = 'https://fluent.example/a/link-of-the-person';
const TABS = ['Existing User', 'Invite by Email', 'Invite by Link'];

type Answer = () => Response | Promise<Response>;

const created: Answer = () => HttpResponse.json({ accessLinkUrl: LINK }, { status: 201 });
const nameTaken: Answer = () =>
  HttpResponse.json({ message: 'Display name is already taken in this project' }, { status: 409 });
const apiFails: Answer = () =>
  HttpResponse.json({ message: 'Access links are not configured' }, { status: 503 });
const noAnswer: Answer = () => HttpResponse.error();

/** An answer that waits until the test releases it. */
function held(answer: Answer): { answer: Answer; release: () => void } {
  let release = () => {};
  const released = new Promise<void>(resolve => {
    release = resolve;
  });
  return { answer: () => released.then(answer), release };
}

const person = (userId: number, displayName: string, kind?: ProjectUser['kind']): ProjectUser => ({
  projectId: 5,
  userId,
  displayName,
  kind,
  roleID: 5,
  roleName: ROLES.PROJECT_TRANSLATOR,
});

/** What the API has as the project team, and how many times the card asked for it. */
let team: ProjectUser[];
let teamReads: number;

/** Gives each creation the next answer, then creates. Returns the bodies sent so far. */
function answerCreations(...answers: Answer[]): unknown[] {
  const sent: unknown[] = [];
  server.use(
    http.post(`${config.api.url}/projects/5/access-users`, async ({ request }) => {
      sent.push(await request.json());
      return (answers.shift() ?? created)();
    })
  );
  return sent;
}

/** Opens and closes the dialog as the page does, for the browser's Back and Forward too. */
function ProjectPage() {
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    const onPopState = () => setIsOpen(open => !open);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  return (
    <AssignProjectUsers
      chapterAssignments={[]}
      isAddUserOpen={isOpen}
      organizationId={1}
      projectId={5}
      users={[]}
      usersLoading={false}
      onAddUser={() => setIsOpen(true)}
      onCloseAddUser={() => setIsOpen(false)}
    />
  );
}

type User = ReturnType<typeof renderWithProviders>['user'];

const dialog = () => screen.getByRole('dialog', { name: 'Add Project User' });
const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: /Display Name/ });
const roleField = () => screen.getByRole('combobox', { name: /Role/ });
const createButton = () => screen.getByRole('button', { name: 'Create' });
const linkField = () => screen.findByRole('textbox', { name: 'Access link' });
// The second one is the dialog's own, which its styles hide. jsdom does not load them.
const closeButton = () => screen.getAllByRole('button', { name: 'Close' })[0];
const visibleTabs = () =>
  within(dialog())
    .getAllByRole('button')
    .map(button => button.textContent)
    .filter(name => TABS.includes(name));

const clickTab = (user: User, name: string) => user.click(screen.getByRole('button', { name }));

async function clickAddUser(user: User) {
  const cardHeader = screen.getByRole('heading', { name: 'Project Team' }).parentElement!;
  await user.click(within(cardHeader).getByRole('button'));
}

async function openInviteByLink() {
  const { user, unmount } = renderWithProviders(<ProjectPage />);
  await clickAddUser(user);
  await clickTab(user, 'Invite by Link');
  return { user, unmount };
}

async function chooseObserver(user: User) {
  await user.click(roleField());
  await user.click(await screen.findByRole('option', { name: 'Observer' }));
}

beforeAll(() => {
  // jsdom implements none of these, and Radix's Select calls them.
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
});

beforeEach(async () => {
  await initShippedI18n();
  team = [];
  teamReads = 0;
  server.use(
    http.get(`${config.api.url}/projects/5/users`, () => {
      teamReads += 1;
      return HttpResponse.json(team);
    })
  );
});

describe('Add Project User: Invite by Link (#663)', () => {
  it('comes after the two other tabs and asks only for a name and a role', async () => {
    const { user } = await openInviteByLink();

    expect(visibleTabs()).toEqual(TABS);
    expect(dialog()).toHaveTextContent(
      'For someone without an email address. They sign in with a link or QR code you share, with no email or password.'
    );
    expect(within(dialog()).getAllByRole('textbox')).toEqual([nameField()]);
    expect(nameField()).toHaveAttribute('placeholder', 'e.g. Yohana M, Team 2, Tablet 3');
    expect(nameField()).toHaveAttribute('maxlength', '100');
    expect(within(dialog()).getAllByRole('combobox')).toEqual([roleField()]);
    expect(roleField()).toHaveTextContent('Translator');

    await user.click(roleField());

    const options = await screen.findAllByRole('option');
    expect(options.map(option => option.textContent)).toEqual(['Translator', 'Observer']);
  });

  it('creates only with a name', async () => {
    const { user } = await openInviteByLink();
    expect(createButton()).toBeDisabled();

    await user.type(nameField(), '   ');
    expect(createButton()).toBeDisabled();

    await user.type(nameField(), 'Team 2');
    expect(createButton()).toBeEnabled();
  });

  it('creates the person and shows their link in place of the tabs', async () => {
    const sent = answerCreations();
    const { user } = await openInviteByLink();

    await user.type(nameField(), '  Team 2 ');
    await user.click(createButton());

    expect(await linkField()).toHaveValue(LINK);
    expect(sent).toEqual([{ displayName: 'Team 2', role: 'Project Translator' }]);
    expect(dialog()).toHaveTextContent('Team 2 was added to the project as a Translator.');
    expect(dialog()).toHaveTextContent(
      'Anyone with this link can sign in as Team 2. Click their "Access link" badge on the Project Team card to see it again.'
    );
    expect(visibleTabs()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
    expect(document.activeElement).toHaveTextContent(
      /^Team 2 was added to the project as a Translator\.$/
    );
  });

  // Closed, the dialog never shows this link again.
  it.each(['{Enter}', ' '])('keeps the link when "%s" comes right after it', async key => {
    answerCreations();
    const { user } = await openInviteByLink();
    await user.type(nameField(), 'Team 2{Enter}');
    await linkField();

    await user.keyboard(key);

    expect(screen.queryByRole('textbox', { name: 'Access link' })).toHaveValue(LINK);
  });

  it('says an Observer for an Observer', async () => {
    const sent = answerCreations();
    const { user } = await openInviteByLink();

    await user.type(nameField(), 'Tablet 3');
    await chooseObserver(user);
    await user.click(createButton());

    await linkField();
    expect(sent).toEqual([{ displayName: 'Tablet 3', role: 'Project Observer' }]);
    expect(dialog()).toHaveTextContent('Tablet 3 was added to the project as an Observer.');
  });

  it('names the person as the manager typed', async () => {
    const { user } = await openInviteByLink();
    answerCreations();

    await user.type(nameField(), 'Ana <3{Enter}');

    await linkField();
    expect(dialog()).toHaveTextContent('Ana <3 was added to the project as a Translator.');
  });

  it('creates with Enter', async () => {
    const sent = answerCreations();
    const { user } = await openInviteByLink();

    await user.type(nameField(), 'Team 2{Enter}');

    await linkField();
    expect(sent).toHaveLength(1);
  });

  it('sends one request for a double click', async () => {
    const sent = answerCreations();
    const { user } = await openInviteByLink();
    await user.type(nameField(), 'Team 2');

    // The second click comes before the screen can turn the button off.
    fireEvent.click(createButton());
    fireEvent.click(createButton());

    await linkField();
    expect(sent).toHaveLength(1);
  });

  it('shows a repeated name next to the field', async () => {
    const sent = answerCreations(nameTaken);
    const { user } = await openInviteByLink();
    await user.type(nameField(), 'Ana <3');

    await user.click(createButton());

    const warning =
      '"Ana <3" is already used by someone with an access link in this project. Choose a different name.';
    expect(await screen.findByRole('alert')).toHaveTextContent(warning);
    expect(nameField()).toBeInvalid();
    expect(nameField()).toHaveAccessibleDescription(
      /is already used by someone with an access link in this project/
    );
    expect(nameField()).toHaveFocus();
    expect(createButton()).toBeDisabled();

    await user.type(nameField(), '4');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(nameField()).toBeValid();
    await user.click(createButton());
    await linkField();
    expect(sent).toEqual([
      { displayName: 'Ana <3', role: 'Project Translator' },
      { displayName: 'Ana <34', role: 'Project Translator' },
    ]);
  });

  it('keeps what was typed when the API fails', async () => {
    answerCreations(apiFails, noAnswer);
    const { user } = await openInviteByLink();
    await user.type(nameField(), 'Team 2');

    await user.click(createButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Access links are not configured');

    await user.click(createButton());
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        "Couldn't reach the server. Check your connection and try again."
      )
    );
    expect(nameField()).toHaveValue('Team 2');
    expect(nameField()).toBeValid();

    await user.click(createButton());
    expect(await linkField()).toHaveValue(LINK);
  });

  it('keeps the name while another tab is open', async () => {
    const { user } = await openInviteByLink();
    await user.type(nameField(), 'Team 2');

    await clickTab(user, 'Invite by Email');
    expect(nameField()).toHaveValue('');
    await clickTab(user, 'Invite by Link');

    expect(nameField()).toHaveValue('Team 2');
  });

  it('shows the link even if they opened another tab meanwhile', async () => {
    const slow = held(created);
    answerCreations(slow.answer);
    const { user } = await openInviteByLink();
    await user.type(nameField(), 'Team 2{Enter}');
    await clickTab(user, 'Existing User');

    slow.release();

    expect(await linkField()).toHaveValue(LINK);
    expect(visibleTabs()).toEqual([]);
  });

  it('does not show the link of an answer that came after the dialog closed', async () => {
    const slow = held(created);
    answerCreations(slow.answer);
    const { user } = await openInviteByLink();
    await user.type(nameField(), 'Team 2{Enter}');
    await user.click(closeButton());
    await clickAddUser(user);

    slow.release();

    // The card reads the team again once the answer is in.
    await waitFor(() => expect(teamReads).toBe(2));
    expect(visibleTabs()).toEqual(TABS);
    expect(screen.queryByRole('textbox', { name: 'Access link' })).not.toBeInTheDocument();
  });

  it.each<[string, (user: User) => unknown, (user: User) => unknown]>([
    ['Done', user => user.click(screen.getByRole('button', { name: 'Done' })), clickAddUser],
    ['the X', user => user.click(closeButton()), clickAddUser],
    ['Esc', user => user.keyboard('{Escape}'), clickAddUser],
    ['Back', () => fireEvent.popState(window), () => fireEvent.popState(window)],
  ])('opens on the tabs again after %s', async (_way, close, reopen) => {
    answerCreations();
    const { user } = await openInviteByLink();
    await user.type(nameField(), 'Team 2{Enter}');
    await linkField();

    await close(user);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await reopen(user);

    expect(visibleTabs()).toEqual(TABS);
    expect(screen.queryByRole('textbox', { name: 'Access link' })).not.toBeInTheDocument();
  });

  it('reads the same when the file with the texts does not load', async () => {
    const words = () => [
      dialog().textContent,
      ...Array.from(dialog().querySelectorAll('[placeholder], [aria-label]'), element =>
        ['placeholder', 'aria-label'].map(name => element.getAttribute(name))
      ),
    ];
    const everyScreen = async () => {
      answerCreations(nameTaken);
      const translator = await openInviteByLink();
      const form = words();
      await translator.user.type(nameField(), 'Team 2{Enter}');
      await screen.findByRole('alert');
      const repeated = words();
      await translator.user.type(nameField(), '2{Enter}');
      await linkField();
      const addedTranslator = words();
      translator.unmount();

      const observer = await openInviteByLink();
      await chooseObserver(observer.user);
      await observer.user.type(nameField(), 'Tablet 3{Enter}');
      await linkField();
      const addedObserver = words();
      observer.unmount();
      return { form, repeated, addedTranslator, addedObserver };
    };
    const shipped = await everyScreen();

    await initShippedI18n({});

    expect(await everyScreen()).toEqual(shipped);
  });
});

describe('Project Team card: Access link badge (#663)', () => {
  const rowOf = (name: string) => screen.findByRole('row', { name: new RegExp(name) });

  it('marks only the people who sign in with a link', async () => {
    team = [
      person(1, 'Alice', 'standard'),
      person(2, 'Bruno'),
      person(3, 'Team 2', 'project_level'),
    ];
    renderWithProviders(<ProjectPage />);

    expect(await rowOf('Team 2')).toHaveTextContent('Access link');
    expect(await rowOf('Alice')).not.toHaveTextContent('Access link');
    expect(await rowOf('Bruno')).not.toHaveTextContent('Access link');
  });

  it('shows the new person on the card after Done', async () => {
    answerCreations(() => {
      team = [person(3, 'Team 2', 'project_level')];
      return created();
    });
    const { user } = await openInviteByLink();
    await user.type(nameField(), 'Team 2{Enter}');
    await linkField();

    await user.click(screen.getByRole('button', { name: 'Done' }));

    expect(await rowOf('Team 2')).toHaveTextContent('Access link');
  });
});
