import { Button as BaseButton } from '@base-ui/react/button';
import type { ReactNode } from 'react';
import styles from './Fab.module.css';

export interface FabProps extends Omit<
  BaseButton.Props,
  'className' | 'style' | 'aria-label' | 'children'
> {
  /** What the button does, read out in place of the icon (`aria-label`): "New application". */
  readonly label: string;
  /** The icon (a Lucide icon). Hidden from screen readers: the label names it. */
  readonly children: ReactNode;
}

/**
 * Material's floating action button: a 56px circle for a view's one main action, shown as an icon
 * alone, filled with the seal (`--ds-color-seal`: Fantasy's crimson seal on its dock).
 */
export function Fab({ label, children, type = 'button', ...props }: FabProps) {
  return (
    <BaseButton {...props} type={type} aria-label={label} className={styles.fab}>
      <span className={styles.icon} aria-hidden="true">
        {children}
      </span>
    </BaseButton>
  );
}
