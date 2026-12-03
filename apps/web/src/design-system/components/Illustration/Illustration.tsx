import { MapPinOff, type LucideIcon } from 'lucide-react';
import styles from './Illustration.module.css';

/**
 * The art slots: one name for each place a picture goes. Each Theme will draw its own art into
 * them (characters for Fantasy, illustrations for Corporate, ADR-0099); until then each slot is a
 * framed icon. A new place for art adds a name here.
 */
const PLACEHOLDERS = {
  /** A page that doesn't exist. */
  'not-found': MapPinOff,
} satisfies Record<string, LucideIcon>;

export type IllustrationName = keyof typeof PLACEHOLDERS;

export interface IllustrationProps {
  readonly name: IllustrationName;
}

/**
 * A picture beside text that already says what it shows, so it's hidden from screen readers.
 * Never put meaning in it alone.
 */
export function Illustration({ name }: IllustrationProps) {
  const Placeholder = PLACEHOLDERS[name];

  return (
    <div className={styles.frame} data-illustration={name} aria-hidden="true">
      <Placeholder size={48} strokeWidth={1.5} />
    </div>
  );
}
