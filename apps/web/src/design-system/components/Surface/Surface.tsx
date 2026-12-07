import type { ReactNode } from 'react';
import styles from './Surface.module.css';

/** A page Surface's fill: `surface` is the Theme's own page fill, the others its color roles. */
export type SurfaceFill = 'surface' | 'surface-container' | 'surface-container-low';

type SurfaceLevelProps =
  | {
      /** A group draws what the `--ds-surface-group-*` tokens say (in Corporate, no box). */
      readonly level?: 'group';
      readonly fill?: never;
    }
  | {
      /** A page Surface holds a page's content, and plays its entrance. */
      readonly level: 'page';
      readonly fill?: SurfaceFill;
    };

type SurfaceElementProps =
  | {
      // ARIA forbids naming a generic `div`, so it takes no name.
      readonly as?: 'div';
      readonly 'aria-label'?: never;
      readonly 'aria-labelledby'?: never;
    }
  | {
      readonly as: 'section' | 'li' | 'article';
      readonly 'aria-label'?: string;
      readonly 'aria-labelledby'?: string;
    };

export type SurfaceProps = SurfaceLevelProps &
  SurfaceElementProps & {
    readonly id?: string;
    readonly children?: ReactNode;
  };

const FILL_CLASS: Record<SurfaceFill, string | undefined> = {
  surface: undefined,
  'surface-container': styles.surfaceContainer,
  'surface-container-low': styles.surfaceContainerLow,
};

/**
 * A container drawn from the Surface tokens, so a Theme restyles every container in one place
 * (ADR-0112, ADR-0113). It takes no className or style: what it looks like is the Theme's.
 */
export function Surface(props: SurfaceProps) {
  const { as: Element = 'div', id, children } = props;

  const className =
    props.level === 'page'
      ? // Stryker disable next-line MethodExpression: without the filter, a missing fill class only adds a trailing space, which leaves the element's class list the same
        [styles.surface, styles.page, FILL_CLASS[props.fill ?? 'surface']].filter(Boolean).join(' ')
      : `${styles.surface} ${styles.group}`;

  return (
    <Element
      className={className}
      id={id}
      aria-label={props['aria-label']}
      aria-labelledby={props['aria-labelledby']}
    >
      {children}
    </Element>
  );
}
