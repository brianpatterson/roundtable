import type { SceneName } from '../design-system';

export interface SceneAt {
  readonly name: SceneName;
  /** Closer in: one Quest's map room. */
  readonly zoom: boolean;
}

/** Whether `pathname` is `section` itself or a route under it. */
const within = (pathname: string, section: string) =>
  pathname === section || pathname.startsWith(`${section}/`);

/**
 * Fantasy's Scene for each route (the step 5 looks): the map room for the Applications and, closer
 * in, for everything under one; the armory for the Personas, their Versions and the Skills; the
 * round table for the Agenda and any route not listed. The signed-out pages take the round table
 * directly.
 */
export function sceneFor(pathname: string): SceneAt {
  if (within(pathname, '/applications'))
    return { name: 'map-room', zoom: pathname !== '/applications' };

  if (['/personas', '/versions', '/skills'].some((section) => within(pathname, section)))
    return { name: 'armory', zoom: false };

  return { name: 'round-table', zoom: false };
}
