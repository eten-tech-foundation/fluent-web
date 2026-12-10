import { useRef, useState, type PointerEvent } from 'react';

import { CircleSlash, Eraser, EyeOff } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

import { IgnoreEverywhereDialog } from './IgnoreEverywhereDialog';

export interface RepeatedWordMenuProps {
  /** Where the pointer was, in viewport pixels. It stays put while the menu animates closed. */
  at: { x: number; y: number };
  open: boolean;
  /** False when the flagged words can't be removed safely; the item is then disabled. */
  canRemove: boolean;
  /** Offer "Ignore Everywhere" only when the Checks panel does (W8). */
  canIgnoreEverywhere: boolean;
  onRemove: () => void;
  onIgnoreHere: () => void;
  /** Called only after the translator confirms the dialog. */
  onIgnoreEverywhere: () => void;
  /** The menu closed: a choice, Escape, a click outside it, or its owner closing it. */
  onClose: () => void;
  /** The menu and its dialog are both closed, and focus has gone back where it goes. */
  onSettled: () => void;
  /** Puts focus back in the text being edited. */
  returnFocus: () => void;
}

/**
 * Only the primary button chooses an item. Where the browser opens the context menu as the right
 * button goes down (macOS, Linux), letting it go over an item would otherwise choose that item.
 */
const primaryButtonOnly = (event: PointerEvent) => {
  if (event.button !== 0) event.preventDefault();
};

/**
 * The right-click menu on a flagged repeated word (#652): the app's own dropdown menu, opened at
 * the pointer, with the fixes the Checks panel offers for that occurrence. "Ignore Everywhere"
 * asks first with the same dialog as the panel. Its owner mounts a new one for every opening, so
 * each shows at its own pointer.
 */
export const RepeatedWordMenu: React.FC<RepeatedWordMenuProps> = ({
  at,
  open,
  canRemove,
  canIgnoreEverywhere,
  onRemove,
  onIgnoreHere,
  onIgnoreEverywhere,
  onClose,
  onSettled,
  returnFocus,
}) => {
  const [confirming, setConfirming] = useState(false);
  /** Whether closing puts focus back in the text, as Escape does with a native menu. */
  const refocusRef = useRef(true);
  const confirmingRef = useRef(false);

  return (
    <>
      <DropdownMenu
        modal={false}
        open={open}
        onOpenChange={isOpen => {
          if (!isOpen) onClose();
        }}
      >
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden='true'
            className='pointer-events-none fixed size-0'
            data-testid='repeated-word-menu-anchor'
            style={{ left: at.x, top: at.y }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align='start'
          aria-label='Repeated word'
          // Named here rather than by the invisible anchor it would otherwise borrow a name from.
          aria-labelledby={undefined}
          sideOffset={2}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (refocusRef.current) returnFocus();
            if (!confirmingRef.current) onSettled();
          }}
          onPointerDownOutside={() => {
            refocusRef.current = false;
          }}
        >
          <DropdownMenuItem
            disabled={!canRemove}
            onPointerUp={primaryButtonOnly}
            onSelect={onRemove}
          >
            <Eraser />
            Remove repeated word
          </DropdownMenuItem>
          <DropdownMenuItem onPointerUp={primaryButtonOnly} onSelect={onIgnoreHere}>
            <EyeOff />
            Ignore Here
          </DropdownMenuItem>
          {canIgnoreEverywhere && (
            <DropdownMenuItem
              onPointerUp={primaryButtonOnly}
              onSelect={() => {
                refocusRef.current = false;
                confirmingRef.current = true;
                setConfirming(true);
              }}
            >
              <CircleSlash />
              Ignore Everywhere
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <IgnoreEverywhereDialog
        open={confirming}
        onCloseAutoFocus={event => {
          event.preventDefault();
          confirmingRef.current = false;
          returnFocus();
          onSettled();
        }}
        onConfirm={onIgnoreEverywhere}
        onOpenChange={setConfirming}
      />
    </>
  );
};

export default RepeatedWordMenu;
