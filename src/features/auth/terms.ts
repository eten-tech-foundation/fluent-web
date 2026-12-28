import { getUserDetails } from '@/hooks/useUsers';
import { postJson } from '@/lib/api-utils';
import { config } from '@/lib/config';
import { type User } from '@/lib/types';

/** The version of the terms this user still has to accept. Only Project-Level Users are asked. */
export function pendingTermsVersion(user: User): string | null {
  const { kind, termsVersion, currentTermsVersion } = user;
  if (kind !== 'project_level' || !currentTermsVersion) return null;
  return termsVersion === currentTermsVersion ? null : currentTermsVersion;
}

/**
 * Records that the signed-in user accepts this version. Resolves to the version they still have
 * to accept: null, or a newer one when the terms changed after they opened the page.
 */
export async function acceptTerms(email: string, version: string): Promise<string | null> {
  const response = await postJson(`${config.api.url}/users/me/terms-acceptance`, {
    termsVersion: version,
  });
  if (response.ok) return null;
  if (response.status === 409) return pendingTermsVersion(await getUserDetails(email));
  throw new Error(`Failed to accept the terms (HTTP ${response.status})`);
}
