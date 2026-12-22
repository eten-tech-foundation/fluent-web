import React from 'react';

import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface DeleteCommentDialogProps {
  open: boolean;
  mode: 'comment' | 'thread';
  isPending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const DeleteCommentDialog: React.FC<DeleteCommentDialogProps> = ({
  open,
  mode,
  isPending = false,
  onConfirm,
  onCancel,
}) => {
  const { t } = useTranslation();
  const isThread = mode === 'thread';

  return (
    <Dialog open={open} onOpenChange={nextOpen => !nextOpen && onCancel()}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>
            {isThread
              ? t('comments.deleteThread', 'Delete thread')
              : t('comments.deleteComment', 'Delete comment')}
          </DialogTitle>
          <DialogDescription>
            {isThread
              ? t(
                  'comments.confirmThread',
                  "Delete this thread and all its replies? This can't be undone."
                )
              : t('comments.confirmDelete', "Delete this comment? This can't be undone.")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button disabled={isPending} type='button' variant='outline' onClick={onCancel}>
            {t('cancel', 'Cancel')}
          </Button>
          <Button disabled={isPending} type='button' variant='destructive' onClick={onConfirm}>
            {isThread
              ? t('comments.deleteThread', 'Delete thread')
              : t('comments.delete', 'Delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
