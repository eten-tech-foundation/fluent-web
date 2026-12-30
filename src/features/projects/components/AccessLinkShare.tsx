import { type ReactNode, useEffect, useRef, useState } from 'react';

import { Check, Copy } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { ErrorNotice } from './ErrorNotice';

interface AccessLinkShareProps {
  displayName: string;
  accessLinkUrl: string;
  /** What just happened to the link, right above it. */
  notice?: ReactNode;
}

/** An Access Link to hand over: a QR code to scan, the link to copy, and whose account it opens. */
export function AccessLinkShare({
  displayName,
  accessLinkUrl,
  notice,
}: AccessLinkShareProps): React.JSX.Element {
  const { t } = useTranslation();
  const linkRef = useRef<HTMLInputElement>(null);
  const [copyResult, setCopyResult] = useState<'copied' | 'failed' | null>(null);
  const copied = copyResult === 'copied';

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopyResult(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(accessLinkUrl);
      setCopyResult('copied');
    } catch {
      // The browser can refuse, and a page without HTTPS has no clipboard at all.
      linkRef.current?.focus();
      linkRef.current?.select();
      setCopyResult('failed');
    }
  };

  return (
    <div>
      <p className='text-muted-foreground mb-4 text-[13px] leading-normal'>
        {t(
          'accessLink.share',
          'Have them scan the QR code on their device, or send them the link.'
        )}
      </p>
      {notice}
      {/* The margin is part of the code: scanners need 4 clear modules around it. */}
      <QRCodeSVG
        className='border-border mx-auto mb-4 rounded-sm border'
        level='M'
        marginSize={4}
        size={184}
        title={t('accessLink.qrCode', 'QR code for the access link')}
        value={accessLinkUrl}
      />
      <div className='flex gap-2'>
        <Input
          ref={linkRef}
          readOnly
          aria-label={t('accessLink.label', 'Access link')}
          value={accessLinkUrl}
          onClick={e => e.currentTarget.select()}
        />
        <Button className='h-9 min-w-[104px]' type='button' variant='outline' onClick={copyLink}>
          {copied ? <Check /> : <Copy />}
          {copied ? t('accessLink.copied', 'Copied') : t('accessLink.copy', 'Copy')}
        </Button>
      </div>
      {copyResult === 'failed' && (
        <div className='mt-2'>
          <ErrorNotice>
            {t(
              'accessLink.copyFailed',
              "Your browser didn't allow the copy. The link is selected, so you can copy it yourself."
            )}
          </ErrorNotice>
        </div>
      )}
      <p className='text-muted-foreground mt-2.5 text-xs leading-normal wrap-anywhere'>
        {/* The name is a component because Trans shows a "<" in a plain value as "&lt;". */}
        <Trans
          components={{ name: <bdi>{displayName}</bdi> }}
          defaults='Anyone with this link can sign in as <name/>. Click their "Access link" badge on the Project Team card to see it again.'
          i18nKey='accessLink.note'
        />
      </p>
    </div>
  );
}
