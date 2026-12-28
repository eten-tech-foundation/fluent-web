import { type ReactNode, useState } from 'react';

import { useMutation } from '@tanstack/react-query';
import { PenLine, Sparkle, Users } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';

import { acceptTerms } from '@/features/auth/terms';
import { Logger } from '@/lib/services/logger';
import { type User } from '@/lib/types';

interface TermsSplashProps {
  user: User;
  /** The version of the terms to accept. */
  version: string;
  onAccepted: () => void;
}

/**
 * Introduces Fluent to a Project-Level User and asks them to accept the terms. The English texts
 * are also here, because nobody should accept terms they can't read when the locale file fails.
 */
export function TermsSplash({ user, version, onAccepted }: TermsSplashProps): React.JSX.Element {
  const { t } = useTranslation();
  const [terms, setTerms] = useState({ version, changed: Boolean(user.termsVersion) });

  const accept = useMutation({
    mutationFn: () => acceptTerms(user.email, terms.version),
    // Offline, React Query would hold the answer until the connection came back, and the page
    // would say nothing. Sent now, it fails at once.
    networkMode: 'always',
    onSuccess: pendingVersion => {
      if (pendingVersion) setTerms({ version: pendingVersion, changed: true });
      else onAccepted();
    },
    onError: error => {
      Logger.logException(error, { context: 'Error accepting the terms' });
    },
  });

  const points = [
    {
      icon: PenLine,
      title: t('terms.writeTitle', 'Write in your language'),
      text: t(
        'terms.writeText',
        'Translate one passage at a time, with the source text and helpful resources beside you.'
      ),
    },
    {
      icon: Users,
      title: t('terms.checkTitle', 'Check it together'),
      text: t(
        'terms.checkText',
        'Your team and community read each draft and leave comments to make it clear and natural.'
      ),
    },
    {
      icon: Sparkle,
      title: t('terms.decideTitle', 'You decide the words'),
      text: t(
        'terms.decideText',
        'Some tools suggest wording with AI. Suggestions can be wrong, so your team reviews every word.'
      ),
    },
  ];

  return (
    <main className='bg-primary flex min-h-screen items-center justify-center p-6 font-sans'>
      <div className='w-full max-w-[480px] rounded-[6px] bg-[#fffffc] px-11 pt-10 pb-9 wrap-anywhere text-[#1e2a4a] shadow-[0_20px_50px_rgba(0,0,0,0.18)] max-[480px]:px-6 max-[480px]:pt-8 max-[480px]:pb-7'>
        <img alt='Fluent' className='mx-auto mb-4 h-[72px]' src='/icons/Fluent-Blue-Icon.svg' />
        <h1 className='mb-1.5 text-center text-2xl font-semibold'>
          {t('terms.title', 'Welcome to Fluent')}
        </h1>
        <p className='mb-6 text-center text-sm text-[#4b5877]'>
          {/* The name is a component because Trans shows a "<" in a plain value as "&lt;". */}
          <Trans
            components={{
              name: (
                <bdi className='font-semibold text-[#1e2a4a]'>
                  {user.firstName ?? user.username}
                </bdi>
              ),
            }}
            defaults='Signed in as <name/>'
            i18nKey='terms.signedInAs'
          />
        </p>
        <p className='mb-6 text-center leading-[1.55]'>
          {t(
            'terms.intro',
            'Fluent helps your team translate the Bible into your own language, together.'
          )}
        </p>
        <ul className='mb-7 flex flex-col gap-4'>
          {points.map(({ icon: Icon, title, text }) => (
            <li key={title} className='flex items-start gap-3.5'>
              <span className='text-primary flex size-9 flex-none items-center justify-center rounded-full bg-[#e7eefc]'>
                <Icon size={18} />
              </span>
              <div>
                <h2 className='mb-0.5 text-[15px] font-semibold'>{title}</h2>
                <p className='text-sm leading-normal text-[#4b5877]'>{text}</p>
              </div>
            </li>
          ))}
        </ul>
        {accept.isError ? (
          <Notice className='bg-[#fdecec] text-[#c0392b]'>
            {t(
              'terms.saveFailed',
              "We couldn't save your answer. Check your connection and try again."
            )}
          </Notice>
        ) : (
          terms.changed && (
            <Notice className='bg-[#e7eefc]'>
              {t(
                'terms.changed',
                'The terms have changed. Please read them again before you continue.'
              )}
            </Notice>
          )
        )}
        <p className='mb-4 text-center text-[13px] leading-[1.6] text-[#4b5877]'>
          <Trans
            components={{
              terms: <LegalLink href='/legal/terms' />,
              privacy: <LegalLink href='/legal/privacy' />,
            }}
            defaults='By selecting Continue, you agree to the <terms>Terms of Use</terms> and <privacy>Privacy Policy</privacy>.'
            i18nKey='terms.agreement'
          />
        </p>
        <button
          className='bg-primary hover:bg-primary-hover h-12 w-full cursor-pointer rounded text-[15px] font-bold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-60'
          disabled={accept.isPending}
          type='button'
          onClick={() => accept.mutate()}
        >
          {t('terms.continue', 'Continue')}
        </button>
      </div>
    </main>
  );
}

function Notice({ className, children }: { className: string; children: ReactNode }) {
  return (
    <p className={`mb-4 rounded px-3 py-2 text-center text-sm ${className}`} role='alert'>
      {children}
    </p>
  );
}

/** Trans puts the words of the link inside it. */
function LegalLink({ href, children }: { href: string; children?: ReactNode }) {
  return (
    <a
      className='text-primary font-semibold hover:underline'
      href={href}
      rel='noopener noreferrer'
      target='_blank'
    >
      {children}
    </a>
  );
}
