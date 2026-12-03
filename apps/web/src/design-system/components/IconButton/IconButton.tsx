import { Button as BaseButton } from '@base-ui/react/button';
import type { ReactNode } from 'react';
import styles from './IconButton.module.css';

export interface IconButtonProps extends Omit<
  BaseButton.Props,
  'className' | 'style' | 'aria-label' | 'children'
> {
  /** What the button does, read out in place of the icon (`aria-label`): "Open navigation". */
  readonly label: string;
  /** The icon (a Lucide icon) or an `Avatar`. Hidden from screen readers: the label names it. */
  readonly children: ReactNode;
}

/**
 * Material's standard icon button: a 40px circle with a 48px touch target, for an action shown
 * as an icon alone. It can be a `Menu`'s trigger, which passes its own props and ref through.
 */
export function IconButton({ label, children, type = 'button', ...props }: IconButtonProps) {
  return (
    <BaseButton {...props} type={type} aria-label={label} className={styles.iconButton}>
      <span className={styles.icon} aria-hidden="true">
        {children}
      </span>
    </BaseButton>
  );
}
