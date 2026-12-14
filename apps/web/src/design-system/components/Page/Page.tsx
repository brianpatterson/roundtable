import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { PageHeader } from '../PageHeader/PageHeader';
import styles from './Page.module.css';

export interface PageProps {
  /** The page's `h2`, which names its region (ADR-0112). */
  readonly title: ReactNode;
  /** A line under the title. */
  readonly subtitle?: ReactNode;
  /**
   * The way back to the page above: always a `BackLink`, which is never marked as the current page.
   * A plain `Link` would be: the router matches it fuzzily, so a link to `/applications` is
   * `aria-current` on every page below it. The type can't tell the two apart (JSX elements aren't
   * typed by their component), so this is checked in review.
   */
  readonly back?: ReactNode;
  /** The page's own actions, beside the title from the expanded width and under it below. */
  readonly actions?: ReactNode;
  /**
   * What the page shows (an Application's id, say). When given, the heading takes focus each time
   * it changes, and only then: a refetch of the same thing leaves focus where the user put it.
   * Without it, the page never moves focus.
   */
  readonly focusKey?: string;
  /**
   * Attached to the heading, which then can take focus (`tabIndex={-1}`): for a page that sends
   * focus there itself, when what had it goes. With `focusKey`, the heading also takes focus as it
   * says.
   */
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  readonly children?: ReactNode;
}

/**
 * A page: a region named by its title, its header (which the Frame's `PageHeaderSlot` takes, or
 * which stays in place without one), then its content, one below the other. Its loading, failed
 * and not-found states are `Page`s too, with their own title and content. It shows no words of its
 * own: the caller passes the title and the way back.
 */
export function Page({
  title,
  subtitle,
  back,
  actions,
  focusKey,
  headingRef,
  children,
}: PageProps) {
  const headingId = useId();
  const ownHeading = useRef<HTMLHeadingElement>(null);
  const heading = headingRef ?? ownHeading;
  const focusedFor = useRef<string>(undefined);

  useEffect(() => {
    if (focusKey === undefined || focusedFor.current === focusKey) return;

    focusedFor.current = focusKey;
    // Stryker disable next-line OptionalChaining: the heading always renders, so the ref is set when the effect runs
    heading.current?.focus();
  }, [focusKey, heading]);

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={title}
        subtitle={subtitle}
        back={back}
        actions={actions}
        headingRef={focusKey === undefined && headingRef === undefined ? undefined : heading}
      />
      {children}
    </section>
  );
}
