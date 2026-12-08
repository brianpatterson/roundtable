import { useState } from 'react';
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

/** One picture in the stack: shown once its image has loaded, so a crossfade never fades in a blank. */
interface Layer {
  readonly name: SceneName;
  readonly key: number;
  readonly shown: boolean;
}

/**
 * Only the Mode's version: with `system`, the browser picks the night version itself when the
 * system is dark, and switches it when that changes.
 */
function Picture({
  name,
  mode,
  onLoad,
}: {
  name: SceneName;
  mode: Mode;
  onLoad: (image: HTMLImageElement) => void;
}) {
  const { day, night } = SCENES[name];

  return (
    <picture>
      {mode === 'system' && <source media="(prefers-color-scheme: dark)" srcSet={night} />}
      <img
        className={styles.image}
        src={mode === 'dark' ? night : day}
        alt=""
        decoding="async"
        onLoad={(event) => onLoad(event.currentTarget)}
        onError={(event) => onLoad(event.currentTarget)}
      />
    </picture>
  );
}

/**
 * The picture a Frame lays its panels over (ADR-0112): it fills the element that holds it, which
 * must be positioned. Decorative, so hidden from screen readers. A change of Scene crossfades over
 * `--ds-motion-crossfade`: the new picture fades in over the last one shown, once it has loaded.
 * A faint candlelight flickers over it, slowly, except under reduced motion.
 */
export function Scene({ name, zoom = false }: SceneProps) {
  const { mode } = useMode();
  const [layers, setLayers] = useState<readonly Layer[]>(() => [{ name, key: 0, shown: true }]);

  // SAFETY: the state starts with one layer and every update below keeps at least one.
  const top = layers.at(-1) as Layer;

  // A new Scene goes on top of the last one shown; anything older, or still loading, is dropped.
  if (top.name !== name) {
    const under = top.shown ? top : (layers.findLast((layer) => layer.shown) ?? top);

    setLayers([under, { name, key: top.key + 1, shown: false }]);
  }

  // Once the new picture has faded in, the ones under it are hidden for good: let them go.
  const settle = (key: number) =>
    setLayers((current) => current.filter((layer) => layer.key >= key));

  const show = (key: number, image: HTMLImageElement) => {
    setLayers((current) =>
      current.map((layer) =>
        layer.key === key && !layer.shown ? { ...layer, shown: true } : layer,
      ),
    );

    // With no crossfade (reduced motion), no transition runs to end: it has already faded in.
    const element = image.closest('picture')?.parentElement;
    const fades = element && Number.parseFloat(getComputedStyle(element).transitionDuration) > 0;

    if (!fades) settle(key);
  };

  return (
    <div
      className={styles.scene}
      aria-hidden="true"
      data-scene={name}
      data-zoom={zoom || undefined}
    >
      {layers.map((layer) => (
        <div
          key={layer.key}
          className={layer.shown ? `${styles.layer} ${styles.shown}` : styles.layer}
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget) settle(layer.key);
          }}
        >
          <Picture name={layer.name} mode={mode} onLoad={(image) => show(layer.key, image)} />
        </div>
      ))}
      <div className={styles.candlelight} />
    </div>
  );
}
