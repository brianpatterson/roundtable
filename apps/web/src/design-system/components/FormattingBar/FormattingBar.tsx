import { Toolbar } from '@base-ui/react/toolbar';
import type { KeyboardEvent, ReactNode } from 'react';
import { IconButton } from '../IconButton/IconButton';
import styles from './FormattingBar.module.css';

export interface FormattingBarItem<Id extends string> {
  readonly id: Id;
  /** The button's accessible name: "Bold". */
  readonly label: string;
  /** Its native tooltip, whole as the caller wrote it: "Bold (⌘B)". */
  readonly tooltip: string;
  /** Its `aria-keyshortcuts`, when it has one: `Meta+B`. */
  readonly shortcut?: string;
  /** The icon (a Lucide icon), hidden from screen readers: the label names it. */
  readonly icon: ReactNode;
}

export interface FormattingBarProps<Id extends string> {
  /** The toolbar's accessible name. */
  readonly label: string;
  /** Its buttons, in order. */
  readonly items: readonly FormattingBarItem<Id>[];
  readonly onAction: (id: Id) => void;
  /** Every button disabled, still focusable and still one Tab stop. */
  readonly disabled: boolean;
}

/**
 * A row of icon buttons that act on an editor, as WAI-ARIA's toolbar: one Tab stop, the arrow keys
 * (and Home, End) moving between its buttons. It wraps onto more lines when it runs out of room.
 * It knows nothing of what its buttons do and shows no words of its own.
 */
export function FormattingBar<Id extends string>({
  label,
  items,
  onAction,
  disabled,
}: FormattingBarProps<Id>) {
  // Base UI's toolbar moves with the arrow keys; Home and End, which WAI-ARIA's pattern also has,
  // are added here. Focusing a button makes it the bar's Tab stop.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Home' && event.key !== 'End') return;

    const buttons = event.currentTarget.querySelectorAll('button');
    const target = event.key === 'Home' ? buttons[0] : buttons[buttons.length - 1];

    if (!target) return;

    event.preventDefault();
    target.focus();
  };

  return (
    <Toolbar.Root
      aria-label={label}
      disabled={disabled}
      className={styles.formattingBar}
      onKeyDown={onKeyDown}
    >
      {items.map((item) => (
        <Toolbar.Button
          key={item.id}
          title={item.tooltip}
          aria-keyshortcuts={item.shortcut}
          onClick={() => onAction(item.id)}
          render={
            <IconButton label={item.label} focusableWhenDisabled>
              {item.icon}
            </IconButton>
          }
        />
      ))}
    </Toolbar.Root>
  );
}
