import type TurndownService from 'turndown';

// The one HTML-to-Markdown configuration (ADR-0126): Import's `.docx` and the editor's paste both
// convert through it, so a Document gets the same Markdown whichever way it came in. It keeps only
// what `MarkdownDocument` renders: no URL, `data:` picture or `file:///` path reaches a draft.

/**
 * Turndown's escapes, narrowed to what would otherwise change the Markdown. Each runs on one text
 * node, so `^` is where the node starts, which is where a block's text starts.
 */
const ESCAPES: ReadonlyArray<readonly [RegExp, string]> = [
  // First, so the backslashes the others add stay single.
  [/\\/g, '\\\\'],
  [/\*/g, '\\*'],
  // Only where it could open or close emphasis: inside a word (`snake_case`) it never does.
  [/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_'],
  [/`/g, '\\`'],
  [/\[/g, '\\['],
  [/\]/g, '\\]'],
  // Strikethrough needs two.
  [/~~/g, '\\~\\~'],
  // An entity (`&copy;`) would render as its character; `Q&A` stays as it is.
  [/&(?=#?[a-z0-9]+;)/gi, '\\&'],
  // A bullet, or a thematic break.
  [/^-/g, '\\-'],
  [/^\+ /g, '\\+ '],
  // A setext heading's underline.
  [/^(=+)/g, '\\$1'],
  // A heading needs a space (or nothing) after its marks, so `#1 in sales` stays.
  [/^(#{1,6})(?= |$)/g, '\\$1'],
  [/^>/g, '\\>'],
  // A numbered item needs a space after its `.` or `)`, so `2.5 years` stays.
  [/^(\d+)([.)])(?= |$)/g, '$1\\$2'],
];

export function escapeMarkdown(text: string): string {
  return ESCAPES.reduce(
    (escaped, [pattern, replacement]) => escaped.replace(pattern, replacement),
    text,
  );
}

/** Element children of `node` named one of `names` (upper case, as `nodeName` reads). */
const children = (node: Element, names: readonly string[]) =>
  Array.from(node.children).filter((child) => names.includes(child.nodeName));

/** A table's rows in order, through its `thead`, `tbody` and `tfoot`, never a nested table's. */
const rowsOf = (table: Element) =>
  children(table, ['THEAD', 'TBODY', 'TFOOT', 'TR']).flatMap((child) =>
    child.nodeName === 'TR' ? [child] : children(child, ['TR']),
  );

/** One cell's inline Markdown, on one line, its `|` escaped so it stays in the cell. */
const cellText = (service: TurndownService, cell: Element) =>
  // SAFETY: `cell` is a `td` or `th` from the document turndown is converting, an HTMLElement.
  service
    .turndown(cell as HTMLElement)
    .replace(/\s*\n+\s*/g, ' ')
    .trim()
    .replace(/\|/g, '\\|');

const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;

/**
 * A table as a Markdown table: its first row is the header row. A table with merged cells keeps
 * its rows as they come, so a row can be shorter or longer than the header.
 */
function tableToMarkdown(service: TurndownService, table: Element) {
  const [header, ...body] = rowsOf(table).map((tr) =>
    children(tr, ['TD', 'TH']).map((cell) => cellText(service, cell)),
  );

  if (!header || header.length === 0) return '';

  const delimiter = row(header.map(() => '---'));

  return `\n\n${[row(header), delimiter, ...body.map(row)].join('\n')}\n\n`;
}

function build(Turndown: typeof TurndownService) {
  const service = new Turndown({
    headingStyle: 'atx',
    bulletListMarker: '-',
    emDelimiter: '*',
    strongDelimiter: '**',
    hr: '---',
    codeBlockStyle: 'fenced',
  });

  service.escape = escapeMarkdown;
  service.remove(['script', 'style', 'head', 'title', 'meta', 'noscript', 'template']);
  // A link becomes its text, so no URL reaches a draft.
  service.addRule('linkText', { filter: 'a', replacement: (content) => content });
  // An image becomes its alt text, or nothing: no `data:` picture or `file:///` path.
  service.addRule('imageAlt', {
    filter: 'img',
    replacement: (_content, node) =>
      escapeMarkdown((node.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim()),
  });
  // Google Docs wraps a whole copy in a `b` of normal weight: it's no bold, only its contents.
  service.addRule('googleDocsWrapper', {
    filter: (node) => node.nodeName === 'B' && node.id.startsWith('docs-internal-guid'),
    replacement: (content) => content,
  });
  service.addRule('table', {
    filter: 'table',
    replacement: (_content, node) => tableToMarkdown(service, node),
  });

  return (html: string) => service.turndown(html);
}

let loaded: Promise<(html: string) => string> | undefined;

/**
 * The HTML-to-Markdown converter: loads turndown the first time it's called and builds the one
 * configured instance, reused after. A failed load isn't kept, so a later call tries again.
 */
export function loadHtmlToMarkdown(): Promise<(html: string) => string> {
  if (loaded) return loaded;

  const loading = import('turndown').then(({ default: Turndown }) => build(Turndown));

  loaded = loading;
  // The caller hears why it failed; this only forgets it, so the next call loads again.
  loading.catch(() => {
    if (loaded === loading) loaded = undefined;
  });

  return loading;
}
