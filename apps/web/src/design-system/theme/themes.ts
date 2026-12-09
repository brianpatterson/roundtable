import { Schema } from 'effect';

/**
 * The Themes this build has (ADR-0099): the one home of "anything else is the default Theme".
 * Nothing else compares a value with a Theme name, so adding a Theme changes only these two.
 */
export const THEMES = ['fantasy', 'corporate'] as const;

export type Theme = (typeof THEMES)[number];

export const DEFAULT_THEME: Theme = 'fantasy';

const isTheme = Schema.is(Schema.Literals(THEMES));

export function isAvailableTheme(value: string | null | undefined): value is Theme {
  return isTheme(value);
}

/** The Theme `value` names, or the default for anything this build doesn't have. */
export function toTheme(value: string | null | undefined): Theme {
  return isAvailableTheme(value) ? value : DEFAULT_THEME;
}
