import { LinkIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/ui/utils';

interface AccessLinkBadgeProps {
  isRevoked: boolean;
  onClick: (badge: HTMLButtonElement) => void;
}

/** Marks someone who signs in with an Access Link, and opens the window that manages it. */
export function AccessLinkBadge({ isRevoked, onClick }: AccessLinkBadgeProps): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <button
      aria-haspopup='dialog'
      className={cn(
        // The ::after gives it more room to be hit without making the row taller.
        "focus-visible:ring-ring relative inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border px-[7px] py-px text-[11px] font-semibold transition-colors after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] focus-visible:ring-2 focus-visible:outline-none",
        isRevoked
          ? 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
          : 'bg-accent text-accent-foreground hover:border-border hover:bg-popover-hover border-transparent'
      )}
      // The browser's own tooltip. The app's opens on focus too, so it would show up each time the
      // window closes and the focus comes back here.
      title={
        isRevoked
          ? t('accessLink.restore', 'Restore access')
          : t('accessLink.show', 'Show access link')
      }
      type='button'
      onClick={e => onClick(e.currentTarget)}
    >
      {isRevoked ? (
        t('accessLink.revokedBadge', 'Revoked')
      ) : (
        <>
          <LinkIcon className='size-[11px]' strokeWidth={2.5} />
          {t('accessLink.label', 'Access link')}
        </>
      )}
    </button>
  );
}
