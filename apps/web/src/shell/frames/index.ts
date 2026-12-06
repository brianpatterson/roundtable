import type { ComponentType } from 'react';
import type { Theme } from '../../design-system';
import { CorporateFrame } from './CorporateFrame';
import type { FrameProps } from './types';

export type { FrameProps } from './types';

/** Each Theme's signed-in Frame (ADR-0112): the signed-in shell renders the current Theme's. */
export const FRAMES: Record<Theme, ComponentType<FrameProps>> = {
  corporate: CorporateFrame,
};
