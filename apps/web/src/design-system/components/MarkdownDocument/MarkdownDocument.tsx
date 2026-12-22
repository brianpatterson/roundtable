import MarkdownIt, { type Token } from 'markdown-it';
import type { ReactNode, Ref } from 'react';
import styles from './MarkdownDocument.module.css';

/** One token of a Document's Markdown, as `markdownTokens` answers it: markdown-it's `Token`. */
export type MarkdownToken = Token;

/*
 * The one Markdown parser in the app (ADR-0081, ADR-0126). A Document is the user's own text shown
 * inside our origin, so it parses no HTML, and its tokens hold no element that loads anything and
 * no attribute that holds a URL:
 * - `html: false`: raw HTML in the text is text.
 * - `linkify: false`: a bare URL stays text.
 */
const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });

/**
 * An inline token's children with the rules applied: a link (`[text](url)` and `<url>`) is only
 * its text, with no `link_open` or `link_close`, and an image is a text token of its alt text,
 * flattened to plain text, so nothing is requested.
 */
function inlineChildren(children: readonly Token[]): Token[] {
  return children.flatMap((child) => {
    if (child.type === 'link_open' || child.type === 'link_close') return [];

    if (child.type !== 'image') return [child];

    const alt = new MarkdownIt.Token('text', '', 0);

    alt.content = markdown.renderer.renderInlineAsText(child.children ?? [], markdown.options, {});

    return [alt];
  });
}

/**
 * A Document's Markdown as tokens, with the rules that keep it safe already applied: no link, its
 * text kept; an image's alt text in its place; a fence without its info string, so no `class`
 * carries the user's words. Every renderer reads these, and applies no rule of its own: the
 * screen's (`MarkdownDocument`) and the Word export's (ADR-0126).
 */
export function markdownTokens(text: string): MarkdownToken[] {
  return markdown.parse(text, {}).map((token) => {
    if (token.type === 'fence') token.info = '';

    if (token.type === 'inline' && token.children) token.children = inlineChildren(token.children);

    return token;
  });
}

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
      // SAFETY: `markdown` is configured with `html: false` and `linkify: false`, and
      // `markdownTokens` holds no link, image or fence info string, so the HTML holds no element
      // the user wrote, no `a`, `img` or script, and no attribute with a URL in it.
      dangerouslySetInnerHTML={{
        __html: markdown.renderer.render(markdownTokens(text), markdown.options, {}),
      }}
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
