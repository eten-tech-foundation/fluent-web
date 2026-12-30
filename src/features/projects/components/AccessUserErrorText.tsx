import { Trans, useTranslation } from 'react-i18next';

import { DisplayNameTakenError } from '@/features/projects/hooks/useAccessUsers';
import { NetworkError, networkErrorKey } from '@/lib/api-utils';

/** Why a request about someone with an Access Link failed, for the manager to read. */
export function AccessUserErrorText({ error }: { error: Error }): React.JSX.Element {
  const { t } = useTranslation();

  if (error instanceof DisplayNameTakenError) {
    return (
      // The name is a component because Trans shows a "<" in a plain value as "&lt;".
      <Trans
        components={{ name: <bdi>{error.displayName}</bdi> }}
        defaults='"<name/>" is already used by someone with an access link in this project. Choose a different name.'
        i18nKey='inviteByLink.nameTaken'
      />
    );
  }
  return <>{error instanceof NetworkError ? t(networkErrorKey()) : error.message}</>;
}
