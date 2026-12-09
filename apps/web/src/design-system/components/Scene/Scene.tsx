import { useRef, useState } from 'react';
import armoryDay from '../../art/fantasy/armory-day.svg';
import armoryNight from '../../art/fantasy/armory-night.svg';
import mapRoomDay from '../../art/fantasy/maproom-day.svg';
import mapRoomNight from '../../art/fantasy/maproom-night.svg';
import roundTableDay from '../../art/fantasy/wartable-day.svg';
import roundTableNight from '../../art/fantasy/wartable-night.svg';
import { useMode, type Mode } from '../../theme/ModeProvider';
import styles from './Scene.module.css';

/** Each Scene's art, a day version for the light Mode and a night one for the dark. */
const SCENES = {
  /** The round table, seen from above. */
  'round-table': { day: roundTableDay, night: roundTableNight },
  /** The map room. */
  'map-room': { day: mapRoomDay, night: mapRoomNight },
  /** The armory. */
  armory: { day: armoryDay, night: armoryNight },
} satisfies Record<string, { readonly day: string; readonly night: string }>;

export type SceneName = keyof typeof SCENES;

export interface SceneProps {
  readonly name: SceneName;
  /** Closer in: the same picture, scaled up. A change of `zoom` alone scales it, never crossfades. */
  readonly zoom?: boolean;
}

/**
 * One picture in the stack. It is shown once its image has loaded, so a crossfade never fades in
 * a blank, and settled once it has faded in: the pictures under it can go.
 */
interface Layer {
  readonly name: SceneName;
  readonly key: number;
  readonly state: 'loading' | 'fading' | 'settled';
}

/** A CSS duration token's value in milliseconds: `700ms`, `0.7s`; anything else is no time. */
function milliseconds(duration: string): number {
  const value = Number.parseFloat(duration);

  if (!Number.isFinite(value)) return 0;

  // Stryker disable next-line ArithmeticOperator,MethodExpression,StringLiteral: the only caller reads only whether the duration is zero, and a finite value is zero in seconds exactly when it is in milliseconds (short of a subnormal number no Theme's duration is)
  return duration.trim().endsWith('ms') ? value : value * 1000;
}

/**
 * Only the Mode's version: with `system`, the browser picks the night version itself when the
 * system is dark, and switches it when that changes.
 */
function Picture({ name, mode, onLoad }: { name: SceneName; mode: Mode; onLoad: () => void }) {
  const { day, night } = SCENES[name];

  return (
    <picture>
      {mode === 'system' && <source media="(prefers-color-scheme: dark)" srcSet={night} />}
      <img
        className={styles.image}
        src={mode === 'dark' ? night : day}
        alt=""
        decoding="async"
        onLoad={onLoad}
        onError={onLoad}
      />
    </picture>
  );
}

/**
 * The picture a Frame lays its panels over (ADR-0112): it fills the element that holds it, which
 * must be positioned. Decorative, so hidden from screen readers. A change of Scene crossfades over
 * `--ds-motion-crossfade`: the new picture fades in over the ones before it, once it has loaded.
 * A faint candlelight flickers over it, slowly, except under reduced motion.
 */
export function Scene({ name, zoom = false }: SceneProps) {
  const { mode } = useMode();
  const scene = useRef<HTMLDivElement>(null);

  const [layers, setLayers] = useState<readonly Layer[]>(() => [
    // Stryker disable next-line StringLiteral: any state but loading shows the picture and waits for no transition, and the base below is 0 with or without a settled layer
    { name, key: 0, state: 'settled' },
  ]);

  // SAFETY: the state starts with one layer and every update below keeps the last settled one.
  const top = layers.at(-1) as Layer;

  // A new Scene goes on top. Everything from the last settled picture up stays under it, pictures
  // still fading in included, so a change mid-crossfade never shows the bare frame; a picture
  // that never loaded is dropped.
  if (top.name !== name) {
    const loaded = layers.filter((layer) => layer.state !== 'loading');

    // Stryker disable next-line MethodExpression: settling a picture drops the ones under it, so the one settled picture is always the first and findLastIndex is 0 or -1
    const base = Math.max(
      0,
      // Stryker disable next-line ArrowFunction,StringLiteral: a settled picture is only ever the first, so finding none gives the same base of 0
      loaded.findLastIndex((layer) => layer.state === 'settled'),
    );

    // Stryker disable next-line MethodExpression: base is always 0, since the one settled picture is always the first
    setLayers([...loaded.slice(base), { name, key: top.key + 1, state: 'loading' }]);
  }

  // Once a picture has faded in, the ones under it are hidden for good: let them go.
  // Stryker disable StringLiteral: any state but loading shows the picture and waits for no transition, and the base a new Scene keeps is 0 with or without a settled layer
  const settle = (key: number) =>
    setLayers((current) =>
      current
        .filter((layer) => layer.key >= key)
        .map((layer) => (layer.key === key ? { ...layer, state: 'settled' } : layer)),
    );

  // Stryker restore StringLiteral
  // With no crossfade (reduced motion, or a Theme without one) no transition runs, and no
  // transitionend would come: the picture has faded in as soon as it shows.
  const show = (key: number) => {
    const crossfade = scene.current
      ? milliseconds(getComputedStyle(scene.current).getPropertyValue('--ds-motion-crossfade'))
      : 0;

    if (crossfade === 0) {
      settle(key);

      return;
    }

    setLayers((current) =>
      current.map((layer) =>
        layer.key === key && layer.state === 'loading' ? { ...layer, state: 'fading' } : layer,
      ),
    );
  };

  return (
    <div
      ref={scene}
      className={styles.scene}
      aria-hidden="true"
      data-scene={name}
      data-zoom={zoom || undefined}
    >
      {layers.map((layer) => (
        <div
          key={layer.key}
          className={layer.state === 'loading' ? styles.layer : `${styles.layer} ${styles.shown}`}
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget && layer.state === 'fading') settle(layer.key);
          }}
        >
          <Picture name={layer.name} mode={mode} onLoad={() => show(layer.key)} />
        </div>
      ))}
      <div className={styles.candlelight} />
    </div>
  );
}
