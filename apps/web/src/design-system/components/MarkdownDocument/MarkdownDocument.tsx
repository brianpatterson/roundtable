import MarkdownIt from 'markdown-it';
import type { ReactNode, Ref } from 'react';
import styles from './MarkdownDocument.module.css';

/*
 * The one Markdown renderer in the app (ADR-0081). A Document is the user's own text shown inside
 * our origin, so this instance renders no HTML, no element that loads anything and no attribute
 * that holds a URL:
 * - `html: false`: raw HTML in the text is escaped, so it shows as text.
 * - `linkify: false`: a bare URL stays text.
 * - links (`[text](url)` and `<url>`) render only their text: no `a`, no `href`.
 * - images render only their alt text: no `img`, nothing requested.
 * - fenced code renders without its info string, so no `class` carries the user's words.
 */
const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });

markdown.renderer.rules.link_open = () => '';

markdown.renderer.rules.link_close = () => '';

markdown.renderer.rules.image = (tokens, idx, options, env, renderer) =>
  // Stryker disable next-line ArrayDeclaration,OptionalChaining: markdown-it calls a rule only with the token at idx, and its image rule always gives that token a children array, so neither fallback is reached
  renderer.renderInline(tokens[idx]?.children ?? [], options, env);

markdown.renderer.rules.fence = (tokens, idx) =>
  // Stryker disable next-line OptionalChaining: markdown-it calls a rule only with the token at idx, so it is never undefined
  `<pre><code>${markdown.utils.escapeHtml(tokens[idx]?.content ?? '')}</code></pre>\n`;

export interface MarkdownDocumentProps {
  /** The Document's Markdown. Empty renders an empty `article`: the page shows its own placeholder. */
  readonly text: string;
  /**
   * Draws it on screen as it prints: the print tokens' type and spacing, black on white, whatever
   * the Theme and Mode (ADR-0126). Without it, it's drawn in the Theme's look.
   */
  readonly paper?: boolean;
}

/**
 * A Document rendered from its Markdown, in the screen's look or the paper's. In print it's always
 * in the paper's type and black on white; `PagedDocument` decides which copy prints.
 */
export function MarkdownDocument({ text, paper = false }: MarkdownDocumentProps) {
  return (
    <article
      className={paper ? `${styles.document} ${styles.paper}` : styles.document}
      // SAFETY: `markdown` is configured with `html: false` and `linkify: false`, and its link,
      // image and fence rules render only text, so the HTML holds no element the user wrote, no
      // `a`, `img` or script, and no attribute with a URL in it.
      dangerouslySetInnerHTML={{ __html: markdown.render(text) }}
    />
  );
}

/**
 * A Document's look in the paper's type around `children`, or around nodes put in through `ref`:
 * the paged preview's sheets hold clones of a `MarkdownDocument`'s blocks in it, so they're styled
 * by this module alone. A `div`, not an `article`: a sheet is part of one Document, not one of its
 * own. Only the design system uses it; `index.ts` doesn't export it.
 */
export function MarkdownFrame({
  ref,
  children,
}: {
  readonly ref?: Ref<HTMLDivElement>;
  readonly children?: ReactNode;
}) {
  return (
    <div ref={ref} className={`${styles.document} ${styles.paper}`}>
      {children}
    </div>
  );
}
