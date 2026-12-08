import type { ComponentType, ReactNode } from 'react';
import type { Theme } from '../../design-system';
import { CorporateFrame } from './CorporateFrame';
import { CorporateSignedOutFrame } from './CorporateSignedOutFrame';
import type { FrameProps } from './types';

export { AccountMenuItems } from './AccountMenu';

// Fantasy's Frames, which no Theme names until Fantasy is one (UX rework step 5, piece 5a).
export { FantasyFrame } from './FantasyFrame';

export { FantasySignedOutFrame } from './FantasySignedOutFrame';

export { useNavigation } from './navigation';

export type { AccountPart, FrameProps, NavigationEntry, NewApplicationPart } from './types';

/** Each Theme's signed-in Frame (ADR-0112): the signed-in shell renders the current Theme's. */
export const FRAMES: Record<Theme, ComponentType<FrameProps>> = {
  corporate: CorporateFrame,
};

/**
 * Each Theme's signed-out Frame (ADR-0112): `App` passes the current Theme's to `AuthGate`, around
 * the sign-in and password-reset pages and the loading state.
 */
export const SIGNED_OUT_FRAMES: Record<Theme, ComponentType<{ children: ReactNode }>> = {
  corporate: CorporateSignedOutFrame,
};
