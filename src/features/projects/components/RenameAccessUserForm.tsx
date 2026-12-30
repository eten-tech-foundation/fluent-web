import { type FormEvent, useEffect, useRef, useState } from 'react';

import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DisplayNameTakenError } from '@/features/projects/hooks/useAccessUsers';

import { AccessUserErrorText } from './AccessUserErrorText';
import { ErrorNotice } from './ErrorNotice';
import { SendButton } from './SendButton';

interface RenameAccessUserFormProps {
  currentName: string;
  isSaving: boolean;
  /** Why the last name was not saved. */
  error: Error | null;
  onSave: (displayName: string) => void;
  onCancel: () => void;
}

/** Changes the name of someone with an Access Link, in the place where the window shows it. */
export function RenameAccessUserForm({
  currentName,
  isSaving,
  error,
  onSave,
  onCancel,
}: RenameAccessUserFormProps): React.JSX.Element {
  const { t } = useTranslation();
  const nameRef = useRef<HTMLInputElement>(null);
  const [typedName, setTypedName] = useState(currentName);

  const displayName = typedName.trim();
  // About the name that was sent, so it goes away as soon as they change it.
  const isNameTaken = error instanceof DisplayNameTakenError && error.displayName === displayName;
  const problem = error instanceof DisplayNameTakenError && !isNameTaken ? null : error;

  useEffect(() => {
    nameRef.current?.select();
  }, []);

  useEffect(() => {
    if (error instanceof DisplayNameTakenError) nameRef.current?.focus();
  }, [error]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (displayName === currentName) onCancel();
    else onSave(displayName);
  };

  return (
    <form className='mb-1.5 flex flex-col gap-2' onSubmit={handleSubmit}>
      <Label className='gap-1' htmlFor='access-link-name'>
        <span style={{ color: 'red' }}>*</span> {t('username', 'Display Name')}
      </Label>
      <div className='flex gap-2'>
        <Input
          ref={nameRef}
          autoFocus
          aria-describedby={problem ? 'access-link-name-problem' : undefined}
          aria-invalid={isNameTaken}
          className='flex-1'
          id='access-link-name'
          maxLength={100}
          readOnly={isSaving}
          value={typedName}
          onChange={e => setTypedName(e.target.value)}
        />
        <Button
          className='h-9 px-3'
          disabled={isSaving}
          type='button'
          variant='outline'
          onClick={onCancel}
        >
          {t('cancel', 'Cancel')}
        </Button>
        <SendButton
          className='bg-primary h-9 px-3 text-white'
          disabled={!displayName || isNameTaken}
          isSending={isSaving}
          type='submit'
        >
          {t('save', 'Save')}
        </SendButton>
      </div>
      {problem && (
        <ErrorNotice id='access-link-name-problem'>
          <AccessUserErrorText error={problem} />
        </ErrorNotice>
      )}
    </form>
  );
}
