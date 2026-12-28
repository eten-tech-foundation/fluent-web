import { type FormEvent, useRef, useState } from 'react';

import { Loader2 } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ACCESS_USER_ROLES,
  type AccessUserRole,
  type CreatedAccessUser,
  DisplayNameTakenError,
  useCreateAccessUser,
} from '@/features/projects/hooks/useAccessUsers';
import { NetworkError, networkErrorKey } from '@/lib/api-utils';
import { getDisplayRole, ROLES } from '@/lib/types';

import { ErrorNotice } from './ErrorNotice';

interface InviteByLinkFormProps {
  projectId: number;
  onCreated: (user: CreatedAccessUser) => void;
}

/** Adds someone without an email address to the project: a name, a role, and they get a link. */
export function InviteByLinkForm({
  projectId,
  onCreated,
}: InviteByLinkFormProps): React.JSX.Element {
  const { t } = useTranslation();
  const nameRef = useRef<HTMLInputElement>(null);
  const isSending = useRef(false);
  const [typedName, setTypedName] = useState('');
  const [role, setRole] = useState<AccessUserRole>(ROLES.PROJECT_TRANSLATOR);
  const { mutate, error, isPending, variables } = useCreateAccessUser(projectId);

  const displayName = typedName.trim();
  // About the name that was sent, so it goes away as soon as they change it.
  const isNameTaken =
    error instanceof DisplayNameTakenError && variables?.displayName === displayName;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    // The second click of a double click can come before the button turns off. Its request would
    // fail as a repeated name, and that answer would take the place of the link.
    if (isSending.current) return;
    isSending.current = true;
    mutate(
      { displayName, role },
      {
        onSuccess: user => onCreated(user),
        onError: failure => {
          if (failure instanceof DisplayNameTakenError) nameRef.current?.focus();
        },
        onSettled: () => {
          isSending.current = false;
        },
      }
    );
  };

  return (
    <form className='flex flex-col gap-6 px-5 pt-5 pb-5' onSubmit={handleSubmit}>
      <p className='text-muted-foreground text-[13px] leading-normal'>
        {t(
          'inviteByLink.help',
          'For someone without an email address. They sign in with a link or QR code you share, with no email or password.'
        )}
      </p>

      <div className='flex flex-col gap-2'>
        <Label className='gap-1' htmlFor='invite-link-name'>
          <span style={{ color: 'red' }}>*</span> {t('username', 'Display Name')}
        </Label>
        <Input
          ref={nameRef}
          aria-describedby={isNameTaken ? 'invite-link-name-taken' : undefined}
          aria-invalid={isNameTaken}
          id='invite-link-name'
          maxLength={100}
          placeholder={t('inviteByLink.namePlaceholder', 'e.g. Yohana M, Team 2, Tablet 3')}
          value={typedName}
          onChange={e => setTypedName(e.target.value)}
        />
        {isNameTaken && (
          <ErrorNotice id='invite-link-name-taken'>
            {/* The name is a component because Trans shows a "<" in a plain value as "&lt;". */}
            <Trans
              components={{ name: <bdi>{displayName}</bdi> }}
              defaults='"<name/>" is already used by someone with an access link in this project. Choose a different name.'
              i18nKey='inviteByLink.nameTaken'
            />
          </ErrorNotice>
        )}
      </div>

      <div className='flex flex-col gap-2'>
        <Label className='gap-1' htmlFor='invite-link-role'>
          <span style={{ color: 'red' }}>*</span> {t('role', 'Role')}
        </Label>
        <Select value={role} onValueChange={value => setRole(value as AccessUserRole)}>
          <SelectTrigger className='w-full' id='invite-link-role'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ACCESS_USER_ROLES.map(option => (
              <SelectItem key={option} value={option}>
                {getDisplayRole(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {error && !(error instanceof DisplayNameTakenError) && (
        <ErrorNotice>
          {error instanceof NetworkError ? t(networkErrorKey()) : error.message}
        </ErrorNotice>
      )}

      <div className='flex justify-end'>
        <Button
          className='bg-primary text-white'
          disabled={!displayName || isPending || isNameTaken}
          type='submit'
        >
          {isPending && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
          {t('inviteByLink.create', 'Create')}
        </Button>
      </div>
    </form>
  );
}
