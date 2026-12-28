import { type ReactNode, useEffect, useRef, useState } from 'react';

import { useParams } from '@tanstack/react-router';
import { Link, WifiOff } from 'lucide-react';

import { type AccessLinkOutcome, openAccessLink } from '@/features/auth/access-link';
import { authClient } from '@/lib/auth-client';

type View = { status: 'opening' } | Exclude<AccessLinkOutcome, { status: 'signed-in' }>;

/** Takes the token out of the address and out of this tab's history. */
function forgetToken(): void {
  window.history.replaceState(window.history.state, '', '/a');
}

// A full page load, as after any other sign-in: the app starts over with the session it has now.
function goToApp(): void {
  forgetToken();
  // The answer to a session read that is still going on could put the previous session back.
  window.stop();
  window.location.replace('/');
}

/** Opens an Access Link: signs its user in, and asks first when someone else is signed in. */
export function AccessLinkPage(): React.JSX.Element {
  const { token: tokenInAddress } = useParams({ strict: false });
  // Kept from the first render, because the address loses it while the page is still open.
  const [token] = useState(tokenInAddress);
  const [view, setView] = useState<View>({ status: token ? 'opening' : 'invalid' });
  const [attempt, setAttempt] = useState({ replaceSession: false });
  const sentAttempt = useRef<typeof attempt | null>(null);

  // Reading the session can still change the cookies, so the sign-in waits until this query is idle.
  const { isPending, isRefetching } = authClient.useSession();
  const isSessionRead = !isPending && !isRefetching;

  useEffect(() => {
    // One request per attempt: the session is read again whenever the person returns to the tab.
    if (!token || !isSessionRead || sentAttempt.current === attempt) return;
    sentAttempt.current = attempt;

    void openAccessLink(token, attempt.replaceSession).then(outcome => {
      if (outcome.status === 'signed-in') {
        goToApp();
        return;
      }
      if (outcome.status === 'invalid') forgetToken();
      setView(outcome);
    });
  }, [attempt, isSessionRead, token]);

  const signIn = (replaceSession: boolean) => {
    setView({ status: 'opening' });
    setAttempt({ replaceSession });
  };

  const stay = () => {
    setView({ status: 'opening' });
    goToApp();
  };

  return (
    <main className='bg-primary flex min-h-screen items-center justify-center p-6 font-sans'>
      <div className='w-full max-w-[440px] rounded-[6px] bg-[#fffffc] px-11 pt-11 pb-10 text-center wrap-anywhere text-[#1e2a4a] shadow-[0_20px_50px_rgba(0,0,0,0.18)]'>
        <img alt='Fluent' className='mx-auto mb-5 h-[72px]' src='/icons/Fluent-Blue-Icon.svg' />
        {/* One region for all the views, so that a screen reader announces each change. */}
        <div aria-live='polite'>
          {view.status === 'opening' && (
            <>
              <div className='border-t-primary mx-auto mt-1 mb-5 size-9 animate-spin rounded-full border-3 border-[#dfe3ee]' />
              <Message title='Opening your link'>
                One moment while we get you to your project.
              </Message>
            </>
          )}
          {view.status === 'other-user' && (
            <>
              <Message
                title={
                  <>
                    Continue as <bdi>{view.linkName}</bdi>?
                  </>
                }
              >
                You&apos;re signed in as <Name>{view.currentName}</Name>. Continuing replaces that
                session with <Name>{view.linkName}</Name> on this browser.
              </Message>
              <PrimaryButton onClick={() => signIn(true)}>
                Continue as <bdi>{view.linkName}</bdi>
              </PrimaryButton>
              <button
                className='text-primary mt-3 min-h-12 w-full cursor-pointer rounded border border-[#c4cad6] bg-transparent px-1.5 py-2 text-[15px] font-bold transition-colors hover:bg-[#f2f4f8]'
                type='button'
                onClick={stay}
              >
                Stay signed in as <bdi>{view.currentName}</bdi>
              </button>
            </>
          )}
          {view.status === 'invalid' && (
            <>
              <NoticeIcon className='bg-[#fdecec] text-[#c0392b]'>
                {/* lucide has no crossed-out Link. */}
                <Link size={28}>
                  <path d='m2 2 20 20' />
                </Link>
              </NoticeIcon>
              <Message title='This link no longer works.'>
                Ask your project manager for a new one.
              </Message>
            </>
          )}
          {view.status === 'failed' && (
            <>
              <NoticeIcon className='bg-[#eaeef5] text-[#4b5877]'>
                <WifiOff size={28} />
              </NoticeIcon>
              <Message title="We couldn't open your link">
                Check your connection and try again.
              </Message>
              <PrimaryButton className='mt-2' onClick={() => signIn(attempt.replaceSession)}>
                Try again
              </PrimaryButton>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

function Message({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <>
      <h1 className='mb-2.5 text-[22px] leading-[1.3] font-semibold'>{title}</h1>
      <p className='mb-6 text-[15px] leading-[1.55] text-[#4b5877]'>{children}</p>
    </>
  );
}

// <bdi> keeps a right-to-left name from moving the punctuation around it.
function Name({ children }: { children: string }) {
  return <bdi className='font-semibold text-[#1e2a4a]'>{children}</bdi>;
}

function NoticeIcon({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div
      className={`mx-auto mb-[18px] flex size-14 items-center justify-center rounded-full ${className}`}
    >
      {children}
    </div>
  );
}

function PrimaryButton({
  className = '',
  onClick,
  children,
}: {
  className?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      className={`bg-primary hover:bg-primary-hover min-h-12 w-full cursor-pointer rounded px-1.5 py-2 text-[15px] font-bold text-white transition-colors ${className}`}
      type='button'
      onClick={onClick}
    >
      {children}
    </button>
  );
}
