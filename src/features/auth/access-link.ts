import { z } from 'zod';

import { authClient } from '@/lib/auth-client';

export type AccessLinkOutcome =
  | { status: 'signed-in' }
  | { status: 'other-user'; currentName: string; linkName: string }
  | { status: 'invalid' }
  | { status: 'failed' };

const otherUserSchema = z.object({
  currentUser: z.object({ name: z.string() }),
  linkUser: z.object({ name: z.string() }),
});

/**
 * Signs in with the token of an Access Link. While someone else is signed in, the API signs
 * nobody in and answers with both names, unless `replaceSession` is set.
 */
export async function openAccessLink(
  token: string,
  replaceSession: boolean
): Promise<AccessLinkOutcome> {
  try {
    const { error } = await authClient.$fetch<unknown, { code?: string }>('/sign-in/access-link', {
      method: 'POST',
      body: replaceSession ? { token, replaceSession } : { token },
    });
    if (!error) return { status: 'signed-in' };

    if (error.code === 'INVALID_ACCESS_LINK') return { status: 'invalid' };
    if (error.code === 'OTHER_USER_SIGNED_IN') {
      const { currentUser, linkUser } = otherUserSchema.parse(error);
      return { status: 'other-user', currentName: currentUser.name, linkName: linkUser.name };
    }
  } catch {
    // No connection, or an answer the page cannot use.
  }
  return { status: 'failed' };
}
