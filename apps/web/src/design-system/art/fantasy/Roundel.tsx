import styles from './Roundel.module.css';

/** The ring's radius: its twelve places are each 1/24 of its circumference, gules then or. */
const RING = 11;
const PLACE = (2 * Math.PI * RING) / 24;

/**
 * Fantasy's brand mark, the round table in miniature: a ring parted gules and or in twelve places
 * each, with a gilt rim inside and out (the step 5 looks). Decorative: the wordmark beside it says
 * the app's name.
 */
export function Roundel({ size = 32 }: { readonly size?: number }) {
  return (
    <svg
      className={styles.roundel}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <circle className={styles.table} cx="16" cy="16" r="6.5" />
      <circle className={styles.gules} cx="16" cy="16" r={RING} fill="none" strokeWidth="5" />
      <circle
        className={styles.or}
        cx="16"
        cy="16"
        r={RING}
        fill="none"
        strokeWidth="5"
        strokeDasharray={`${PLACE} ${PLACE}`}
      />
      <circle className={styles.rim} cx="16" cy="16" r="13.75" strokeWidth="1" />
      <circle className={styles.rim} cx="16" cy="16" r="8.25" strokeWidth="1" />
    </svg>
  );
}
