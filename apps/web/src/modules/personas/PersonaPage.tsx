import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DOCUMENT_KINDS,
  MAX_PERSONA_NAME,
  MAX_PERSONA_SKILLS,
  isPersonaId,
  type Persona,
  type Skill,
} from '@roundtable/contract';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  Link,
  PageHeader,
  TextField,
  useSnackbar,
} from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { useDocumentNames } from './documents';
import { personaNameProblem } from './names';
import styles from './Personas.module.css';
import { personaListQueryKey, usePersonas, useSkills } from './queries';
import { useSkillLibraryDialog } from './SkillLibraryDialog';

function BackLink() {
  const { t } = useTranslation('personas');

  // Exact, or the router would mark it as the current page on every page below /personas.
  return (
    <Link to="/personas" activeOptions={{ exact: true }}>
      {t('common.backToPersonas')}
    </Link>
  );
}

/**
 * A Persona's own page: its name, Rename and Archive (or Restore), and its Skills as checkboxes.
 * The shell passes the id from the URL. The Persona is found in `usePersonas()`: there's no
 * `GET /api/personas/:id`. A malformed id, a missing one and another user's all show "not found".
 */
export function PersonaPage({ personaId }: { readonly personaId: string }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const personas = usePersonas();
  const persona = personas.data?.find((p) => p.id === personaId);
  const headingId = useId();

  if (!isPersonaId(personaId) || (personas.data && !persona)) {
    return (
      <section className={styles.page} aria-labelledby={headingId}>
        <PageHeader headingId={headingId} title={t('personaPage.notFound')} back={<BackLink />} />
        <p>{t('common.personaElsewhere')}</p>
      </section>
    );
  }

  // Until the list has loaded, the name isn't known: the page is headed by what it is.
  if (personas.isError || !persona) {
    return (
      <section className={styles.page} aria-labelledby={headingId}>
        <PageHeader headingId={headingId} title={t('personaPage.kind')} back={<BackLink />} />
        {personas.isError ? (
          <Alert tone="error">{errorText(personas.error)}</Alert>
        ) : (
          <p>{t('common.loading')}</p>
        )}
      </section>
    );
  }

  return <PersonaDetails persona={persona} />;
}

function PersonaDetails({ persona }: { readonly persona: Persona }) {
  const { t } = useTranslation('personas');
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const headingId = useId();
  const archived = persona.archivedAt !== null;
  const refresh = () => queryClient.invalidateQueries({ queryKey: personaListQueryKey });

  // The heading takes focus whenever another Persona shows, so a user who arrives (from the New
  // persona dialog, whose opener is gone, or a link) starts here. Archive, Restore, Rename and a
  // ticked Skill refetch the same Persona, so they leave focus where the user put it.
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // Stryker disable next-line OptionalChaining: the heading always renders, so the ref is set when the effect runs
    heading.current?.focus();
  }, [persona.id]);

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

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={persona.name}
        back={<BackLink />}
        headingRef={heading}
      />
      {archived && <p>{t('personaPage.archivedNotice')}</p>}
      <div className={styles.actions}>
        <Button variant="outlined" onClick={() => renamer.open(persona)}>
          {t('common.rename')}
        </Button>
        {/* Not disabled while the request runs: a disabled button loses focus, and the browser
            would drop it before it could move to Restore (or Archive). A second press waits. */}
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
      <PersonaSkills persona={persona} />
      {renamer.dialog}
    </section>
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

/**
 * The Persona's Skills: every active Skill in the library, by name, ticked when the Persona has
 * it, and any archived Skill it has, marked so. Ticking adds a Skill and unticking removes it; the
 * box shows the change at once, and a failure puts it back and shows why in a snackbar. The Skill
 * library button beside the heading opens the library, whose new Skills show here as they're added.
 */
function PersonaSkills({ persona }: { readonly persona: Persona }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const skills = useSkills();
  const library = useSkillLibraryDialog();
  const headingId = useId();
  // The changes sent and not yet answered: each Skill's id, and whether it's being ticked.
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(new Map());

  const settle = (skillId: string) =>
    setPending((changes) => new Map([...changes].filter(([id]) => id !== skillId)));

  const toggle = useMutation({
    mutationFn: ({ skill, checked }: { skill: Skill; checked: boolean }) =>
      checked
        ? api.addPersonaSkill(persona.id, skill.id)
        : api.removePersonaSkill(persona.id, skill.id),
    onSuccess: async (_updated, { skill }) => {
      // The box keeps its new state until the list it's read from has it too.
      await queryClient.invalidateQueries({ queryKey: personaListQueryKey });
      settle(skill.id);
    },
    onError: (_error, { skill }) => settle(skill.id),
    meta: { errorSnackbar: true },
  });

  const has = (skillId: string) => pending.get(skillId) ?? persona.skillIds.includes(skillId);

  const onCheckedChange = (skill: Skill, checked: boolean) => {
    // One change at a time per Skill: a second would race the first's answer.
    if (pending.has(skill.id)) return;

    setPending((changes) => new Map([...changes, [skill.id, checked]]));
    toggle.mutate({ skill, checked });
  };

  // Every active Skill, and the archived ones the Persona has, in the library's order.
  const listed =
    skills.data?.filter(
      (skill) => skill.archivedAt === null || persona.skillIds.includes(skill.id),
    ) ?? [];

  // Stryker disable next-line BooleanLiteral: anyActive is read only once skills.data is set, so the fallback never shows
  const anyActive = skills.data?.some((skill) => skill.archivedAt === null) ?? false;
  const full = listed.filter((skill) => has(skill.id)).length >= MAX_PERSONA_SKILLS;

  return (
    <section className={styles.skills} aria-labelledby={headingId}>
      <div className={styles.skillsHeader}>
        <h3 id={headingId}>{t('personaPage.skills')}</h3>
        <Button variant="text" onClick={library.open}>
          {t('common.skillLibrary')}
        </Button>
      </div>
      {skills.isPending && <p>{t('common.loading')}</p>}
      {skills.isError && <Alert tone="error">{errorText(skills.error)}</Alert>}
      {skills.data && !anyActive && <p>{t('personaPage.noSkills')}</p>}
      {full && <p>{t('personaPage.full', { count: MAX_PERSONA_SKILLS })}</p>}
      {listed.length > 0 && (
        <div role="group" aria-labelledby={headingId} className={styles.checkboxes}>
          {listed.map((skill) => {
            const checked = has(skill.id);

            return (
              <Checkbox
                key={skill.id}
                label={
                  skill.archivedAt === null
                    ? skill.name
                    : t('personaPage.archivedSkill', { name: skill.name })
                }
                checked={checked}
                disabled={full && !checked}
                onCheckedChange={(next) => onCheckedChange(skill, next)}
              />
            );
          })}
        </div>
      )}
      {library.dialog}
    </section>
  );
}
