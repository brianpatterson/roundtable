import { Schema } from 'effect';

/**
 * The history state the New persona dialog opens a Persona's page with when it based the Persona on
 * Archetypes: the page then asks about the names left to settle, once, and clears it, so Back or a
 * reload shows only its notice.
 */
export const askAboutNames = { askAboutNames: true } as const;

/** Whether a page's history state is `askAboutNames`. */
export const asksAboutNames = Schema.is(Schema.Struct({ askAboutNames: Schema.Literal(true) }));
