import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  prepProgress,
  type Application,
  type ApplicationDocument,
  type ApplicationStatus,
  type Round,
} from '@roundtable/contract';
import {
  Alert,
  Button,
  ButtonAnchor,
  ButtonLink,
  Select,
  Surface,
  useSnackbar,
} from '../../design-system';
import { useDialog, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { CONNECT_CLAUDE, useConnectedApps, usePreferences } from '../identity';
import {
  useLatestText,
  usePersonas,
  useWordDownload,
  type LatestTextSource,
  type WordDownload,
  type WordWriter,
} from '../personas';
import { AlreadyAppliedDialog } from './AlreadyAppliedDialog';
import { describes, textSource, useTailor } from './ApplicationDocuments';
import styles from './ApplicationPage.module.css';
import { useNow } from './clock';
import { ForkSuggestions, type ForkDocument } from './ForkSuggestions';
import { roundNames, scheduleLabel, userTimeZone } from './format';
import { EditJobDescription } from './JobDescription';
import { JobLinkDialog } from './JobLinkDialog';
import { nextStep, readOf, stepKey, type QuietAction, type Read, type Step } from './next-step';
import { NO_PERSONA, personaChoice, personaOptions } from './persona';
import { useSetPersona } from './PersonaField';
import { useApplicationDocuments, useChangeStatus, useJobDescription, useRounds } from './queries';
import { RateRound } from './RoundRating';
import { prepSectionId } from './RoundPrep';
import { AddRound } from './Rounds';
import { claudeLinks, hasCoarsePointer } from './tailor-with-claude';
import {
  ConfirmUnreviewed,
  useReadPendingSuggestions,
  type Unreviewed,
} from './UnreviewedSuggestions';

/** Tailor with Claude, as the application page remembers it (`useClaudeWait`). */
export interface ClaudeWait {
  /** Whether a Claude link was clicked on this page, for this Application. */
  readonly clicked: boolean;
  /** Whether the step says it's waiting for Claude's Suggestions. */
  readonly waiting: boolean;
  /** Until when the page asks for them (ms), or null. */
  readonly deadline: number | null;
  /** Starts the wait again: a Claude link was clicked. */
  readonly start: () => void;
}

/** One of the quieter actions: a button, or a link that opens Claude. */
interface Quiet {
  readonly label: string;
  readonly act: () => void;
  readonly href?: string;
  /** A link that opens in a tab of its own. */
  readonly newTab?: boolean;
}

/** Submit's download of the resume, as the page keeps it. */
interface ResumeDownload {
  readonly word: WordDownload;
  /** Whether the download was pressed on this page, for this Application. */
  readonly pressed: boolean;
  /** Downloads `text`, and remembers the press. */
  readonly start: (text: string) => void;
}

/** The quieter actions Tailor with Claude adds once clicked. */
type ClaudeExtra = 'useBrowser' | 'copyPrompt';

/** Where focus goes when a dialog the step opened closes. */
interface Opened {
  readonly returnTo: RefObject<HTMLElement | null>;
}

/** A dialog's state without the subject it was opened with, for a body that takes none. */
const plain = <S,>(dialog: DialogState<S>): DialogState<void> => ({
  ...dialog,
  subject: undefined,
});

/**
 * The Documents list as the step reads it: one from before a change of the Application's status or
 * Persona is still loading (or failed, if asking again did), and so is one that doesn't fit its
 * status, which a refetch is still bringing up to date.
 */
function useCurrentDocuments(
  application: Pick<Application, 'status' | 'personaId'>,
  documents: UseQueryResult<readonly ApplicationDocument[]>,
): Read<readonly ApplicationDocument[]> {
  const basis = `${application.status}:${application.personaId}`;
  const at = documents.dataUpdatedAt;
  const [seen, setSeen] = useState({ at, basis });

  // A new list was read for the Application as it is now (React's "adjusting state while
  // rendering"): later changes to it leave this list behind until it's read again.
  if (seen.at !== at) setSeen({ at, basis });

  const readFor = seen.at === at ? seen.basis : basis;
  const read = readOf(documents);

  if (read.state !== 'ready') return read;

  if (readFor === basis && describes(application.status === 'saved', read.data)) return read;

  return documents.error ? { state: 'failed', error: documents.error } : { state: 'loading' };
}

/**
 * The Next step (GLOSSARY.md): the one thing to do now on an Application's page, under its title,
 * with the quieter actions beside it. `nextStep` decides which step it is; this shows it and does
 * what its actions do. None shows for an accepted, rejected or withdrawn Application.
 *
 * The dialogs a step opens are this component's, so they stay open whatever the step becomes (a
 * rating saved moves it on) and work while More is closed. When one closes, focus goes back to
 * what opened it if that's still there and does the same thing, else to the page's heading. When
 * an action changes the step, focus goes to the heading too, even if a button of the new step sits
 * where the old one was.
 *
 * Tailor with Claude, the Tailor step's main action and Submit's Ask Claude again, is a link that
 * opens Claude with the prompt filled in (`tailor-with-claude.ts`) and starts the page's wait
 * (`claude`). Once one was clicked, the step that has it adds "Use Claude in the browser" and
 * "Copy prompt"; while the page waits, it says so, once, whichever step shows.
 *
 * Submit's download of the resume (`useWordDownload`) is this component's too: one running, its
 * error, and that it was pressed outlast a change of step.
 */
export function NextStep({
  application,
  headingRef,
  claude,
  onGoToPrep,
  wordWriter,
}: {
  readonly application: Application;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly claude: ClaudeWait;
  /** Opens this Round's Prep in the list below, and moves focus to it. */
  readonly onGoToPrep: (roundId: string) => void;
  /** What loads the resume's Word writer: personas' `loadWordWriter`, or a stand-in in tests. */
  readonly wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('applications');
  const showSnackbar = useSnackbar();
  const headingId = useId();
  const now = useNow();
  const container = useRef<HTMLDivElement>(null);
  const documentsQuery = useApplicationDocuments(application.id);
  const documents = useCurrentDocuments(application, documentsQuery);
  const connectedApps = useConnectedApps();
  const jobDescription = useJobDescription(application.id);
  const rounds = useRounds(application.id);
  const changeStatus = useChangeStatus(application.id);
  const readPending = useReadPendingSuggestions(application.id);
  const tailor = useTailor(application.id, 'resume');

  // Submit without tailoring is remembered by the open page only, for this Application.
  const [skippedFor, setSkippedFor] = useState<string>();

  // Submit's download is the page's, not the step's: running, failed or pressed, it outlasts a
  // change of step, and pressed lasts until the page is left, for this Application.
  const word = useWordDownload({ kind: 'resume', company: application.company, wordWriter });
  const [downloadedFor, setDownloadedFor] = useState<string>();

  const resumeDownload: ResumeDownload = {
    word,
    pressed: downloadedFor === application.id,
    start: (text) => {
      setDownloadedFor(application.id);
      word.download(text);
    },
  };

  const step = nextStep({
    application,
    documents,
    connectedApps: readOf(connectedApps),
    jobDescription: readOf(jobDescription),
    rounds: readOf(rounds),
    skipTailoring: skippedFor === application.id,
    now,
    timeZone: userTimeZone(),
  });

  const key = stepKey(step);
  const shownKey = useRef(key);

  // A step changed by an action: what had focus went with the old step (its container is keyed by
  // the step, so nothing of it is reused), or is still in it. A dialog open elsewhere keeps focus.
  useEffect(() => {
    if (shownKey.current === key) return;

    shownKey.current = key;

    const active = document.activeElement;

    if (active === null || active === document.body || container.current?.contains(active)) {
      headingRef.current?.focus();
    }
  }, [key, headingRef]);

  /** What `action` of this step is: the opener a dialog returns focus to, if it's still there. */
  const actionId = (action: string) => `${key}:${action}`;

  const returnTo = (action: string): RefObject<HTMLElement | null> => {
    const id = actionId(action);

    return {
      get current() {
        return (
          container.current?.querySelector<HTMLElement>(`[data-step-action="${id}"]`) ??
          headingRef.current
        );
      },
    };
  };

  const rate = useDialog<Opened & { round: Round; name: string }>((dialog) => (
    <RateRound
      dialog={plain(dialog)}
      round={dialog.subject.round}
      name={dialog.subject.name}
      returnFocusTo={dialog.subject.returnTo}
    />
  ));

  const addRound = useDialog<Opened>((dialog) => (
    <AddRound
      dialog={plain(dialog)}
      applicationId={application.id}
      returnFocusTo={dialog.subject.returnTo}
    />
  ));

  const jobLink = useDialog<Opened>((dialog) => (
    <JobLinkDialog
      dialog={plain(dialog)}
      application={application}
      returnFocusTo={dialog.subject.returnTo}
    />
  ));

  const describe = useDialog<Opened>((dialog) => (
    <EditJobDescription
      dialog={plain(dialog)}
      applicationId={application.id}
      text={jobDescription.data?.text ?? ''}
      returnFocusTo={dialog.subject.returnTo}
    />
  ));

  const alreadyApplied = useDialog<Opened>((dialog) => (
    <AlreadyAppliedDialog
      dialog={plain(dialog)}
      applicationId={application.id}
      returnFocusTo={dialog.subject.returnTo}
    />
  ));

  const confirm = useDialog<Opened & Unreviewed>((dialog) => (
    <ConfirmUnreviewed
      dialog={dialog}
      applicationId={application.id}
      returnFocusTo={dialog.subject.returnTo}
    />
  ));

  /** I applied: at once, unless Suggestions wait (or may), which it asks about first. */
  const applyNow = async () => {
    const count = await readPending();

    if (count === 0) changeStatus.mutate({ status: 'applied' });
    else confirm.open({ status: 'applied', count, returnTo: returnTo('submit') });
  };

  const setStatus = (status: ApplicationStatus) => changeStatus.mutate({ status });

  const roundName = (round: Round) => {
    const list = rounds.data ?? [];

    // Stryker disable next-line StringLiteral: the step's Round is one of the list's, which names every one
    return roundNames(list, t)[list.indexOf(round)] ?? '';
  };

  // Tailor with Claude opens Claude Desktop, or claude.ai in a new tab where the main pointer is
  // coarse; either click starts the wait.
  const links = claudeLinks(application, t);
  const inBrowser = hasCoarsePointer();
  const claudeLink = { href: inBrowser ? links.browser : links.app, newTab: inBrowser };

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(links.prompt);
      showSnackbar(t('nextStep.promptCopied'), 'status');
    } catch {
      // Refused (no permission, or not a secure context): the browser link still has it.
      showSnackbar(t('nextStep.copyPromptFailed'));
    }
  };

  const claudeExtras: Record<ClaudeExtra, Quiet> = {
    useBrowser: {
      label: t('nextStep.useBrowser'),
      act: claude.start,
      href: links.browser,
      newTab: true,
    },
    copyPrompt: { label: t('nextStep.copyPrompt'), act: () => void copyPrompt() },
  };

  const quietActions: Record<QuietAction, Quiet> = {
    askClaudeAgain: { label: t('nextStep.askClaudeAgain'), act: claude.start, ...claudeLink },
    tailorWithClaude: { label: t('nextStep.tailorWithClaude'), act: claude.start, ...claudeLink },
    pasteDescription: {
      label: t('nextStep.pasteDescription'),
      act: () => describe.open({ returnTo: returnTo('pasteDescription') }),
    },
    tailorYourself: {
      label: t('nextStep.tailorYourself'),
      act: () => {
        if (!tailor.isPending) tailor.mutate();
      },
    },
    submitWithoutTailoring: {
      label: t('nextStep.submitWithoutTailoring'),
      act: () => setSkippedFor(application.id),
    },
    alreadyApplied: {
      label: t('nextStep.alreadyApplied'),
      act: () => alreadyApplied.open({ returnTo: returnTo('alreadyApplied') }),
    },
    gotOffer: { label: t('nextStep.gotOffer'), act: () => setStatus('offer') },
    rejected: { label: t('nextStep.rejected'), act: () => setStatus('rejected') },
    decline: { label: t('nextStep.decline'), act: () => setStatus('withdrawn') },
  };

  const dialogs = (
    <>
      {rate.dialog}
      {addRound.dialog}
      {jobLink.dialog}
      {describe.dialog}
      {alreadyApplied.dialog}
      {confirm.dialog}
    </>
  );

  if (step === null) return dialogs;

  const main = (action: string, label: string, act: () => void, ariaLabel?: string) => (
    <Button data-step-action={actionId(action)} aria-label={ariaLabel} onClick={act}>
      {label}
    </Button>
  );

  const tailorWithClaude = (
    <ButtonAnchor
      href={claudeLink.href}
      {...(claudeLink.newTab && { target: '_blank', rel: 'noopener noreferrer' })}
      onClick={claude.start}
    >
      {t('nextStep.tailorAction')}
    </ButtonAnchor>
  );

  // Once a Claude link was clicked, the step that has one keeps the browser's (unless it was
  // already the link) and Copy prompt, right after it.
  const claudeAt = step.quiet.findIndex(
    (action) => action === 'askClaudeAgain' || action === 'tailorWithClaude',
  );

  const hasClaude = step.kind === 'tailor' || claudeAt !== -1;

  const extras: ClaudeExtra[] =
    claude.clicked && hasClaude
      ? [...(inBrowser ? [] : ['useBrowser' as const]), 'copyPrompt']
      : [];

  const quiet: (Quiet & { id: string })[] = step.quiet.map((action) => ({
    id: action,
    ...quietActions[action],
  }));

  quiet.splice(claudeAt + 1, 0, ...extras.map((extra) => ({ id: extra, ...claudeExtras[extra] })));

  return (
    <Surface as="section" aria-labelledby={headingId}>
      <div className={styles.nextStep} ref={container}>
        <h3 id={headingId}>{t('nextStep.heading')}</h3>
        <div key={key} className={styles.stepBody}>
          <StepMain
            step={step}
            application={application}
            documents={documents}
            download={resumeDownload}
            actionId={actionId}
            roundName={roundName}
            main={main}
            tailorWithClaude={tailorWithClaude}
            onApply={() => void applyNow()}
            onRate={(round) =>
              rate.open({ round, name: roundName(round), returnTo: returnTo('rate') })
            }
            onAddRound={() => addRound.open({ returnTo: returnTo('addRound') })}
            onGoToPrep={onGoToPrep}
            onAddJobLink={() => jobLink.open({ returnTo: returnTo('addJobLink') })}
            onAccept={() => setStatus('accepted')}
            focusHeading={() => headingRef.current?.focus()}
          />
          {quiet.length > 0 && (
            <div className={styles.quiet}>
              {quiet.map((action) =>
                action.href === undefined ? (
                  <Button
                    key={action.id}
                    variant="text"
                    data-step-action={actionId(action.id)}
                    onClick={action.act}
                  >
                    {action.label}
                  </Button>
                ) : (
                  <ButtonAnchor
                    key={action.id}
                    variant="text"
                    href={action.href}
                    {...(action.newTab && { target: '_blank', rel: 'noopener noreferrer' })}
                    onClick={action.act}
                  >
                    {action.label}
                  </ButtonAnchor>
                ),
              )}
            </div>
          )}
          {tailor.error && (
            <Alert tone="error">
              <StepError error={tailor.error} />
            </Alert>
          )}
        </div>
      </div>
      {/* Outside the step's keyed body, so it's said once, whichever step shows. */}
      <div role="status" className={styles.waiting}>
        {claude.waiting && <p>{t('nextStep.waiting')}</p>}
      </div>
      {dialogs}
    </Surface>
  );
}

/** An API error's text, as the errors catalog says it. */
function StepError({ error }: { readonly error: Error }) {
  const errorText = useErrorText();

  return errorText(error);
}

interface StepMainProps {
  readonly step: Step;
  readonly application: Application;
  readonly documents: Read<readonly ApplicationDocument[]>;
  /** Submit's download of the resume, which the page keeps. */
  readonly download: ResumeDownload;
  /** What `action` of this step is, as its `data-step-action` says. */
  readonly actionId: (action: string) => string;
  readonly roundName: (round: Round) => string;
  readonly main: (action: string, label: string, act: () => void, ariaLabel?: string) => ReactNode;
  /** The Tailor step's main action: the link that opens Claude. */
  readonly tailorWithClaude: ReactNode;
  readonly onApply: () => void;
  readonly onRate: (round: Round) => void;
  readonly onAddRound: () => void;
  readonly onGoToPrep: (roundId: string) => void;
  readonly onAddJobLink: () => void;
  readonly onAccept: () => void;
  /** Sends focus to the page's heading. */
  readonly focusHeading: () => void;
}

/** What the step says, and its main action. */
function StepMain(props: StepMainProps) {
  const { t } = useTranslation('applications');
  const { step, application, main, roundName } = props;

  switch (step.kind) {
    case 'loading':
      return <p>{t('common.loading')}</p>;
    case 'failed':
      return (
        <Alert tone="error">
          <StepError error={step.error} />
        </Alert>
      );
    case 'pickPersona':
      return <PickPersona application={application} />;
    case 'writeResume':
      return (
        <>
          <p>{t('nextStep.writeResume')}</p>
          <div>
            <ButtonLink
              to="/personas/$personaId/documents/$kind"
              params={{ personaId: step.personaId, kind: 'resume' }}
            >
              {t('nextStep.writeResumeAction')}
            </ButtonLink>
          </div>
        </>
      );
    case 'review': {
      // The step is Review only while the list names the resume's Fork, with Suggestions pending.
      const resume =
        props.documents.state === 'ready'
          ? props.documents.data.find(
              (document): document is ForkDocument =>
                document.kind === 'resume' && document.source === 'fork',
            )
          : undefined;

      return resume ? (
        <ForkSuggestions
          applicationId={application.id}
          document={resume}
          headingLevel={4}
          focusHeading={props.focusHeading}
        />
      ) : (
        <p>{t('common.loading')}</p>
      );
    }

    case 'submit': {
      const resume =
        props.documents.state === 'ready'
          ? props.documents.data.find((document) => document.kind === 'resume')
          : undefined;

      const source = resume && textSource(application.id, resume);

      // The step is Submit only while the list names the resume's Fork or draft.
      return source ? (
        <Submit
          application={application}
          source={source}
          download={props.download}
          appliedId={props.actionId('submit')}
          onApply={props.onApply}
        />
      ) : (
        <p>{t('common.loading')}</p>
      );
    }

    case 'connectClaude':
      return (
        <>
          <p>{t('nextStep.connectClaude')}</p>
          <div>
            <ButtonLink to="/account" hash={CONNECT_CLAUDE}>
              {t('nextStep.connectClaudeAction')}
            </ButtonLink>
          </div>
        </>
      );
    case 'addJobLink':
      return (
        <>
          <p>{t('nextStep.addJobLink')}</p>
          <div>{main('addJobLink', t('nextStep.addJobLinkAction'), props.onAddJobLink)}</div>
        </>
      );
    case 'tailor':
      return (
        <>
          <p>{t('nextStep.tailor')}</p>
          <div>{props.tailorWithClaude}</div>
        </>
      );
    case 'rate': {
      const name = roundName(step.round);

      return (
        <>
          <p>{t('nextStep.rate', { name })}</p>
          <div>
            {main(
              'rate',
              t('nextStep.rateAction'),
              () => props.onRate(step.round),
              t('nextStep.rateLabel', { name }),
            )}
          </div>
          {step.upcoming && (
            <Upcoming
              round={step.upcoming}
              name={roundName(step.upcoming)}
              onGoToPrep={props.onGoToPrep}
            />
          )}
        </>
      );
    }

    case 'prepare': {
      const name = roundName(step.round);
      const roundId = step.round.id;

      return (
        <>
          <p>{t('nextStep.prepare', { name, when: scheduleLabel(step.round, t) })}</p>
          <div>
            {main(
              'prepare',
              t('nextStep.prepareAction'),
              () => props.onGoToPrep(roundId),
              t('nextStep.prepareLabel', { name }),
            )}
          </div>
        </>
      );
    }

    case 'addRound':
      return (
        <>
          <p>{t('nextStep.addRound')}</p>
          <div>{main('addRound', t('nextStep.addRoundAction'), props.onAddRound)}</div>
        </>
      );
    case 'offer':
      return (
        <>
          <p>{t('nextStep.offer')}</p>
          <div>{main('offer', t('nextStep.offerAction'), props.onAccept)}</div>
        </>
      );
  }
}

/**
 * The Submit step: "Download resume and open posting" (with no job link, "Download resume") and "I
 * applied", beside it. The first is a link to the posting, opened in a new tab by the click itself
 * so no pop-up blocker stops it, whose click also downloads the text that will be sent
 * (`useLatestText`) as a Word file. It's a button, off, until the text and the Paper size are known,
 * and while the text is empty or failed to load; the step says why the text or the Paper size
 * failed, and why a download did. Once it was pressed, "I applied" is the filled button.
 */
function Submit({
  application,
  source,
  download,
  appliedId,
  onApply,
}: {
  readonly application: Application;
  readonly source: LatestTextSource;
  readonly download: ResumeDownload;
  /** "I applied"'s `data-step-action`, where a dialog it opened returns focus. */
  readonly appliedId: string;
  readonly onApply: () => void;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const latest = useLatestText(source);
  const preferences = usePreferences();
  const { word, pressed } = download;
  const { jobUrl } = application;
  const text = latest.state === 'ready' ? latest.text : '';
  const label = jobUrl ? t('nextStep.downloadAndOpen') : t('nextStep.download');
  const variant = pressed ? 'outlined' : 'filled';
  const start = () => download.start(text);

  const first =
    !word.ready || text === '' ? (
      <Button variant={variant} disabled>
        {label}
      </Button>
    ) : jobUrl ? (
      <ButtonAnchor
        variant={variant}
        href={jobUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={start}
      >
        {label}
      </ButtonAnchor>
    ) : (
      <Button variant={variant} onClick={start}>
        {label}
      </Button>
    );

  return (
    <>
      <p>{t('nextStep.submit')}</p>
      <div className={styles.submit}>
        {first}
        <Button
          variant={pressed ? 'filled' : 'outlined'}
          data-step-action={appliedId}
          onClick={onApply}
        >
          {t('nextStep.submitAction')}
        </Button>
      </div>
      {latest.state === 'failed' && (
        <Alert tone="error">{t('nextStep.resumeFailed', { error: errorText(latest.error) })}</Alert>
      )}
      {preferences.error && (
        <Alert tone="error">
          {t('nextStep.paperSizeFailed', { error: errorText(preferences.error) })}
        </Alert>
      )}
      {pressed && word.error && <Alert tone="error">{word.error}</Alert>}
    </>
  );
}

/** The Round still to come, below a rating step: its name, time and Prep progress, and its Prep. */
function Upcoming({
  round,
  name,
  onGoToPrep,
}: {
  readonly round: Round;
  readonly name: string;
  readonly onGoToPrep: (roundId: string) => void;
}) {
  const { t } = useTranslation('applications');
  const progress = prepProgress(round);

  return (
    <p className={styles.upcoming}>
      {progress
        ? t('nextStep.upcomingWithProgress', { name, when: scheduleLabel(round, t), ...progress })
        : t('nextStep.upcoming', { name, when: scheduleLabel(round, t) })}{' '}
      <a
        href={`#${prepSectionId(round.id)}`}
        onClick={(event) => {
          event.preventDefault();
          onGoToPrep(round.id);
        }}
      >
        {t('nextStep.goToPrep')}
      </a>
    </p>
  );
}

/**
 * No Persona yet: a picker of the active Personas, which saves the choice as the Persona field
 * does; with none active, a link to add one.
 */
function PickPersona({ application }: { readonly application: Application }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const personas = usePersonas();
  const update = useSetPersona(application);

  if (personas.isPending) return <p>{t('common.loading')}</p>;

  if (personas.isError) return <Alert tone="error">{errorText(personas.error)}</Alert>;

  const active = personas.data.filter((persona) => persona.archivedAt === null);

  if (active.length === 0) {
    return (
      <>
        <p>{t('nextStep.noActivePersona')}</p>
        <div>
          <ButtonLink to="/personas">{t('nextStep.addPersona')}</ButtonLink>
        </div>
      </>
    );
  }

  const options = personaOptions(active, null, t);

  return (
    <>
      <p>{t('nextStep.pickPersona')}</p>
      <div className={styles.picker}>
        <Select
          label={t('common.persona')}
          options={options}
          value={update.isPending ? update.variables.value : personaChoice(null)}
          onValueChange={(choice) => {
            // "None" is what the Application has already: picking it sends nothing.
            const picked = options.find(
              (option) => option.value === choice && option.value !== NO_PERSONA,
            );

            if (picked) update.mutate(picked);
          }}
        />
      </div>
      {update.error && <Alert tone="error">{errorText(update.error)}</Alert>}
    </>
  );
}
