import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  APPLICATION_STATUSES,
  isApplicationId,
  type Application,
  type ApplicationStatus,
} from '@roundtable/contract';
import {
  Alert,
  Button,
  Menu,
  MenuRadioGroup,
  MenuRadioItem,
  Page,
  Surface,
} from '../../design-system';
import { useDialog } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import type { WordWriter } from '../personas';
import { ApplicationDocuments } from './ApplicationDocuments';
import styles from './ApplicationPage.module.css';
import { BackToApplications } from './backLinks';
import { ForkSuggestions, type ForkDocument } from './ForkSuggestions';
import { formatDate, statusLabel } from './format';
import { JobDescription } from './JobDescription';
import { JobLinkDialog } from './JobLinkDialog';
import { NextStep, type ClaudeWait } from './NextStep';
import { PersonaField } from './PersonaField';
import {
  useApplication,
  useApplicationDocuments,
  useChangeStatus,
  useDocumentsOnFocus,
  useWaitReads,
} from './queries';
import { Rounds } from './Rounds';
import {
  ConfirmUnreviewed,
  useReadPendingSuggestions,
  type Unreviewed,
} from './UnreviewedSuggestions';

/**
 * An application's own page (ADR-0049). The shell passes the id from the URL. A malformed id is
 * never sent to the server: it shows the same "not found" as a missing one.
 *
 * In order: the title and status, with the status menu in its actions; the job title, the applied
 * date once sent, and the posting's link; the Next step; the cover letter's Suggestions, while
 * some are pending; the resume, what will be sent or was, with Preview (and its Download) while
 * saved; the Rounds,
 * unless it's saved and has none; then More, closed by default. Its Documents are asked for
 * again whenever the window gets focus, as Claude may have made Suggestions meanwhile, and more
 * often while it waits for them after Tailor with Claude (`useClaudeWait`).
 */
export function ApplicationPage({
  applicationId,
  wordWriter,
}: {
  applicationId: string;
  /** What loads the resume's Word writer: personas' `loadWordWriter`, or a stand-in in tests. */
  wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const wellFormed = isApplicationId(applicationId);
  const heading = useRef<HTMLHeadingElement>(null);

  const application = useApplication(applicationId, wellFormed);
  // The Round whose Prep the Next step's link asked for, until the list has opened and focused it.
  const [prepAsked, setPrepAsked] = useState<string | null>(null);
  const prepShown = useCallback(() => setPrepAsked(null), []);
  const claude = useClaudeWait(applicationId, application.data?.status === 'saved');

  useDocumentsOnFocus(applicationId, wellFormed);

  // Every state is a `Page` in the same place, so the one Page remembers which Application it
  // focused: coming back from "not found" to the same id leaves focus where the user put it.
  if (!wellFormed || application.data === null) {
    return (
      <Page title={t('applicationPage.notFound')} back={<BackToApplications />}>
        <p>{t('applicationPage.notFoundDescription')}</p>
      </Page>
    );
  }

  // Until it has loaded, the company isn't known: the page is headed by what it is.
  if (application.isPending || application.isError) {
    return (
      <Page title={t('applicationPage.kind')} back={<BackToApplications />}>
        {application.isPending ? (
          <p>{t('common.loading')}</p>
        ) : (
          <Alert tone="error">{errorText(application.error)}</Alert>
        )}
      </Page>
    );
  }

  const { company, jobTitle, jobUrl, status, appliedAt, personaId } = application.data;

  // Once the Application has loaded, its heading takes focus, once per id: a user who arrives from
  // the New application dialog (whose opener is gone, or on the page left behind) lands here, and
  // a refetch (a status change) leaves focus where the user put it.
  return (
    <Page
      title={company}
      subtitle={statusLabel(status, t)}
      back={<BackToApplications />}
      actions={<StatusMenu application={application.data} />}
      focusKey={applicationId}
      headingRef={heading}
    >
      <p className={styles.summary}>
        <span>{jobTitle}</span>
        {appliedAt && (
          <span>{t('applicationPage.appliedOn', { date: formatDate(appliedAt) })}</span>
        )}
        {jobUrl && (
          <a href={jobUrl} target="_blank" rel="noopener noreferrer">
            {t('applicationPage.openPosting')}
          </a>
        )}
      </p>
      <NextStep
        application={application.data}
        headingRef={heading}
        claude={claude}
        onGoToPrep={setPrepAsked}
        wordWriter={wordWriter}
      />
      <CoverLetterSuggestions application={application.data} headingRef={heading} />
      <ApplicationDocuments
        application={application.data}
        kind="resume"
        tailor={false}
        preview
        wordWriter={wordWriter}
      />
      <Rounds
        applicationId={applicationId}
        personaId={personaId}
        status={status}
        prepAsked={prepAsked}
        onPrepShown={prepShown}
      />
      <More application={application.data} />
    </Page>
  );
}

/** How long the page waits for Claude's Suggestions after Tailor with Claude. */
const WAIT_MS = 10 * 60_000;

/** A wait for Claude's Suggestions: for which Application, until when, and whether some came. */
interface Wait {
  readonly applicationId: string;
  /** A time in ms, compared with the clock. */
  readonly deadline: number;
  readonly arrived: boolean;
}

/**
 * Tailor with Claude, as the open page remembers it: `start` (each click of the step's Claude
 * links) waits 10 minutes from now, replacing any wait before. Nothing is stored, so a reload
 * forgets it. `deadline` is the wait's while it lasts, for what the page asks
 * (`useWaitReads`): until 10 minutes pass or the Application isn't saved. `waiting`, which the step
 * says, ends sooner, once the resume first has pending Suggestions. `clicked` stays until the
 * page is left: the step keeps "Use Claude in the browser" and "Copy prompt".
 */
function useClaudeWait(applicationId: string, saved: boolean): ClaudeWait {
  const [wait, setWait] = useState<Wait | null>(null);
  const [clickedFor, setClickedFor] = useState<string>();
  const ours = wait?.applicationId === applicationId ? wait : null;
  const deadline = ours && saved ? ours.deadline : null;
  const pending = useWaitReads(applicationId, deadline);

  // React's "adjusting state while rendering": the wait ends once the Application isn't saved, and
  // stops being said once Suggestions arrive.
  if (ours && !saved) setWait(null);
  else if (ours && pending && !ours.arrived) setWait({ ...ours, arrived: true });

  // One timer, for the latest wait; a hidden tab's may run late, which `useWaitReads` allows for.
  useEffect(() => {
    if (!ours) return;

    const timer = setTimeout(
      () => setWait((now) => (now === ours ? null : now)),
      ours.deadline - Date.now(),
    );

    return () => clearTimeout(timer);
  }, [ours]);

  return {
    clicked: clickedFor === applicationId,
    waiting: ours !== null && saved && !ours.arrived,
    deadline,
    start: () => {
      setWait({ applicationId, deadline: Date.now() + WAIT_MS, arrived: false });
      setClickedFor(applicationId);
    },
  };
}

/**
 * The status menu, in the page's actions: one radio item per status, the current one checked,
 * for corrections and what the steps don't offer. A choice closes the menu and sets the status;
 * the current one sends nothing. One that leaves saved while Suggestions wait asks first, once the
 * menu has closed, and the confirm returns focus to the menu's trigger. A failure shows in a
 * snackbar, or in the confirm when it was made there.
 */
function StatusMenu({ application }: { readonly application: Application }) {
  const { t } = useTranslation('applications');
  const trigger = useRef<HTMLButtonElement>(null);
  const changeStatus = useChangeStatus(application.id);
  const readPending = useReadPendingSuggestions(application.id);

  const confirm = useDialog<Unreviewed>((dialog) => (
    <ConfirmUnreviewed dialog={dialog} applicationId={application.id} returnFocusTo={trigger} />
  ));

  const choose = async (status: ApplicationStatus) => {
    if (status === application.status) return;

    if (application.status !== 'saved' || status === 'saved') {
      changeStatus.mutate({ status });

      return;
    }

    const count = await readPending();

    if (count === 0) changeStatus.mutate({ status });
    else confirm.open({ status, count });
  };

  return (
    <>
      <Menu
        trigger={
          <Button ref={trigger} variant="outlined">
            {t('applicationPage.changeStatus', { status: statusLabel(application.status, t) })}
          </Button>
        }
      >
        <MenuRadioGroup
          label={t('common.status')}
          value={application.status}
          onValueChange={(status) => void choose(status)}
        >
          {APPLICATION_STATUSES.map((status) => (
            <MenuRadioItem key={status} value={status} closeOnClick>
              {statusLabel(status, t)}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </Menu>
      {confirm.dialog}
    </>
  );
}

/**
 * The cover letter's pending Suggestions, under a heading of their own below the Next step,
 * whichever step that is, while the saved Application's list names its Fork with some pending;
 * nothing otherwise.
 */
function CoverLetterSuggestions({
  application,
  headingRef,
}: {
  readonly application: Application;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const documents = useApplicationDocuments(application.id);

  const coverLetter = documents.data?.find(
    (document): document is ForkDocument =>
      document.kind === 'cover-letter' && document.source === 'fork',
  );

  if (application.status !== 'saved' || !coverLetter || coverLetter.fork.pendingSuggestions === 0)
    return null;

  return (
    <Surface as="div">
      <div className={styles.suggestions}>
        <ForkSuggestions
          applicationId={application.id}
          document={coverLetter}
          named
          headingLevel={3}
          focusHeading={() => headingRef.current?.focus()}
        />
      </div>
    </Surface>
  );
}

/**
 * More, closed by default: the Persona, the job link with Edit, the Job description, and the cover
 * letter's line, Tailor included. What the Next step opens doesn't need it open.
 */
function More({ application }: { readonly application: Application }) {
  const { t } = useTranslation('applications');
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const editButton = useRef<HTMLButtonElement>(null);

  const jobLink = useDialog((dialog) => (
    <JobLinkDialog dialog={dialog} application={application} returnFocusTo={editButton} />
  ));

  const { jobUrl } = application;

  return (
    <section className={styles.more} aria-label={t('applicationPage.more')}>
      <div>
        <Button
          variant="text"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((was) => !was)}
        >
          {t('applicationPage.more')}
        </Button>
      </div>
      <div id={contentId} hidden={!open} className={styles.moreContent}>
        <dl className={styles.fields}>
          <dt>{t('common.persona')}</dt>
          <dd className={styles.persona}>
            <PersonaField application={application} />
          </dd>
          <dt>{t('applicationPage.jobLink')}</dt>
          <dd className={styles.jobLink}>
            {jobUrl ? (
              <a href={jobUrl} target="_blank" rel="noopener noreferrer">
                {jobUrl}
              </a>
            ) : (
              t('applicationPage.noJobLink')
            )}
            <Button
              ref={editButton}
              variant="text"
              aria-label={
                jobUrl
                  ? t('applicationPage.editJobLinkLabel')
                  : t('applicationPage.addJobLinkLabel')
              }
              onClick={jobLink.open}
            >
              {jobUrl ? t('applicationPage.editJobLink') : t('applicationPage.addJobLink')}
            </Button>
          </dd>
        </dl>
        <JobDescription applicationId={application.id} />
        <ApplicationDocuments application={application} kind="cover-letter" tailor />
      </div>
      {jobLink.dialog}
    </section>
  );
}
