import { createLink, type LinkComponent, type LinkComponentProps } from '@tanstack/react-router';
import type { AnchorHTMLAttributes, MouseEventHandler, ReactNode } from 'react';
import type { ButtonVariant } from '../Button/Button';
import buttonStyles from '../Button/Button.module.css';
import styles from './ButtonLink.module.css';

/** Button's look for an anchor, at `variant`'s emphasis. */
const classNameOf = (variant: ButtonVariant) =>
  `${buttonStyles.button} ${buttonStyles[variant]} ${styles.anchor}`;

interface StyledAnchorProps extends Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  'className' | 'style'
> {
  /** Defaults to `filled`, as `Button`'s does. */
  readonly variant?: ButtonVariant;
}

/** The anchor the router renders: Button's look, the router's `href` and click. */
function StyledAnchor({ variant = 'filled', ...props }: StyledAnchorProps) {
  return <a {...props} className={classNameOf(variant)} />;
}

const RouterButtonLink = createLink(StyledAnchor);

export type ButtonLinkProps = LinkComponentProps<typeof StyledAnchor>;

/**
 * A link to another page of the app that looks like a `Button` (ADR-0024): for an action that
 * goes somewhere ("Write your resume"). Its `to`, `params` and `hash` are checked against the
 * shell's routes, as `Link`'s are, and following it changes the page without reloading.
 */
export const ButtonLink: LinkComponent<typeof StyledAnchor> = (props) => (
  <RouterButtonLink {...props} />
);

export interface ButtonAnchorProps {
  /** Where it goes: a page outside the app, or an address another app opens. */
  readonly href: string;
  /** `_blank` opens it in a tab of its own; give it `rel="noopener noreferrer"` then. */
  readonly target?: string;
  readonly rel?: string;
  readonly onClick?: MouseEventHandler<HTMLAnchorElement>;
  /** Defaults to `filled`, as `Button`'s does. */
  readonly variant?: ButtonVariant;
  readonly children: ReactNode;
}

/**
 * A plain link that looks like a `Button`, for an address the router doesn't know: a page outside
 * the app, or another app's link. Within the app, use `ButtonLink`.
 */
export function ButtonAnchor({ variant = 'filled', ...props }: ButtonAnchorProps) {
  return <a {...props} className={classNameOf(variant)} />;
}
