/*
 * WCAG 2 contrast, hand-written: the Surface tokens' contrast test (contrast.test.ts) checks every
 * fill a page Surface uses against the text and outline roles drawn on it (ADR-0112, ADR-0113).
 * Colors are hex, `#rgb` or `#rrggbb`, and opaque.
 */

type Rgb = readonly [number, number, number];

const parseHex = (color: string): Rgb => {
  const hex = /^#[\da-f]{3}$/i.test(color)
    ? color.replaceAll(/[\da-f]/gi, (digit) => digit + digit)
    : color;

  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error(`Not an opaque hex color: ${color}`);
  const channel = (start: number) => Number.parseInt(hex.slice(start, start + 2), 16);

  return [channel(1), channel(3), channel(5)];
};

const toHex = (rgb: Rgb): string =>
  `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;

// An sRGB channel (0 to 255) as linear light.
const linear = (channel: number): number => {
  const value = channel / 255;

  return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

// WCAG 2's relative luminance.
const luminance = (color: string): number => {
  const [red, green, blue] = parseHex(color);

  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

/** The WCAG 2 contrast ratio of two colors, from 1 (none) to 21 (black on white). */
export function contrastRatio(foreground: string, background: string): number {
  const first = luminance(foreground);
  const second = luminance(background);

  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** The color seen when `color` is drawn at `opacity` (0 to 1) over `backdrop`, as `#rrggbb`. */
export function composite(color: string, opacity: number, backdrop: string): string {
  const [red, green, blue] = parseHex(color);
  const [backRed, backGreen, backBlue] = parseHex(backdrop);
  const mix = (front: number, back: number) => front * opacity + back * (1 - opacity);

  return toHex([mix(red, backRed), mix(green, backGreen), mix(blue, backBlue)]);
}
