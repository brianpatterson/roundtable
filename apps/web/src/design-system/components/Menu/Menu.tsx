import { Menu as BaseMenu } from '@base-ui/react/menu';
import { Check } from 'lucide-react';
import { useId, type ReactElement, type ReactNode } from 'react';
import styles from './Menu.module.css';

export interface MenuProps {
  /** What opens it, usually an `IconButton`: it gets the menu's props and ref. */
  readonly trigger: ReactElement;
  /** `MenuItem`s, `MenuRadioGroup`s, `MenuSeparator`s and at most one `MenuHeader`, first. */
  readonly children: ReactNode;
  /**
   * Which of the trigger's edges the popup lines up with: `end` (the default) for a trigger at
   * the end of a bar, such as the account menu; `start` for one at the start of a toolbar.
   */
  readonly align?: 'start' | 'end';
}

/**
 * Material's menu: a list of actions in a popup under its trigger. Base UI opens it on click,
 * Enter or the arrow keys, moves through the items with the arrow keys and their first letters,
 * closes it on Escape or a click outside, and returns focus to the trigger.
 */
export function Menu({ trigger, children, align = 'end' }: MenuProps) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner className={styles.positioner} align={align} sideOffset={4}>
          <BaseMenu.Popup className={styles.popup}>{children}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export interface MenuItemProps {
  /** A Lucide icon, shown before the label. */
  readonly icon?: ReactNode;
  readonly onClick: () => void;
  /** Can't be chosen, and is announced as disabled. */
  readonly disabled?: boolean;
  readonly children: ReactNode;
}

/** An action. Choosing it runs `onClick` and closes the menu. */
export function MenuItem({ icon, onClick, disabled = false, children }: MenuItemProps) {
  return (
    <BaseMenu.Item className={styles.item} onClick={onClick} disabled={disabled}>
      <span className={styles.leading} aria-hidden="true">
        {icon}
      </span>
      {children}
    </BaseMenu.Item>
  );
}

/**
 * Who or what the menu is about (the signed-in user's name and email), above its items. Text,
 * not an item: the arrow keys pass over it.
 */
export function MenuHeader({ children }: { readonly children: ReactNode }) {
  return <div className={styles.header}>{children}</div>;
}

export function MenuSeparator() {
  return <BaseMenu.Separator className={styles.separator} />;
}

export interface MenuRadioGroupProps<Value extends string> {
  /** Names the group, shown above its items: "Appearance". */
  readonly label: string;
  /** The checked item's value, or null for none checked (a choice not yet known, say). */
  readonly value: Value | null;
  readonly onValueChange: (value: Value) => void;
  /** Ignores choices, e.g. while the last one is being saved. */
  readonly disabled?: boolean;
  /** `MenuRadioItem`s. */
  readonly children: ReactNode;
}

/** A choice of one among a few, made in the menu: the chosen item is checked. */
export function MenuRadioGroup<Value extends string>({
  label,
  value,
  onValueChange,
  disabled = false,
  children,
}: MenuRadioGroupProps<Value>) {
  const labelId = useId();

  return (
    <BaseMenu.Group aria-labelledby={labelId}>
      <BaseMenu.GroupLabel id={labelId} className={styles.groupLabel}>
        {label}
      </BaseMenu.GroupLabel>
      {/* Null is only ever "none checked": no item holds it, so none is chosen as null. */}
      <BaseMenu.RadioGroup<Value | null>
        value={value}
        onValueChange={(chosen) => {
          if (chosen !== null) onValueChange(chosen);
        }}
        disabled={disabled}
      >
        {children}
      </BaseMenu.RadioGroup>
    </BaseMenu.Group>
  );
}

export interface MenuRadioItemProps<Value extends string> {
  readonly value: Value;
  /** A Lucide icon, shown before the label. */
  readonly icon?: ReactNode;
  /**
   * Closes the menu once it's chosen, for a choice that leads somewhere else (a confirm, a page
   * that changes). False by default: the menu stays open, so the change shows.
   */
  readonly closeOnClick?: boolean;
  readonly children: ReactNode;
}

/**
 * One choice in a `MenuRadioGroup`. Choosing it keeps the menu open, so the change shows, unless
 * `closeOnClick`.
 */
export function MenuRadioItem<Value extends string>({
  value,
  icon,
  closeOnClick = false,
  children,
}: MenuRadioItemProps<Value>) {
  return (
    <BaseMenu.RadioItem className={styles.item} value={value} closeOnClick={closeOnClick}>
      <span className={styles.leading} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.label}>{children}</span>
      <BaseMenu.RadioItemIndicator className={styles.indicator}>
        <Check size={20} aria-hidden="true" />
      </BaseMenu.RadioItemIndicator>
    </BaseMenu.RadioItem>
  );
}
