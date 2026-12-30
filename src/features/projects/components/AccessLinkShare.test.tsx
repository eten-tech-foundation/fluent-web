import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { act, renderWithProviders, screen } from '@/test/render';
import { initShippedI18n } from '@/test/shipped-i18n';

import { AccessLinkShare } from './AccessLinkShare';

const LINK = 'https://fluent.example/a/link-of-team-2';
const COPY_FAILED =
  "Your browser didn't allow the copy. The link is selected, so you can copy it yourself.";

const linkField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Access link' });
const qrDrawing = () => screen.getByRole('img', { name: 'QR code for the access link' }).innerHTML;
const selection = (field: HTMLInputElement) =>
  field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);

const renderShare = (displayName = 'Team 2') =>
  renderWithProviders(<AccessLinkShare accessLinkUrl={LINK} displayName={displayName} />);

beforeEach(async () => {
  await initShippedI18n();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AccessLinkShare (#663)', () => {
  it('shows the link and a QR code of it', () => {
    const { rerender } = renderShare();

    expect(linkField()).toHaveValue(LINK);
    expect(linkField()).toHaveAttribute('readonly');
    const drawing = qrDrawing();

    rerender(<AccessLinkShare accessLinkUrl={LINK} displayName='Tablet 3' />);
    expect(qrDrawing()).toBe(drawing);
    rerender(<AccessLinkShare accessLinkUrl={`${LINK}-new`} displayName='Tablet 3' />);
    expect(qrDrawing()).not.toBe(drawing);
  });

  it('copies the link and says so for two seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user } = renderShare();

    await user.click(screen.getByRole('button', { name: 'Copy' }));

    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    await expect(navigator.clipboard.readText()).resolves.toBe(LINK);
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it.each([
    [
      'refuses the copy',
      () =>
        vi
          .spyOn(navigator.clipboard, 'writeText')
          .mockRejectedValue(new DOMException('Write permission denied.', 'NotAllowedError')),
    ],
    // As on a page that is not served over HTTPS.
    [
      'has no clipboard',
      () => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }),
    ],
  ])('selects the link and says so when the browser %s', async (_case, breakClipboard) => {
    const { user } = renderShare();
    breakClipboard();

    await user.click(screen.getByRole('button', { name: 'Copy' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(COPY_FAILED);
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(linkField()).toHaveFocus();
    expect(selection(linkField())).toBe(LINK);
  });

  it('takes the warning back when a later copy works', async () => {
    const { user } = renderShare();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    await screen.findByRole('alert');

    await user.click(screen.getByRole('button', { name: 'Copy' }));

    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('selects the whole link on a click', async () => {
    const { user } = renderShare();

    await user.click(linkField());

    expect(selection(linkField())).toBe(LINK);
  });

  it('names the person as the manager typed', () => {
    renderShare('Ana <3');

    expect(screen.getByText(/can sign in as/)).toHaveTextContent(
      'Anyone with this link can sign in as Ana <3. Click their "Access link" badge on the Project Team card to see it again.'
    );
    // Keeps the full stop in place after a name that reads from right to left.
    expect(screen.getByText('Ana <3').tagName).toBe('BDI');
  });
});
