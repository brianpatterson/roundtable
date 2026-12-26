import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocumentKind, Fork } from '@roundtable/contract';
import { Button, Link, Page, useSnackbar } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { useNavigate } from '../../shared/navigate';
import { DraftEditor, ReadOnlyDocument, useDocumentNames, useForkDraft } from '../personas';
import { BackToApplication } from './backLinks';
import { DiscardForkDialog } from './DiscardForkDialog';
import styles from './ForkPage.module.css';
import { forkQueryKey, useSuggestions } from './queries';
import { useLoadedFork, type LoadedFork } from './useLoadedFork';

/**
 * An Application's Fork (GLOSSARY.md): its tailored resume or cover letter. While the Application
 * is saved and the Fork unsent, it's edited as a Document's draft is (personas' `DraftEditor`,
 * autosaved by the same Draft), with a link to the application's page above it while Suggestions
 * wait there to be decided, and can be discarded; otherwise it reads as it prints. Either way it
 * exports (named with the Application's company) and compares with the Version it came from. The shell passes the URL's id and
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

/** The Fork's page: back to the Application, headed "Resume, tailored from v3 · Acme". */
function LoadedForkPage({
  application,
  fork,
  version,
  children,
}: LoadedFork & {
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('applications');
  const name = useDocumentNames().fork({ kind: fork.kind, versionNumber: version.number });

  return (
    <Page
      title={t('forkPage.heading', { fork: name, company: application.company })}
      back={<BackToApplication applicationId={application.id} company={application.company} />}
    >
      {children}
    </Page>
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
  disabled = false,
}: {
  readonly fork: Fork;
  readonly versionNumber: number;
  readonly saveFirst?: () => Promise<boolean>;
  readonly disabled?: boolean;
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
      disabled={disabled}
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
  const [discarding, setDiscarding] = useState(false);
  const inSentence = useDocumentNames().kindInSentence(fork.kind);

  // Every save is the Draft's (`draft.ts`), as a Document's draft's are; a sent Fork locks it.
  const { draft, state } = useForkDraft(fork, forkQueryKey(application.id, fork.kind), {
    onSaveFailed: (error) => showSnackbar(errorText(error)),
  });

  // An accepted Suggestion is being written: the editor and its actions wait for it.
  const writing = state.writing === true;

  return (
    <LoadedForkPage {...loaded}>
      <ToReview applicationId={application.id} kind={fork.kind} />
      <DraftEditor
        draft={draft}
        state={state}
        kind={fork.kind}
        company={application.company}
        name={t('forkPage.tailored', { document: inSentence })}
        nameInSentence={t('forkPage.tailoredInSentence', { document: inSentence })}
        actions={
          <>
            {/* A locked Draft saves nothing more: the Comparison shows the Fork as last saved. */}
            <CompareButton
              fork={fork}
              versionNumber={version.number}
              saveFirst={state.locked ? undefined : draft.saveNow}
              disabled={writing}
            />
            <Button variant="outlined" disabled={writing} onClick={() => setDiscarding(true)}>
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
    </LoadedForkPage>
  );
}

/**
 * While the Fork has pending Suggestions, a link to the application's page, where they're decided:
 * "3 suggestions to review". Nothing while there are none, or they haven't loaded.
 */
function ToReview({
  applicationId,
  kind,
}: {
  readonly applicationId: string;
  readonly kind: DocumentKind;
}) {
  const { t } = useTranslation('applications');
  const count = useSuggestions(applicationId, kind).data?.length ?? 0;

  if (count === 0) return null;

  return (
    <p className={styles.line}>
      <Link to="/applications/$applicationId" params={{ applicationId }}>
        {t('forkPage.toReview', { count })}
      </Link>
    </p>
  );
}

/** A Fork that can't change (it, or its Application, was sent): its text as it prints. */
function SentFork(loaded: LoadedFork) {
  const { application, fork, version } = loaded;

  return (
    <LoadedForkPage {...loaded}>
      <ReadOnlyDocument
        text={fork.text}
        kind={fork.kind}
        company={application.company}
        actions={<CompareButton fork={fork} versionNumber={version.number} />}
      />
    </LoadedForkPage>
  );
}
