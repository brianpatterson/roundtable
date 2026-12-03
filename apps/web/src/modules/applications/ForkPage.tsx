import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Fork } from '@roundtable/contract';
import { Button, Link, useSnackbar } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { useNavigate } from '../../shared/navigate';
import {
  DraftEditor,
  ReadOnlyDocument,
  useDocumentKindName,
  useDocumentKindNameInSentence,
  useForkDraft,
} from '../personas';
import { DiscardForkDialog } from './DiscardForkDialog';
import { forkName } from './documents';
import { isUnauthorized } from './errors';
import styles from './ForkPage.module.css';
import { forkQueryKey } from './queries';
import { useLoadedFork, type LoadedFork } from './useLoadedFork';

/**
 * An Application's Fork (GLOSSARY.md): its tailored resume or cover letter. While the Application
 * is saved and the Fork unsent, it's edited as a Document's draft is (personas' `DraftEditor`,
 * autosaved by the same Draft) and can be discarded; otherwise it reads as it prints. Either way it
 * downloads as a PDF and compares with the Version it came from. The shell passes the URL's id and
 * kind.
 */
export function ForkPage({
  applicationId,
  kind,
}: {
  readonly applicationId: string;
  readonly kind: string;
}) {
  const editorKey = `${applicationId}/${kind}`;
  const [opened, setOpened] = useState<string>();

  // Saves are waited for only before the editor opens: once it has, they're its own.
  const { loaded, instead } = useLoadedFork(applicationId, kind, opened !== editorKey);

  if (!loaded) return instead;

  const { application, fork } = loaded;

  if (application.status !== 'saved' || fork.sentAt !== null) return <SentFork {...loaded} />;

  if (opened !== editorKey) setOpened(editorKey);

  // A new editor for another Fork, so the last one saves what it holds as it goes.
  return <ForkEditor key={editorKey} {...loaded} />;
}

/** The back link and the heading: "Resume, tailored from v3 · Acme". */
function ForkHeader({
  application,
  fork,
  version,
  headingId,
}: LoadedFork & { readonly headingId: string }) {
  const { t } = useTranslation('applications');
  const documentKindName = useDocumentKindName();

  const name = forkName(
    { kindName: documentKindName(fork.kind), versionNumber: version.number },
    t,
  );

  return (
    <>
      <p>
        <Link
          to="/applications/$applicationId"
          params={{ applicationId: application.id }}
          activeOptions={{ exact: true }}
        >
          {t('common.backTo', { name: application.company })}
        </Link>
      </p>
      <h2 id={headingId} className={styles.heading}>
        {t('forkPage.heading', { fork: name, company: application.company })}
      </h2>
    </>
  );
}

/**
 * Compare with v3: opens the Comparison of the Fork with its Version, once `saveFirst` (the
 * editor's pending edit) has saved. A failed save has said why already, and stays here.
 */
function CompareButton({
  fork,
  versionNumber,
  saveFirst,
}: {
  readonly fork: Fork;
  readonly versionNumber: number;
  readonly saveFirst?: () => Promise<boolean>;
}) {
  const { t } = useTranslation('applications');
  const navigate = useNavigate();

  const compare = useMutation({
    mutationFn: async () => {
      if (saveFirst && !(await saveFirst())) return;

      await navigate({
        to: '/applications/$applicationId/documents/$kind/compare',
        params: { applicationId: fork.applicationId, kind: fork.kind },
      });
    },
  });

  return (
    <Button
      variant="outlined"
      onClick={() => {
        if (!compare.isPending) compare.mutate();
      }}
    >
      {t('forkPage.compareWith', { number: versionNumber })}
    </Button>
  );
}

function ForkEditor(loaded: LoadedFork) {
  const { application, fork, version } = loaded;
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const showSnackbar = useSnackbar();
  const navigate = useNavigate();
  const headingId = useId();
  const [discarding, setDiscarding] = useState(false);
  const inSentence = useDocumentKindNameInSentence()(fork.kind);

  // Every save is the Draft's (`draft.ts`), as a Document's draft's are; a sent Fork locks it.
  const { draft, state } = useForkDraft(fork, forkQueryKey(application.id, fork.kind), {
    onSaveFailed: (error) => {
      if (!isUnauthorized(error)) showSnackbar(errorText(error));
    },
  });

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <ForkHeader {...loaded} headingId={headingId} />
      <DraftEditor
        draft={draft}
        state={state}
        name={t('forkPage.tailored', { document: inSentence })}
        nameInSentence={t('forkPage.tailoredInSentence', { document: inSentence })}
        actions={
          <>
            {/* A locked Draft saves nothing more: the Comparison shows the Fork as last saved. */}
            <CompareButton
              fork={fork}
              versionNumber={version.number}
              saveFirst={state.locked ? undefined : draft.saveNow}
            />
            <Button variant="outlined" onClick={() => setDiscarding(true)}>
              {t('common.discard')}
            </Button>
          </>
        }
      />
      <DiscardForkDialog
        applicationId={application.id}
        kind={fork.kind}
        open={discarding}
        onOpenChange={setDiscarding}
        onDiscarded={async () => {
          // The Fork is gone, so nothing the editor holds is worth saving as it closes.
          draft.discard();
          await navigate({
            to: '/applications/$applicationId',
            params: { applicationId: application.id },
          });
        }}
      />
    </section>
  );
}

/** A Fork that can't change (it, or its Application, was sent): its text as it prints. */
function SentFork(loaded: LoadedFork) {
  const { fork, version } = loaded;
  const headingId = useId();

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <ForkHeader {...loaded} headingId={headingId} />
      <ReadOnlyDocument
        text={fork.text}
        actions={<CompareButton fork={fork} versionNumber={version.number} />}
      />
    </section>
  );
}
