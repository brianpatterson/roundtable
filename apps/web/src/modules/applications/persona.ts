import type { Application, Persona } from '@roundtable/contract';
import type { TFunction } from 'i18next';

// What the new-application form and the application page share for picking an Application's
// Persona (GLOSSARY.md): its options and what the API is sent. Personas come from `usePersonas()`.

/** The Persona picker's value for "None": never a Persona's id, which is a UUID. */
export const NO_PERSONA = 'none';

/** A Persona's name as an Application shows it, marked when it's archived. */
const personaLabel = (persona: Persona, t: TFunction<'applications'>) =>
  persona.archivedAt === null ? persona.name : t('persona.archived', { name: persona.name });

/**
 * The Persona picker's options: "None", then the active Personas in the order `usePersonas()`
 * gives them (by name). `keep` is the Persona an Application already has, which stays selectable
 * if it's archived; null for a new Application.
 */
export const personaOptions = (
  personas: readonly Persona[],
  keep: string | null,
  t: TFunction<'applications'>,
) => [
  { value: NO_PERSONA, label: t('persona.none') },
  ...personas.flatMap((persona) =>
    persona.archivedAt === null || persona.id === keep
      ? [{ value: persona.id, label: personaLabel(persona, t) }]
      : [],
  ),
];

/** The picker's value for an Application's `personaId`. */
export const personaChoice = (personaId: string | null) => personaId ?? NO_PERSONA;

/** What the API is sent for a picked option: a Persona's id, or null for "None". */
export const personaIdOf = (choice: string) => (choice === NO_PERSONA ? null : choice);

/** When an Application was last started or sent: the later of `createdAt` and `appliedAt`. */
const lastTouched = (application: Application) =>
  Math.max(application.createdAt.getTime(), application.appliedAt?.getTime() ?? 0);

/**
 * The Persona a new Application starts with: the one on the Application started or sent last
 * among those whose Persona is active, whatever their status; else the only active Persona; else
 * none (null).
 */
export function defaultPersonaId(
  applications: readonly Application[],
  personas: readonly Persona[],
): string | null {
  const active = personas.filter((persona) => persona.archivedAt === null);
  const activeIds = new Set(active.map((persona) => persona.id));
  let latest: Application | undefined;

  for (const application of applications) {
    if (application.personaId === null || !activeIds.has(application.personaId)) continue;

    if (latest === undefined || lastTouched(application) > lastTouched(latest)) {
      latest = application;
    }
  }

  if (latest !== undefined) return latest.personaId;

  return active.length === 1 ? (active[0]?.id ?? null) : null;
}
