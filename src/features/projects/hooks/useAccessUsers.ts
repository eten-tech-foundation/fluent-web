import { useMutation, useQueryClient } from '@tanstack/react-query';

import { parseErrorMessage, postJson } from '@/lib/api-utils';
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

/** Someone else with an Access Link in the project already has this name. */
export class DisplayNameTakenError extends Error {}

const createAccessUser = async (
  projectId: number,
  newUser: NewAccessUser
): Promise<CreatedAccessUser> => {
  const res = await postJson(`${config.api.url}/projects/${projectId}/access-users`, newUser);

  if (res.status === 409) throw new DisplayNameTakenError();
  if (!res.ok) await parseErrorMessage(res, 'The user was not added. Try again.');

  const { accessLinkUrl } = (await res.json()) as Pick<CreatedAccessUser, 'accessLinkUrl'>;
  return { ...newUser, accessLinkUrl };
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
