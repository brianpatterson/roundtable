import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { DOCUMENT_KINDS, MAX_PERSONA_NAME, isPersonaId, type Persona } from '@roundtable/contract';
import { Alert, Button, Dialog, Link, Page, TextField, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { useLocation, useNavigate } from '../../shared/navigate';
import { asksAboutNames } from './askAboutNames';
import { BackToPersonas } from './backLinks';
import { useDocumentNames } from './documents';
import { controlAfter, useFocusThatStays } from './focus';
import { LosesOwnItemsDialog, type LosesOwnItemsSubject } from './LosesOwnItemsDialog';
import { MatchNamesDialog } from './MatchNamesDialog';
import { namesToSettle, type NameToSettle } from './namesToSettle';
import { personaNameProblem } from './names';
import { PersonaArchetypes } from './PersonaArchetypes';
import styles from './Personas.module.css';
import { PersonaSkills } from './PersonaSkills';
import { personaListQueryKey, usePersonas, useSkills, useSkillTree } from './queries';

/**
 * A Persona's own page: its name, Rename and Archive (or Restore), its Documents, the Archetypes
 * it's based on, and its Skills (`PersonaSkills`), with a notice while names are left to settle.
 * The shell passes the id from the URL. The Persona is found in `usePersonas()`: there's no
 * `GET /api/personas/:id`. A malformed id, a missing one and another user's all show "not found".
 */
export function PersonaPage({ personaId }: { readonly personaId: string }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const personas = usePersonas();
  const persona = personas.data?.find((p) => p.id === personaId);

  if (!isPersonaId(personaId) || (personas.data && !persona)) {
    return (
      <Page title={t('personaPage.notFound')} back={<BackToPersonas />}>
        <p>{t('common.personaElsewhere')}</p>
      </Page>
    );
  }

  // Until the list has loaded, the name isn't known: the page is headed by what it is.
  if (personas.isError || !persona) {
    return (
      <Page title={t('personaPage.kind')} back={<BackToPersonas />}>
        {personas.isError ? (
          <Alert tone="error">{errorText(personas.error)}</Alert>
        ) : (
          <p>{t('common.loading')}</p>
        )}
      </Page>
    );
  }

  return <PersonaDetails persona={persona} />;
}

function PersonaDetails({ persona }: { readonly persona: Persona }) {
  const { t } = useTranslation('personas');
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const archived = persona.archivedAt !== null;
  const refresh = () => queryClient.invalidateQueries({ queryKey: personaListQueryKey });

  // Archive and Restore swap one button for the other, so focus moves to the new one once the
  // page has changed. Counts the moves asked for; each new one runs the effect once.
  const archiveButtonRef = useRef<HTMLButtonElement>(null);
  const [focusMoves, setFocusMoves] = useState(0);

  useEffect(() => {
    // Stryker disable next-line OptionalChaining: the button always renders, so the ref is set when the effect runs
    if (focusMoves > 0) archiveButtonRef.current?.focus();
  }, [focusMoves]);

  const setArchived = useMutation({
    mutationFn: (archive: boolean) => api.updatePersona(persona.id, { archived: archive }),
    onSuccess: async (updated, archive) => {
      await refresh();
      setFocusMoves((moves) => moves + 1);
      showSnackbar(
        t(archive ? 'common.archivedName' : 'common.restoredName', { name: updated.name }),
        'status',
      );
    },
    meta: { errorSnackbar: true },
  });

  const renamer = useDialog<Persona>((dialog) => <RenamePersona dialog={dialog} />);

  const loss = useDialog<LosesOwnItemsSubject>((dialog) => <LosesOwnItemsDialog dialog={dialog} />);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const focus = useFocusThatStays(contentRef, headingRef);

  // The heading takes focus whenever another Persona shows, so a user who arrives (from the New
  // persona dialog, whose opener is gone, or a link) starts here. Archive, Restore, Rename and a
  // ticked Skill refetch the same Persona, so they leave focus where the user put it.
  return (
    <Page
      title={persona.name}
      back={<BackToPersonas />}
      focusKey={persona.id}
      headingRef={headingRef}
    >
      <div ref={contentRef} className={styles.content}>
        {archived && <p>{t('personaPage.archivedNotice')}</p>}
        <NamesToSettle persona={persona} heading={headingRef} content={contentRef}>
          {(onBased) => (
            <>
              <div className={styles.actions}>
                <Button variant="outlined" onClick={() => renamer.open(persona)}>
                  {t('common.rename')}
                </Button>
                {/* Not disabled while the request runs: a disabled button loses focus, and the
                    browser would drop it before it could move to Restore (or Archive). A second
                    press waits. */}
                <Button
                  ref={archiveButtonRef}
                  variant="outlined"
                  onClick={() => {
                    if (!setArchived.isPending) setArchived.mutate(!archived);
                  }}
                >
                  {archived ? t('common.restore') : t('common.archive')}
                </Button>
              </div>
              <PersonaDocuments persona={persona} />
              <PersonaArchetypes
                persona={persona}
                confirmLoss={loss.open}
                focus={focus}
                onBased={onBased}
              />
              <PersonaSkills persona={persona} confirmLoss={loss.open} focus={focus} />
            </>
          )}
        </NamesToSettle>
      </div>
      {renamer.dialog}
      {loss.dialog}
    </Page>
  );
}

/**
 * The names left to settle on the Persona (`namesToSettle`): a notice that says how many, with a
 * button that asks about them, and the dialog that asks, one at a time. It asks by itself after a
 * save that bases the Persona on an Archetype (`children` gets the function to call then), and
 * once when the page opens with `askAboutNames` in its history state, which it then clears.
 */
function NamesToSettle({
  persona,
  heading,
  content,
  children,
}: {
  readonly persona: Persona;
  readonly heading: RefObject<HTMLHeadingElement | null>;
  readonly content: RefObject<HTMLDivElement | null>;
  readonly children: (onBased: () => void) => ReactNode;
}) {
  const { t } = useTranslation('personas');
  const navigate = useNavigate();
  const signalled = useLocation({ select: (location) => asksAboutNames(location.state) });
  const tree = useSkillTree();
  const skills = useSkills();
  const loaded = tree.data !== undefined && skills.data !== undefined;
  const pairs = tree.data && skills.data ? namesToSettle(tree.data, skills.data, persona) : [];
  const first = pairs.at(0);
  const [asking, setAsking] = useState(false);
  // The pair the dialog last asked about, which it keeps showing while it closes.
  const [shown, setShown] = useState(first);
  const noticeRef = useRef<HTMLDivElement>(null);
  // Where focus goes when the dialog opened from the notice closes with nothing left to settle.
  const afterNotice = useRef<HTMLElement | null>(null);
  const [fromNotice, setFromNotice] = useState(false);

  const pairKey = (pair: NameToSettle | undefined) =>
    pair && `${pair.mine.id} ${pair.mine.name} ${pair.inherited.id}`;

  // Another pair comes first: it's the one shown from now on (set while rendering, as React
  // advises for state that follows a prop).
  if (first && pairKey(first) !== pairKey(shown)) setShown(first);

  /** Asks about the names left, by itself: the dialog then gives focus back to what had it. */
  const ask = () => {
    setFromNotice(false);
    setAsking(true);
  };

  // Asked once per signal (set while rendering, as React advises): the signal is cleared as it's
  // used, so Back or a reload shows only the notice.
  const [usedSignal, setUsedSignal] = useState(false);

  if (signalled !== usedSignal) {
    setUsedSignal(signalled);

    if (signalled) ask();
  }

  // Nothing (more) to ask about: it stops asking, so a name that comes up later shows only the notice.
  if (asking && loaded && pairs.length === 0) setAsking(false);

  useEffect(() => {
    if (!signalled) return;

    void navigate({
      to: '/personas/$personaId',
      params: { personaId: persona.id },
      replace: true,
      resetScroll: false,
      state: {},
    });
  }, [signalled, navigate, persona.id]);

  const openFromNotice = () => {
    const notice = noticeRef.current;
    const within = content.current;

    afterNotice.current = (notice && within && controlAfter(notice, within)) ?? heading.current;
    setFromNotice(true);
    setAsking(true);
  };

  // `fromNotice` stays as it was: the dialog reads where to return focus as it closes.
  const close = () => setAsking(false);

  return (
    <>
      {pairs.length > 0 && (
        <div ref={noticeRef} className={styles.notice}>
          <p>{t('personaPage.namesToSettle', { count: pairs.length })}</p>
          <Button variant="outlined" onClick={openFromNotice}>
            {t('personaPage.settleNames')}
          </Button>
        </div>
      )}
      {children(ask)}
      {shown && (
        <MatchNamesDialog
          open={asking && first !== undefined}
          pair={first ?? shown}
          onClose={close}
          returnFocusTo={fromNotice && pairs.length === 0 ? afterNotice : undefined}
        />
      )}
    </>
  );
}

/** Renames the Persona, opened on its name, and says so once saved. */
function RenamePersona({ dialog }: { readonly dialog: DialogState<Persona> }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const persona = dialog.subject;
  const [newName, setNewName] = useState(persona.name);
  const [problem, setProblem] = useState<string>();

  const rename = useDialogMutation(dialog, {
    mutationFn: (name: string) => api.updatePersona(persona.id, { name }),
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: personaListQueryKey });
      showSnackbar(t('personaPage.renamedTo', { name: updated.name }), 'status');
    },
  });

  const save = () => {
    const why = personaNameProblem(newName, t);

    setProblem(why);

    // Stryker disable next-line MethodExpression: the typed client trims the name as it encodes it
    if (!why) rename.mutate(newName.trim());
  };

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('common.renameName', { name: persona.name })}
      description={t('personaPage.renameDescription')}
      pending={rename.isPending}
      actions={
        <>
          <Button variant="text" disabled={rename.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={rename.isPending} onClick={save}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <TextField
        label={t('common.name')}
        value={newName}
        onChange={(e) => {
          setNewName(e.target.value);
          setProblem(undefined);
          rename.reset();
        }}
        maxLength={MAX_PERSONA_NAME}
        required
        error={problem ?? (rename.error ? errorText(rename.error) : undefined)}
      />
    </Dialog>
  );
}

/** Links to the Persona's Documents, each to its own page, archived Personas' included. */
function PersonaDocuments({ persona }: { readonly persona: Persona }) {
  const { t } = useTranslation('personas');
  const names = useDocumentNames();
  const headingId = useId();

  return (
    <section className={styles.skills} aria-labelledby={headingId}>
      <h3 id={headingId}>{t('personaPage.documents')}</h3>
      <ul className={styles.documents} aria-labelledby={headingId}>
        {DOCUMENT_KINDS.map((kind) => (
          <li key={kind}>
            <Link
              to="/personas/$personaId/documents/$kind"
              params={{ personaId: persona.id, kind }}
            >
              {names.kind(kind)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
