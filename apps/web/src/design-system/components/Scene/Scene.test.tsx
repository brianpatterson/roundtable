import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ModeProvider, type Mode } from '../../theme/ModeProvider';
import sceneCss from './Scene.module.css?raw';
import { Scene, type SceneName } from './Scene';

afterEach(() => window.localStorage.clear());

const renderScene = (mode: Mode, name: SceneName = 'map-room', zoom?: boolean) => {
  window.localStorage.setItem('roundtable.mode', mode);

  return render(
    <ModeProvider>
      <Scene name={name} zoom={zoom} />
    </ModeProvider>,
  );
};

const scene = (container: HTMLElement) => container.querySelector('[data-scene]');
const images = (container: HTMLElement) => Array.from(container.querySelectorAll('img'));
const sources = (container: HTMLElement) => Array.from(container.querySelectorAll('source'));

const srcs = (container: HTMLElement) =>
  images(container).map((image) => image.getAttribute('src'));

/** jsdom reads no stylesheet: sets the crossfade a Theme would on the Scene itself. */
const withCrossfade = (container: HTMLElement) =>
  container
    .querySelector<HTMLElement>('[data-scene]')
    ?.style.setProperty('--ds-motion-crossfade', '700ms');

const showScene = (name: SceneName) => (
  <ModeProvider>
    <Scene name={name} />
  </ModeProvider>
);

/** The layer around the picture whose src names `art`. */
const layerOf = (container: HTMLElement, art: string) =>
  images(container)
    .find((image) => image.getAttribute('src')?.includes(art))
    ?.closest('picture')?.parentElement ?? null;

const load = (container: HTMLElement, art: string) =>
  act(() => {
    const image = images(container).find((each) => each.getAttribute('src')?.includes(art));

    if (image) fireEvent.load(image);
  });

const fadeEnds = (container: HTMLElement, art: string) =>
  act(() => {
    const layer = layerOf(container, art);

    if (layer) fireEvent.transitionEnd(layer);
  });

describe('Scene', () => {
  it('is decorative: hidden from screen readers, its picture with an empty alt', () => {
    const { container } = renderScene('light');

    expect(scene(container)?.getAttribute('aria-hidden')).toBe('true');
    expect(images(container).map((image) => image.getAttribute('alt'))).toEqual(['']);
  });

  it('loads only the day version in the light Mode', () => {
    const { container } = renderScene('light');

    expect(images(container).map((image) => image.getAttribute('src'))).toEqual([
      expect.stringContaining('maproom-day'),
    ]);
    expect(sources(container)).toEqual([]);
  });

  it('loads only the night version in the dark Mode', () => {
    const { container } = renderScene('dark', 'armory');

    expect(images(container).map((image) => image.getAttribute('src'))).toEqual([
      expect.stringContaining('armory-night'),
    ]);
    expect(sources(container)).toEqual([]);
  });

  it('lets the browser pick the night version when the system is dark, with Mode system', () => {
    const { container } = renderScene('system', 'round-table');

    expect(
      sources(container).map((source) => [source.media, source.getAttribute('srcset')]),
    ).toEqual([['(prefers-color-scheme: dark)', expect.stringContaining('wartable-night')]]);
    expect(images(container).map((image) => image.getAttribute('src'))).toEqual([
      expect.stringContaining('wartable-day'),
    ]);
  });

  it('fades a new Scene in over the last one once it has loaded, then lets the last one go', () => {
    const { container, rerender } = renderScene('light', 'round-table');

    rerender(
      <ModeProvider>
        <Scene name="armory" />
      </ModeProvider>,
    );

    const [under, over] = images(container);

    expect([under, over].map((image) => image?.getAttribute('src'))).toEqual([
      expect.stringContaining('wartable-day'),
      expect.stringContaining('armory-day'),
    ]);

    const layer = over?.closest('picture')?.parentElement;

    expect(layer?.className).not.toMatch(/shown/);

    // jsdom has no stylesheet: give the Scene the crossfade a Theme would.
    withCrossfade(container);

    act(() => {
      if (over) fireEvent.load(over);
    });
    expect(layer?.className).toMatch(/shown/);

    act(() => {
      if (layer) fireEvent.transitionEnd(layer);
    });
    expect(images(container).map((image) => image.getAttribute('src'))).toEqual([
      expect.stringContaining('armory-day'),
    ]);
  });

  it('lets the last Scene go as soon as the new one loads when there is no crossfade', () => {
    const { container, rerender } = renderScene('light', 'round-table');

    rerender(
      <ModeProvider>
        <Scene name="armory" />
      </ModeProvider>,
    );

    act(() => {
      const over = images(container)[1];

      if (over) fireEvent.load(over);
    });

    expect(images(container).map((image) => image.getAttribute('src'))).toEqual([
      expect.stringContaining('armory-day'),
    ]);
    expect(layerOf(container, 'armory-day')?.className).toMatch(/shown/);
  });

  it('reads a crossfade given in seconds, and waits for it to end', () => {
    const { container, rerender } = renderScene('light', 'round-table');

    container
      .querySelector<HTMLElement>('[data-scene]')
      ?.style.setProperty('--ds-motion-crossfade', '0.7s');
    rerender(showScene('armory'));
    load(container, 'armory-day');

    expect(srcs(container)).toEqual([
      expect.stringContaining('wartable-day'),
      expect.stringContaining('armory-day'),
    ]);
    expect(layerOf(container, 'armory-day')?.className).toMatch(/shown/);

    fadeEnds(container, 'armory-day');
    expect(srcs(container)).toEqual([expect.stringContaining('armory-day')]);
  });

  it('keeps a new Scene hidden when the picture under it finishes loading late', () => {
    const { container, rerender } = renderScene('light', 'round-table');

    withCrossfade(container);
    rerender(showScene('armory'));
    load(container, 'wartable-day');

    expect(layerOf(container, 'armory-day')?.className).not.toMatch(/shown/);
    expect(srcs(container)).toEqual([
      expect.stringContaining('wartable-day'),
      expect.stringContaining('armory-day'),
    ]);
  });

  it('ignores a transition that ends before the new picture has loaded', () => {
    const { container, rerender } = renderScene('light', 'round-table');

    withCrossfade(container);
    rerender(showScene('armory'));
    fadeEnds(container, 'armory-day');

    expect(layerOf(container, 'armory-day')?.className).not.toMatch(/shown/);
    expect(srcs(container)).toEqual([
      expect.stringContaining('wartable-day'),
      expect.stringContaining('armory-day'),
    ]);
  });

  it("ignores a transition of the picture itself, waiting for its layer's crossfade", () => {
    const { container, rerender } = renderScene('light', 'round-table');

    withCrossfade(container);
    rerender(showScene('armory'));
    load(container, 'armory-day');

    // The picture's own zoom transition ends, and its transitionend bubbles up to the layer.
    act(() => {
      const image = images(container).find((each) => each.getAttribute('src')?.includes('armory'));

      if (image) fireEvent.transitionEnd(image);
    });
    expect(srcs(container)).toEqual([
      expect.stringContaining('wartable-day'),
      expect.stringContaining('armory-day'),
    ]);

    fadeEnds(container, 'armory-day');
    expect(srcs(container)).toEqual([expect.stringContaining('armory-day')]);
  });

  it('keeps a Scene asked for mid-crossfade hidden until it loads, when the one under it settles', () => {
    const { container, rerender } = renderScene('light', 'round-table');

    withCrossfade(container);
    rerender(showScene('armory'));
    load(container, 'armory-day');
    rerender(showScene('map-room'));
    fadeEnds(container, 'armory-day');

    expect(srcs(container)).toEqual([
      expect.stringContaining('armory-day'),
      expect.stringContaining('maproom-day'),
    ]);
    expect(layerOf(container, 'maproom-day')?.className).not.toMatch(/shown/);
  });

  it('keeps every picture still fading in under a new Scene, so a change mid-crossfade never shows the bare frame', () => {
    const { container, rerender } = renderScene('light', 'round-table');

    withCrossfade(container);
    rerender(showScene('armory'));
    load(container, 'armory-day');

    // The armory is fading in over the round table when the map room is asked for.
    rerender(showScene('map-room'));
    expect(srcs(container)).toEqual([
      expect.stringContaining('wartable-day'),
      expect.stringContaining('armory-day'),
      expect.stringContaining('maproom-day'),
    ]);

    load(container, 'maproom-day');
    fadeEnds(container, 'maproom-day');
    expect(srcs(container)).toEqual([expect.stringContaining('maproom-day')]);
  });

  it('drops a picture that never loaded when another Scene is asked for', () => {
    const { container, rerender } = renderScene('light', 'round-table');

    withCrossfade(container);
    rerender(showScene('armory'));
    rerender(showScene('map-room'));

    expect(srcs(container)).toEqual([
      expect.stringContaining('wartable-day'),
      expect.stringContaining('maproom-day'),
    ]);
  });

  it('keeps the same picture when only zoom changes, marking it zoomed', () => {
    const { container, rerender } = renderScene('light', 'map-room');
    const image = images(container)[0];

    expect(scene(container)?.hasAttribute('data-zoom')).toBe(false);

    rerender(
      <ModeProvider>
        <Scene name="map-room" zoom />
      </ModeProvider>,
    );

    expect(images(container)).toEqual([image]);
    expect(scene(container)?.hasAttribute('data-zoom')).toBe(true);
  });
});

describe('Scene, under reduced motion', () => {
  it('stops the flicker, and makes the crossfade and the zoom instant', () => {
    const start = sceneCss.indexOf('@media (prefers-reduced-motion: reduce)');
    const block = sceneCss.slice(start, sceneCss.indexOf('\n}', start));

    expect(start).toBeGreaterThan(-1);
    expect(block).toMatch(/\.candlelight \{\s*animation: none;/);
    expect(block).toMatch(/\.layer,\s*\.image \{\s*transition: none;/);
  });
});
