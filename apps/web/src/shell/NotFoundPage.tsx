import { Illustration, Link } from '../design-system';
import styles from './NotFoundPage.module.css';

/** What a path with no page shows. */
export function NotFoundPage() {
  return (
    <section className={styles.page}>
      <div className={styles.art}>
        <Illustration name="not-found" />
      </div>
      <h2>Page not found</h2>
      <p>There’s no page at this address.</p>
      <p>
        <Link to="/">Back to the agenda</Link>
      </p>
    </section>
  );
}
