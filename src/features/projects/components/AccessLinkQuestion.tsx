import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/ui/utils';

import { SendButton } from './SendButton';

interface AccessLinkQuestionProps {
  action: 'regenerate' | 'revoke';
  displayName: string;
  isSending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const BUTTON = 'h-7 rounded-sm px-3 text-[13px] font-semibold';

/** Asks before the two actions that sign devices out. The focus starts on Cancel. */
export function AccessLinkQuestion({
  action,
  displayName,
  isSending,
  onConfirm,
  onCancel,
}: AccessLinkQuestionProps): React.JSX.Element {
  const { t } = useTranslation();
  // A component because Trans shows a "<" in a plain value as "&lt;".
  const components = { name: <bdi>{displayName}</bdi> };

  return (
    <div
      aria-labelledby='access-link-question'
      className='border-warning-border bg-warning-surface text-warning-surface-foreground mt-6 flex items-center justify-between gap-3 rounded-sm border px-3.5 py-2.5'
      role='group'
    >
      <p className='min-w-0 text-[13px] leading-normal wrap-anywhere' id='access-link-question'>
        {action === 'regenerate' ? (
          <Trans
            components={components}
            defaults='Create a new link for <name/>? The current link will stop working, and any device using it will be signed out.'
            i18nKey='accessLink.regenerateQuestion'
          />
        ) : (
          <Trans
            components={components}
            defaults="Revoke <name/>'s access? Their link will stop working, and any device using it will be signed out. You can restore access later with a new link."
            i18nKey='accessLink.revokeQuestion'
          />
        )}
      </p>
      <div className='flex shrink-0 flex-col gap-1.5'>
        <SendButton
          className={BUTTON}
          isSending={isSending}
          variant='destructive'
          onClick={onConfirm}
        >
          {action === 'regenerate'
            ? t('accessLink.regenerateConfirm', 'Regenerate')
            : t('accessLink.revokeConfirm', 'Revoke')}
        </SendButton>
        <Button
          autoFocus
          className={cn('border-border text-foreground hover:bg-muted', BUTTON)}
          disabled={isSending}
          type='button'
          variant='outline'
          onClick={onCancel}
        >
          {t('cancel', 'Cancel')}
        </Button>
      </div>
    </div>
  );
}
