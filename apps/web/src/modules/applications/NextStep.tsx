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
import { CONNECT_CLAUDE, useConnectedApps } from '../identity';
import { usePersonas } from '../personas';
import { AlreadyAppliedDialog } from './AlreadyAppliedDialog';
import { describes, useTailor } from './ApplicationDocuments';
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
import { goToPrep, prepSectionId } from './RoundPrep';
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
 */
export function NextStep({
  application,
  headingRef,
  claude,
}: {
  readonly application: Application;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly claude: ClaudeWait;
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
            roundName={roundName}
            main={main}
            tailorWithClaude={tailorWithClaude}
            onApply={() => void applyNow()}
            onRate={(round) =>
              rate.open({ round, name: roundName(round), returnTo: returnTo('rate') })
            }
            onAddRound={() => addRound.open({ returnTo: returnTo('addRound') })}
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
  readonly roundName: (round: Round) => string;
  readonly main: (action: string, label: string, act: () => void, ariaLabel?: string) => ReactNode;
  /** The Tailor step's main action: the link that opens Claude. */
  readonly tailorWithClaude: ReactNode;
  readonly onApply: () => void;
  readonly onRate: (round: Round) => void;
  readonly onAddRound: () => void;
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

    case 'submit':
      return (
        <>
          <p>{t('nextStep.submit')}</p>
          <div>{main('submit', t('nextStep.submitAction'), props.onApply)}</div>
        </>
      );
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
          {step.upcoming && <Upcoming round={step.upcoming} name={roundName(step.upcoming)} />}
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
              () => goToPrep(roundId),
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

/** The Round still to come, below a rating step: its name, time and Prep progress, and its Prep. */
function Upcoming({ round, name }: { readonly round: Round; readonly name: string }) {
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
          goToPrep(round.id);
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
