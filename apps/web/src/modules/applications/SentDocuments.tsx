import { useId } from 'react';
import type { Application } from '@roundtable/contract';
import { Link } from '../../design-system';
import { usePersonas, useVersion, versionName, versionTitle } from '../personas';
import styles from './ApplicationPage.module.css';

/**
 * The Versions an Application was sent with (GLOSSARY.md): its resume and cover letter as they
 * were when it left `saved`, each linking to the Version's page, where it reads and prints. A
 * Document that was empty then has no Version, so it isn't listed. A saved Application wasn't
 * sent, so it has no section. Versions are read through personas' `useVersion`, never the API.
 */
export function SentDocuments({ application }: { readonly application: Application }) {
  const headingId = useId();

  if (application.status === 'saved') return null;

  const sent = [application.sentResumeId, application.sentCoverLetterId].filter(
    (id) => id !== null,
  );

  return (
    <section className={styles.sent} aria-labelledby={headingId}>
      <h3 id={headingId}>Sent documents</h3>
      {sent.length === 0 ? (
        <p>No documents were recorded when this was sent.</p>
      ) : (
        <ul className={styles.documents}>
          {sent.map((id) => (
            <li key={id}>
              <SentDocument versionId={id} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * One sent Version, named as its own page names it: "Resume v3 · Backend focus". A Version that
 * fails to load (or isn't the user's) says so on its own line; the rest of the page still works.
 */
function SentDocument({ versionId }: { readonly versionId: string }) {
  const version = useVersion(versionId);
  const personas = usePersonas();

  // Waits for the Personas too, so the link's name doesn't change once they arrive.
  if (version.isPending || personas.isPending) return 'Loading…';

  const sent = version.data;

  // A failure, or a Version that isn't the user's (null): neither has anything to link to.
  if (!sent) return "Couldn't load this document";

  const persona = personas.data?.find((p) => p.id === sent.personaId);

  // If the Personas failed to load, the Version is still worth linking to: by its own name.
  return (
    <Link to="/versions/$versionId" params={{ versionId }}>
      {persona ? versionTitle(sent, persona) : versionName(sent)}
    </Link>
  );
}
