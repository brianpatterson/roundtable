import type { ReactNode } from 'react';
import { Link } from '../../design-system';

/** The account page's Connect Claude section's id: the target of `ConnectClaudeLink`. */
export const CONNECT_CLAUDE = 'connect-claude';

/**
 * A link to the account page's Connect Claude section (`/account#connect-claude`), where the user
 * finds the Connector's URL and the steps in claude.ai. Identity owns the section, so another
 * module links to it through here. Its words are the caller's; with `<Trans>`, they fill it.
 */
export function ConnectClaudeLink({ children }: { readonly children?: ReactNode }) {
  return (
    <Link to="/account" hash={CONNECT_CLAUDE}>
      {children}
    </Link>
  );
}
