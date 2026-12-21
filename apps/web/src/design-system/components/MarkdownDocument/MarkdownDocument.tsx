import MarkdownIt from 'markdown-it';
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
 * A Document rendered from its Markdown: the preview while writing and, when the page is printed,
 * the only thing on the paper, at its full width, in the paper's type and in black on white.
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
