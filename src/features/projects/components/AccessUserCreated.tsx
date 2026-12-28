import { CircleCheckBig } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { type CreatedAccessUser } from '@/features/projects/hooks/useAccessUsers';
import { ROLES } from '@/lib/types';

import { AccessLinkShare } from './AccessLinkShare';

interface AccessUserCreatedProps {
  user: CreatedAccessUser;
  onDone: () => void;
}

// The focus goes to the sentence rather than to Done: on Done, pressing Enter once too often would
// close the dialog before anyone copied the link.
const takeFocus = (sentence: HTMLParagraphElement | null) => sentence?.focus();

/** Says that the person joined the project and shows the link to give them. */
export function AccessUserCreated({ user, onDone }: AccessUserCreatedProps): React.JSX.Element {
  const { t } = useTranslation();
  // A component because Trans shows a "<" in a plain value as "&lt;".
  const components = { name: <bdi className='font-semibold'>{user.displayName}</bdi> };

  return (
    <div className='px-5 pt-5 pb-5'>
      <p
        ref={takeFocus}
        className='mb-1.5 flex items-start gap-2 text-sm leading-normal outline-none'
        tabIndex={-1}
      >
        <CircleCheckBig className='text-success mt-0.5 h-4 w-4 shrink-0' strokeWidth={2.5} />
        <span className='wrap-anywhere'>
          {user.role === ROLES.PROJECT_OBSERVER ? (
            <Trans
              components={components}
              defaults='<name/> was added to the project as an Observer.'
              i18nKey='inviteByLink.addedObserver'
            />
          ) : (
            <Trans
              components={components}
              defaults='<name/> was added to the project as a Translator.'
              i18nKey='inviteByLink.addedTranslator'
            />
          )}
        </span>
      </p>
      <AccessLinkShare accessLinkUrl={user.accessLinkUrl} displayName={user.displayName} />
      <div className='mt-6 flex justify-end'>
        <Button className='bg-primary text-white' type='button' onClick={onDone}>
          {t('done', 'Done')}
        </Button>
      </div>
    </div>
  );
}
