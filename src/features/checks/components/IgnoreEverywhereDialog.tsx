import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface IgnoreEverywhereDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called only when the translator confirms; Cancel just closes the dialog. */
  onConfirm: () => void;
  /**
   * Where focus goes when the dialog closes. Nothing opens it through a `DialogTrigger`, so unless
   * this puts focus somewhere, it falls to the page.
   */
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * The "Ignore Everywhere" confirmation (S7), shared by the Checks panel and the editor's
 * right-click menu (#652) so both ask the same question before ignoring a word pair everywhere.
 */
export const IgnoreEverywhereDialog: React.FC<IgnoreEverywhereDialogProps> = ({
  open,
  onOpenChange,
  onConfirm,
  onCloseAutoFocus,
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
      <DialogHeader>
        <DialogTitle>Ignore everywhere?</DialogTitle>
        <DialogDescription>
          Fluent will not flag this word pair again across all your projects. Are you sure?
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button type='button' variant='outline' onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button
          type='button'
          onClick={() => {
            onOpenChange(false);
            onConfirm();
          }}
        >
          Ignore Everywhere
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

export default IgnoreEverywhereDialog;
