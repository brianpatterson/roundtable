import type { LucideIcon } from 'lucide-react';
import { Briefcase, Castle } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import type { Theme } from '../../design-system';
// Straight from each file, not `frames/index.ts`: the account menu, which that index exports,
// reads the icons here.
import { CorporateFrame } from '../frames/CorporateFrame';
import { CorporateSignedOutFrame } from '../frames/CorporateSignedOutFrame';
import { FantasyFrame } from '../frames/FantasyFrame';
import { FantasySignedOutFrame } from '../frames/FantasySignedOutFrame';
import type { FrameProps } from '../frames/types';
import { FANTASY_LANGUAGE, type Language } from '../i18n';

/**
 * What a Theme is in the shell (ADR-0112): its Frames and the language its words are in. Its
 * tokens and art are the design system's, under `data-theme`; its name, as the account menu shows
 * it, is the shell catalog's `theme.<name>`, typed per Theme like this record.
 */
export interface Look {
  /** Lays out the signed-in app. */
  readonly Frame: ComponentType<FrameProps>;
  /** Lays out what's shown before there's a session: sign-in, password reset, loading. */
  readonly SignedOutFrame: ComponentType<{ readonly children: ReactNode }>;
  /** The catalog variant its words are in (ADR-0100). */
  readonly language: Language;
  /** Its icon in the account menu's Theme choice. */
  readonly icon: LucideIcon;
}

/** Every Theme's Look: a new Theme fails `tsc` until it has one. */
export const LOOKS: Record<Theme, Look> = {
  fantasy: {
    Frame: FantasyFrame,
    SignedOutFrame: FantasySignedOutFrame,
    language: FANTASY_LANGUAGE,
    icon: Castle,
  },
  corporate: {
    Frame: CorporateFrame,
    SignedOutFrame: CorporateSignedOutFrame,
    language: 'en',
    icon: Briefcase,
  },
};
