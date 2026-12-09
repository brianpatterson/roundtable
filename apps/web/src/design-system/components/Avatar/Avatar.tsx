import styles from './Avatar.module.css';

export interface AvatarProps {
  /** Whose avatar: read out as its name, and the source of its initials. */
  readonly name: string;
}

/** The first letter of the first and the last word: "Ada King Lovelace" is "AL", "Ada" is "A". */
export function initials(name: string): string {
  // Stryker disable next-line MethodExpression: trim and filter(Boolean) each drop the empty words the other would, so removing either one changes nothing
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words.at(0);
  const last = words.length > 1 ? words.at(-1) : undefined;

  // Array.from splits by code point, so a name starting with an emoji or a rare character keeps it whole.
  return [first, last]
    .map((word) => (word === undefined ? '' : (Array.from(word)[0] ?? '')))
    .join('')
    .toLocaleUpperCase();
}

/**
 * A person's initials in a circle, read out as their name. The initials are drawn by CSS, like an
 * icon, not written as text: inside a button named "Account", text "AL" would be a visible label
 * missing from the button's name (WCAG 2.5.3, axe's `label-content-name-mismatch`).
 */
export function Avatar({ name }: AvatarProps) {
  return (
    <span className={styles.avatar} role="img" aria-label={name} data-initials={initials(name)} />
  );
}
