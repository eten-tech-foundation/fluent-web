import React from 'react';

import { TriangleAlert } from 'lucide-react';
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

interface StageAdvanceWarningDialogProps {
  open: boolean;
  openCount: number;
  stageName: string;
  isSubmitting?: boolean;
  onReviewComments: () => void;
  onAdvanceAnyway: () => void;
  onClose: () => void;
}

export const StageAdvanceWarningDialog: React.FC<StageAdvanceWarningDialogProps> = ({
  open,
  openCount,
  stageName,
  isSubmitting = false,
  onReviewComments,
  onAdvanceAnyway,
  onClose,
}) => {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={nextOpen => !nextOpen && onClose()}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <TriangleAlert aria-hidden='true' className='text-warning h-5 w-5' />
            <span>{t('comments.openTitle', 'Open comments')}</span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'comments.warning',
              openCount === 1
                ? `This chapter has 1 open comment. It will stay with ${stageName}, won't carry into the next stage, and can't be resolved after advancing.`
                : `This chapter has ${openCount} open comments. They will stay with ${stageName}, won't carry into the next stage, and can't be resolved after advancing.`,
              { count: openCount, stage: stageName }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className='gap-2 sm:gap-2'>
          <Button
            disabled={isSubmitting}
            type='button'
            variant='outline'
            onClick={onReviewComments}
          >
            {t('comments.review', 'Review comments')}
          </Button>
          <Button disabled={isSubmitting} type='button' onClick={onAdvanceAnyway}>
            {t('comments.advance', 'Advance anyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
