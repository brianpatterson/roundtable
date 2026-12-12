import type { ReactNode, Ref } from 'react';
import styles from './SectionHeader.module.css';

export interface SectionHeaderProps {
  /** The section's heading. */
  readonly title: ReactNode;
  /** The heading's id, for a Surface's `aria-labelledby`. */
  readonly id?: string;
  readonly level?: 2 | 3 | 4;
  /** A short note beside the heading, outside it (a count, a date), in the label role. */
  readonly meta?: ReactNode;
  /** Attached to the heading, which then can take focus (`tabIndex={-1}`): where focus goes when
   * what had it in the section is removed. */
  readonly headingRef?: Ref<HTMLHeadingElement>;
}

const HEADINGS = { 2: 'h2', 3: 'h3', 4: 'h4' } as const;

/**
 * A section's heading. On its own it is a bare heading element, so it keeps the browser's look;
 * with `meta`, the heading and the meta share a row.
 */
export function SectionHeader({ title, id, level = 3, meta, headingRef }: SectionHeaderProps) {
  const Heading = HEADINGS[level];

  const heading = (
    <Heading id={id} ref={headingRef} tabIndex={headingRef === undefined ? undefined : -1}>
      {title}
    </Heading>
  );

  if (meta === undefined) return heading;

  return (
    <div className={styles.row}>
      {heading}
      <span className={styles.meta}>{meta}</span>
    </div>
  );
}
