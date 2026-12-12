import { useLayoutEffect, useRef, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { Alert, PageHeaderSlotProvider } from '../design-system';
import { useNewApplicationDialog } from '../modules/applications';
import type { SignedIn } from '../modules/identity';
import { useReportProblem } from '../modules/support';
import { AccountMenuItems, useNavigation, type FrameProps } from './frames';
import { useSessionLook } from './look';
import type { PageHost } from './router';

export interface SignedInShellProps {
  readonly account: SignedIn;
  /** The router's stable page host: the Frame places its anchor, the shell renders its portal. */
  readonly page: PageHost;
  /** Test only: a Frame in place of the session's Look's. `App` never passes it. */
  readonly frame?: ComponentType<FrameProps>;
}

/**
 * The signed-in app around the page (ADR-0112): the session's Look's Frame, given the parts every
 * Frame shows (the navigation, the account menu, New application and the sign-out notice), and
 * what must outlive a change of Frame, outside it: the page (through the stable host), the shell's
 * dialogs and the page header's slots. A Frame only arranges the parts; it holds nothing to lose.
 */
export function SignedInShell({ account, page, frame }: SignedInShellProps) {
  const { t } = useTranslation('shell');
  const look = useSessionLook(account.theme);
  const Frame = frame ?? look.Frame;
  const navigation = useNavigation();
  const navigate = useNavigate();

  // Both travel inside their parts, spread on the Frame's buttons, so no Frame can leave one off.
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const newApplicationButtonRef = useRef<HTMLButtonElement>(null);

  const report = useReportProblem({
    defaultReplyEmail: account.userEmail,
    returnFocusTo: accountButtonRef,
  });

  // Opens from any page; once added, it goes to the new Application's page.
  const newApplication = useNewApplicationDialog({ returnFocusTo: newApplicationButtonRef });

  // The old Frame took whatever had focus with it: focus goes to the new one's account button,
  // unless it's in a dialog, which stays. Not on the first Frame, which takes nothing away.
  const shownFrame = useRef(Frame);

  useLayoutEffect(() => {
    if (shownFrame.current === Frame) return;

    shownFrame.current = Frame;

    if (document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')) return;

    accountButtonRef.current?.focus();
  }, [Frame]);

  return (
    // Above the Frame and the page, so a page's header moves between Frames' slots.
    <PageHeaderSlotProvider>
      <Frame
        navigation={navigation}
        account={{
          name: account.userName,
          button: { ref: accountButtonRef, label: t('account', { name: account.userName }) },
          menu: (
            <AccountMenuItems
              name={account.userName}
              email={account.userEmail}
              onAccount={() => void navigate({ to: '/account' })}
              onReportProblem={report.open}
              onSignOut={account.signOut}
            />
          ),
        }}
        newApplication={{
          label: t('newApplication'),
          icon: Plus,
          button: { ref: newApplicationButtonRef, onClick: newApplication.open },
        }}
        page={
          <>
            {/* Why the last sign-out failed: above the page, in whichever Frame shows it. */}
            {account.signOutError && <Alert tone="error">{account.signOutError}</Alert>}
            {page.anchor}
          </>
        }
      />
      {page.portal}
      {report.dialog}
      {newApplication.dialog}
    </PageHeaderSlotProvider>
  );
}
