import { useEffect } from 'react';

import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { byDisplayName, type ProjectUser } from '@/features/projects/hooks/useProjectUsers';
import { fetchOrNetworkError, parseErrorMessage, postJson, readErrorBody } from '@/lib/api-utils';
import { config } from '@/lib/config';
import { ROLES } from '@/lib/types';

/** The roles a Project-Level User can have. They never manage a project. */
export const ACCESS_USER_ROLES = [ROLES.PROJECT_TRANSLATOR, ROLES.PROJECT_OBSERVER] as const;

export type AccessUserRole = (typeof ACCESS_USER_ROLES)[number];

export interface NewAccessUser {
  displayName: string;
  role: AccessUserRole;
}

export interface CreatedAccessUser extends NewAccessUser {
  /** Opens their account for whoever has it, so it stays on the screen: never stored or logged. */
  accessLinkUrl: string;
}

export type AccessLinkAction = 'regenerate' | 'revoke' | 'restore';

/** Someone else with an Access Link in the project already has this name. */
export class DisplayNameTakenError extends Error {
  constructor(readonly displayName: string) {
    super();
  }
}

/** Refused because someone else revoked or restored the person first. */
export class AccessChangedError extends Error {}

const accessUserUrl = (projectId: number, userId: number): string =>
  `${config.api.url}/projects/${projectId}/access-users/${userId}`;

const readLinkIn = async (res: Response): Promise<string> =>
  ((await res.json()) as Pick<CreatedAccessUser, 'accessLinkUrl'>).accessLinkUrl;

const createAccessUser = async (
  projectId: number,
  newUser: NewAccessUser
): Promise<CreatedAccessUser> => {
  const res = await postJson(`${config.api.url}/projects/${projectId}/access-users`, newUser);

  if (res.status === 409) throw new DisplayNameTakenError(newUser.displayName);
  if (!res.ok) await parseErrorMessage(res, 'The user was not added. Try again.');

  return { ...newUser, accessLinkUrl: await readLinkIn(res) };
};

/** Null while the person is revoked, because they have no link then. */
const fetchAccessLink = async (projectId: number, userId: number): Promise<string | null> => {
  const res = await fetchOrNetworkError(`${accessUserUrl(projectId, userId)}/link`, {
    credentials: 'include',
  });

  if (res.status === 409) return null;
  if (!res.ok) await parseErrorMessage(res, 'The link did not load. Try again.');

  return readLinkIn(res);
};

const ACTION_PATHS: Record<AccessLinkAction, string> = {
  regenerate: 'link/regenerate',
  revoke: 'revoke',
  restore: 'restore',
};

const changeAccessLink = async (
  projectId: number,
  userId: number,
  action: AccessLinkAction
): Promise<string | null> => {
  const failure = 'The access was not changed. Try again.';
  const res = await postJson(`${accessUserUrl(projectId, userId)}/${ACTION_PATHS[action]}`, {});

  if (res.status === 409) throw new AccessChangedError(failure);
  if (!res.ok) await parseErrorMessage(res, failure);

  return action === 'revoke' ? null : readLinkIn(res);
};

const renameAccessUser = async (
  projectId: number,
  userId: number,
  displayName: string
): Promise<void> => {
  const failure = 'The name was not changed. Try again.';
  const res = await fetchOrNetworkError(accessUserUrl(projectId, userId), {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName }),
  });

  if (res.status === 409) {
    // Both refusals are a 409, and only the message tells them apart.
    const { message } = (await readErrorBody(res)) ?? {};
    throw message === 'Display name is already taken in this project'
      ? new DisplayNameTakenError(displayName)
      : new AccessChangedError(failure);
  }
  if (!res.ok) await parseErrorMessage(res, failure);
};

const accessLinkKey = (projectId: number, userId: number) => ['accessLink', projectId, userId];

/** Puts a link in the person's open window, or null once they are revoked. */
const showLink = (
  queryClient: QueryClient,
  projectId: number,
  userId: number,
  link: string | null
): void => {
  const queryKey = accessLinkKey(projectId, userId);
  // A read still on its way would bring back the link that this one replaces.
  void queryClient.cancelQueries({ queryKey });
  // Without an open window, React Query would hold the link in memory for 5 minutes.
  if (queryClient.getQueryState(queryKey)) queryClient.setQueryData(queryKey, link);
};

const showOnCard = (
  queryClient: QueryClient,
  projectId: number,
  userId: number,
  change: Partial<Pick<ProjectUser, 'displayName' | 'status'>>
): void => {
  queryClient.setQueryData<ProjectUser[]>(['projectUsers', projectId], team =>
    team
      ?.map(person => (person.userId === userId ? { ...person, ...change } : person))
      .sort(byDisplayName)
  );
};

/**
 * After a failure the API may still have done what was asked, or someone else may have acted
 * first. Only a new read of the link tells, so whoever reports the failure waits for it.
 */
const readLinkAgain = async (
  queryClient: QueryClient,
  projectId: number,
  userId: number
): Promise<void> => {
  const queryKey = accessLinkKey(projectId, userId);
  // While the first read is still on its way, React Query would take its answer for the new one.
  await queryClient.cancelQueries({ queryKey });
  await queryClient.invalidateQueries({ queryKey });
  const read = queryClient.getQueryState<string | null>(queryKey);
  if (read?.status === 'success') {
    const status = read.data === null ? 'inactive' : 'verified';
    showOnCard(queryClient, projectId, userId, { status });
  }
};

/** Adds a person without an email address to the project and returns their Access Link. */
export const useCreateAccessUser = (projectId: number) => {
  const queryClient = useQueryClient();

  return useMutation<CreatedAccessUser, Error, NewAccessUser>({
    mutationFn: newUser => createAccessUser(projectId, newUser),
    // Offline, React Query would hold the request until the connection came back and add the
    // person later, with no word to the user. Sent now, it fails at once with a NetworkError.
    networkMode: 'always',
    // The answer holds the link, so the cache drops it as soon as no screen uses it.
    gcTime: 0,
    // After a failure too: the API may have added the person before the connection dropped.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['projectUsers', projectId] });
    },
  });
};

/**
 * The person's current Access Link, or null while they are revoked. The API records each read as
 * one more time that someone saw the link, so it is read once, when the window opens, and
 * forgotten when it closes.
 */
export const useAccessLink = (projectId: number, person: ProjectUser) => {
  const queryClient = useQueryClient();
  const { userId } = person;
  const isRevoked = person.status === 'inactive';

  // The card can be the first to find out that someone else revoked them.
  useEffect(() => {
    if (isRevoked) showLink(queryClient, projectId, userId, null);
  }, [isRevoked, queryClient, projectId, userId]);

  return useQuery<string | null>({
    queryKey: accessLinkKey(projectId, userId),
    // Without React Query's abort signal: with it, StrictMode would read the link twice.
    queryFn: async () => {
      const link = await fetchAccessLink(projectId, userId);
      if (link === null) {
        void queryClient.invalidateQueries({ queryKey: ['projectUsers', projectId] });
      }
      return link;
    },
    initialData: isRevoked ? null : undefined,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    networkMode: 'always',
  });
};

/** Regenerates, revokes or restores someone's access, and returns their new link if they have one. */
export const useAccessLinkAction = (projectId: number, userId: number) => {
  const queryClient = useQueryClient();

  return useMutation<string | null, Error, AccessLinkAction>({
    mutationFn: action => changeAccessLink(projectId, userId, action),
    // As in useCreateAccessUser: it fails at once offline, and no cache holds the link.
    networkMode: 'always',
    gcTime: 0,
    onSuccess: link => {
      showLink(queryClient, projectId, userId, link);
      showOnCard(queryClient, projectId, userId, {
        status: link === null ? 'inactive' : 'verified',
      });
    },
    onError: () => readLinkAgain(queryClient, projectId, userId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['projectUsers', projectId] });
    },
  });
};

/** Changes the name of someone who signs in with an Access Link. */
export const useRenameAccessUser = (projectId: number, userId: number) => {
  const queryClient = useQueryClient();

  return useMutation<void, Error, string>({
    mutationFn: displayName => renameAccessUser(projectId, userId, displayName),
    networkMode: 'always',
    onSuccess: (_answer, displayName) =>
      showOnCard(queryClient, projectId, userId, { displayName }),
    onError: failure =>
      failure instanceof AccessChangedError
        ? readLinkAgain(queryClient, projectId, userId)
        : undefined,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['projectUsers', projectId] });
    },
  });
};
