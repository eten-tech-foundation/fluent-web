import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';

import { Ban, LinkIcon, Loader2, Pencil, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
  AccessChangedError,
  type AccessLinkAction,
  useAccessLink,
  useAccessLinkAction,
  useRenameAccessUser,
} from '@/features/projects/hooks/useAccessUsers';
import { type ProjectUser } from '@/features/projects/hooks/useProjectUsers';
import { getDisplayRole } from '@/lib/types';
import { cn } from '@/lib/ui/utils';

import { AccessLinkQuestion } from './AccessLinkQuestion';
import { AccessLinkShare } from './AccessLinkShare';
import { AccessUserErrorText } from './AccessUserErrorText';
import { ErrorNotice } from './ErrorNotice';
import { RenameAccessUserForm } from './RenameAccessUserForm';
import { SendButton } from './SendButton';

interface AccessLinkDialogProps {
  projectId: number;
  person: ProjectUser;
  /** Runs once the window is off the screen, so the card can remove it and take the focus back. */
  onClosed: () => void;
}

/** What is open inside the window: the field with the name, or one of the questions. */
type Mode = 'view' | 'rename' | 'regenerate' | 'revoke';

interface Attempt {
  action: AccessLinkAction | 'rename';
  error: Error | null;
  /** The link on the screen when the action started. */
  linkBefore: string | null | undefined;
}

const QUIET_BUTTON =
  'text-muted-foreground hover:bg-muted hover:text-foreground h-auto rounded-sm px-2 py-1.5 text-[13px] font-semibold';

/** What just happened. */
function Notice({
  takesFocus,
  children,
}: {
  takesFocus: boolean;
  children: ReactNode;
}): React.JSX.Element {
  const ref = useRef<HTMLParagraphElement>(null);

  // The focus comes here rather than to Done: on Done, pressing Enter once too often would close
  // the window before anyone copied the new link. An effect runs after the autoFocus of a button.
  useEffect(() => {
    if (takesFocus) ref.current?.focus();
  }, [takesFocus]);

  return (
    <p
      ref={ref}
      className='bg-primary/10 dark:bg-primary/15 rounded-sm px-3 py-2 text-[13px] leading-normal outline-none'
      id='access-link-notice'
      tabIndex={-1}
    >
      {children}
    </p>
  );
}

/**
 * The window behind the badge of someone who signs in with an Access Link. It shows their link,
 * or only how to give the access back while they are revoked. It opens as soon as it is rendered.
 */
export function AccessLinkDialog({
  projectId,
  person,
  onClosed,
}: AccessLinkDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(true);
  const isOpenRef = useRef(true);
  const [mode, setMode] = useState<Mode>('view');
  // Whose button gets the focus when the window goes back to 'view'.
  const [returnTo, setReturnTo] = useState<Mode>('view');
  const [running, setRunning] = useState<Attempt['action'] | null>(null);
  const [last, setLast] = useState<Attempt | null>(null);

  const { data: link, error, isFetching, refetch } = useAccessLink(projectId, person);
  const { mutateAsync: changeAccess } = useAccessLinkAction(projectId, person.userId);
  const { mutateAsync: saveName } = useRenameAccessUser(projectId, person.userId);

  useEffect(() => {
    isOpenRef.current = isOpen;
    return () => {
      isOpenRef.current = false;
    };
  }, [isOpen]);

  // While an action runs, the window stays on the same screen, even if the access has already
  // changed. The new screen comes together with what to say about it.
  const isRevoked = running ? running === 'restore' : link === null;
  // Only the link goes away at once: it may be dead already, and Copy would hand it over.
  const isLinkInDoubt = running === 'regenerate' || running === 'revoke';
  const openMode = isRevoked ? 'view' : mode;
  const question = openMode === 'regenerate' || openMode === 'revoke' ? openMode : null;
  const nameError = openMode === 'rename' && last?.action === 'rename' ? last.error : null;

  const labels: Record<Attempt['action'], string> = {
    rename: t('accessLink.rename', 'Rename'),
    regenerate: t('accessLink.regenerate', 'Regenerate link'),
    revoke: t('accessLink.revoke', 'Revoke access'),
    restore: t('accessLink.restore', 'Restore access'),
  };

  const close = () => setIsOpen(false);

  const show = (next: Mode) => {
    setMode(next);
    if (next !== 'view') setReturnTo(next);
    // What went wrong with a name goes away with its field.
    if (last?.action === 'rename') setLast(null);
  };

  const run = async (action: Attempt['action'], request: () => Promise<unknown>) => {
    if (running) return;
    setRunning(action);
    setLast(null);

    let failure: Error | null = null;
    try {
      await request();
    } catch (err) {
      failure = err as Error;
      // Once the window is gone, only a toast can say that the action failed, and it has to say
      // which one and for whom. When someone else acted first, the card already shows what they did.
      if (!isOpenRef.current && !(failure instanceof AccessChangedError)) {
        toast.error(
          <>
            {labels[action]}: <bdi>{person.displayName}</bdi>
          </>,
          { className: 'wrap-anywhere', description: <AccessUserErrorText error={failure} /> }
        );
      }
    }

    setRunning(null);
    setLast({ action, error: failure, linkBefore: link });
    // A name that was not saved stays in its field, to be corrected or sent again.
    const canRetryName = action === 'rename' && failure && !(failure instanceof AccessChangedError);
    if (!canRetryName) setMode('view');
  };
  const change = (action: AccessLinkAction) => run(action, () => changeAccess(action));

  /**
   * What happened, told from the link there is now: when an answer got lost, the API may have done
   * what was asked. Null when there is nothing to tell, or only the error.
   */
  const describeOutcome = (): string | null => {
    if (!last || link === undefined) return null;
    const { action, error: failure, linkBefore } = last;
    const someoneElseFirst = failure instanceof AccessChangedError;

    if (action === 'restore') {
      if (link === null) return null;
      return someoneElseFirst
        ? t('accessLink.alreadyRestored', "This person's access was already restored.")
        : t(
            'accessLink.restored',
            "Access restored with a new link. The old link still doesn't work."
          );
    }
    if (link === null) {
      return action === 'revoke' && !someoneElseFirst
        ? t('accessLink.revoked', 'Access revoked. Devices that used the link were signed out.')
        : t('accessLink.alreadyRevoked', "This person's access was already revoked.");
    }
    // Without the old link to compare, nobody knows if this one is new.
    const isNewLink = !failure || (linkBefore !== undefined && linkBefore !== link);
    return action === 'regenerate' && isNewLink
      ? t(
          'accessLink.regenerated',
          'New link created. The old link no longer works, and devices that used it were signed out.'
        )
      : null;
  };

  /**
   * The second press of a double click. The screen can change between the two, and this one then
   * falls on the button that took the place of the first: Restore access after Revoke.
   */
  const ignoreSecondPress = (e: MouseEvent) => {
    if (e.detail > 1 && (e.target as Element).closest('button')) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const outcome = describeOutcome();
  const notice = outcome ? (
    <Notice takesFocus={!isRevoked}>{outcome}</Notice>
  ) : last?.error && !nameError ? (
    <ErrorNotice>
      <AccessUserErrorText error={last.error} />
    </ErrorNotice>
  ) : null;

  const nameAndRole = (
    <>
      <bdi className='font-semibold'>{person.displayName}</bdi> ({getDisplayRole(person.roleName)})
    </>
  );

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent
        aria-describedby={undefined}
        className='max-h-[90vh] w-[420px] max-w-[90vw] gap-0 overflow-y-auto p-0'
        showCloseButton={false}
        onClickCapture={ignoreSecondPress}
        onCloseAutoFocus={onClosed}
        onEscapeKeyDown={e => {
          if (!running && openMode === 'view') return;
          e.preventDefault();
          if (!running) show('view');
        }}
        onInteractOutside={e => e.preventDefault()}
        // Without this, the press would still give that button the focus, ready for an Enter.
        onMouseDownCapture={ignoreSecondPress}
      >
        <div className='flex items-center justify-between px-5 pt-5 pb-3'>
          <DialogTitle className='text-lg font-bold'>
            {t('accessLink.title', 'Access Link')}
          </DialogTitle>
          <DialogClose
            aria-label={t('close', 'Close')}
            className='text-muted-foreground hover:text-foreground'
          >
            <X className='h-4 w-4' />
          </DialogClose>
        </div>

        {isRevoked ? (
          <div className='px-5 pt-5 pb-5'>
            <div className='mb-1.5 flex items-start gap-2 text-sm leading-normal'>
              <Ban className='text-muted-foreground mt-0.5 h-4 w-4 shrink-0' strokeWidth={2.5} />
              <span className='wrap-anywhere'>
                {nameAndRole} · {t('accessLink.revokedStatus', 'Access revoked')}
              </span>
            </div>
            <p className='text-muted-foreground mb-1 text-[13px] leading-normal'>
              {t(
                'accessLink.revokedHelp',
                "This person can't sign in. Their old link no longer works. Restoring access creates a new link."
              )}
            </p>
            {notice}
            <div className='mt-6 flex justify-end gap-2'>
              {/* After a Revoke the focus comes here. On Restore access, pressing Enter once too
                  often would undo it. */}
              <Button
                aria-describedby={outcome ? 'access-link-notice' : undefined}
                autoFocus={!!outcome}
                type='button'
                variant='outline'
                onClick={close}
              >
                {t('close', 'Close')}
              </Button>
              <SendButton
                className='bg-primary text-white'
                isSending={!!running}
                onClick={() => change('restore')}
              >
                {labels.restore}
              </SendButton>
            </div>
          </div>
        ) : (
          <div className='px-5 pt-5 pb-5'>
            {openMode === 'rename' ? (
              <RenameAccessUserForm
                currentName={person.displayName}
                error={nameError}
                isSaving={!!running}
                onCancel={() => show('view')}
                onSave={displayName => run('rename', () => saveName(displayName))}
              />
            ) : (
              <div className='mb-1.5 flex items-start gap-2 text-sm leading-normal'>
                <LinkIcon className='text-primary mt-0.5 h-4 w-4 shrink-0' strokeWidth={2.5} />
                <span className='wrap-anywhere'>
                  {nameAndRole}
                  <button
                    aria-label={labels.rename}
                    autoFocus={returnTo === 'rename'}
                    className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring relative ml-0.5 inline-flex cursor-pointer rounded-sm p-[3px] align-middle transition-colors after:absolute after:-inset-0.5 after:content-[''] focus-visible:ring-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
                    disabled={!!running}
                    title={labels.rename}
                    type='button'
                    onClick={() => show('rename')}
                  >
                    <Pencil size={14} />
                  </button>
                </span>
              </div>
            )}
            {link && !isFetching && !error && !isLinkInDoubt ? (
              <AccessLinkShare
                accessLinkUrl={link}
                displayName={person.displayName}
                notice={notice && <div className='mb-3.5'>{notice}</div>}
              />
            ) : (
              // About as tall as the link, so the window keeps its size while the link loads.
              <div className='flex min-h-80 flex-col items-center justify-center gap-3'>
                {isFetching || !error ? (
                  <Loader2 className='text-muted-foreground h-5 w-5 animate-spin' />
                ) : (
                  <>
                    <ErrorNotice>
                      <AccessUserErrorText error={error} />
                    </ErrorNotice>
                    <Button
                      disabled={!!running}
                      size='sm'
                      type='button'
                      variant='outline'
                      onClick={() => refetch()}
                    >
                      {t('accessLink.tryAgain', 'Try again')}
                    </Button>
                  </>
                )}
              </div>
            )}
            {question ? (
              <AccessLinkQuestion
                action={question}
                displayName={person.displayName}
                isSending={!!running}
                onCancel={() => show('view')}
                onConfirm={() => change(question)}
              />
            ) : (
              <div className='mt-6 flex flex-wrap items-center gap-2'>
                <div className='flex flex-wrap items-center gap-0.5'>
                  <Button
                    autoFocus={returnTo === 'regenerate'}
                    className={QUIET_BUTTON}
                    disabled={!!running}
                    type='button'
                    variant='ghost'
                    onClick={() => show('regenerate')}
                  >
                    {labels.regenerate}
                  </Button>
                  <Button
                    autoFocus={returnTo === 'revoke'}
                    className={cn(
                      QUIET_BUTTON,
                      'text-destructive hover:bg-destructive/10 hover:text-destructive'
                    )}
                    disabled={!!running}
                    type='button'
                    variant='ghost'
                    onClick={() => show('revoke')}
                  >
                    {labels.revoke}
                  </Button>
                </div>
                <Button className='bg-primary ml-auto text-white' type='button' onClick={close}>
                  {t('done', 'Done')}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
