# 0126. Page Documents to a fixed Paper size, convert files in the browser, and keep preferences in identity's own table

- **Status:** Accepted, amended by [ADR-0131](0131-leave-pdf-out-of-export-for-now.md) (PDF leaves
  Export for now)
- **Date:** 2026-12-20

## Context

A Document is Markdown ([ADR-0043](0043-markdown-documents.md)), rendered in the browser and made
into a PDF by the browser's print ([ADR-0081](0081-render-documents-in-the-browser-and-print-to-pdf.md)).
Most users don't write Markdown: text pasted from a Word resume loses its headings and bullets. The
one template is sized for a screen, so a two-page resume prints on almost three Letter pages, and
the preview, which reflows to the column, never shows where a page ends. Tried on a real resume
(2026-12-14): converted from `.docx` to Markdown, every heading, bullet and bold title survived;
the template was the weak part.

Phase 4 step 9 (`docs/roadmap.md`) adds Import, Export and a paged preview (terms in
`GLOSSARY.md`). Three earlier decisions stand in its way:

- ADR-0081 prints with "no fixed `@page` size so the print dialog's Letter or A4 applies", and
  "the same component draws the preview and the page that is printed". A preview that shows pages
  needs to know the page, and a page break the browser picks can't be drawn ahead of time.
- ADR-0081 has one renderer. A Word file is a second one, which ADR-0081 rejected for the PDF
  (option 3) because the preview would stop matching it.
- [ADR-0103](0103-theme-set-through-identitys-own-endpoint.md) put the Theme in a column on
  `users`, and its Consequences say a second per-user setting revisits its option 3, a preferences
  table of identity's own. Paper size is that second setting.

Production is one 1 GB droplet ([ADR-0012](0012-hosting-single-vps.md)), and its CSP
(`apps/web/Caddyfile`) has no `'unsafe-eval'`.

## Options considered

**Where files are converted** (`.docx` and pasted HTML to Markdown, Markdown to `.docx`):

1. **In the browser** (mammoth, turndown, `docx`), each library downloaded only when first used.
   A file never leaves the user's machine until it's Markdown, and the API gains no parser. The
   libraries must run under the CSP, and the bundle grows by what each loads.
2. **On the server.** One place to convert, but every file the user picks crosses the network and
   is parsed beside the database, for no gain in what comes out.
3. **On the server with headless Chromium, for the PDF too** (ADR-0081's option 2, weighed again).
   A true `.pdf` download, but on the droplet one render at a time fits beside Postgres and the
   API, and two at once could take the site down, for a step the print dialog already covers.

**How the preview shows pages:**

1. **Sheets drawn from the rendered Document by a splitter of our own**, at the user's Paper size,
   with the print's `@page` fixed to the same size and margins, so the browser breaks where the
   sheets do.
2. **Paged.js**: a full paged-media polyfill. Heavy, and it takes over the page it runs in.
3. **Guide lines over the reflowed preview** where a page would end. Wrong as soon as a block moves
   to the next page.

**Where Paper size is stored:**

1. **A nullable column on `users`, set through another `me` endpoint**, as the Theme is. A second
   column and endpoint, and the next setting a third.
2. **A preferences table of identity's own** (ADR-0103's option 3), read with its own query. Room
   for later settings as nullable columns, at the cost of a second read per session.

## Decision

**Conversion happens in the browser** (option 1), each converter loaded with a dynamic `import()`
when first used: mammoth for `.docx` in, turndown for paste and Import (with one shared
configuration and a table rule of our own), `docx` for `.docx` out. The API gains only the
preferences endpoints and one Import endpoint, which receives Markdown. Every browser test runs
under production's CSP, read from the Caddyfile, so a converter that needs `eval` fails in CI. A
converter that fails to load (a tab open across a deploy) never loses what the user pasted, which
then goes in as plain text.

**This supersedes three parts of ADR-0081**; its renderer with raw HTML off, and its print to
PDF, stand:

- **The print has a fixed `@page`**: the user's Paper size, with margins equal to a sheet's
  padding. The page measurements (`PAPER`, each size's width, height and margin in points) live in
  TypeScript in the design system, not in `--ds-*` tokens, because `@page` can't read CSS
  variables in most browsers. Type sizes and spacing for paper are `--ds-*` print tokens in `pt`, with one print font
  independent of the Theme (Arial), so the Word file names a font its reader has and a resume
  doesn't carry Fantasy's look to the company.
- **The preview is no longer the DOM that prints.** A design-system component draws sheets from
  `MarkdownDocument`'s rendered blocks (option 1 above). One unpaged `MarkdownDocument`, hidden on
  screen while sheets show, is what prints. The component marks that copy itself, and the print
  CSS keys on the mark rather than on `MarkdownDocument`'s class, so the sheets, which hold copies
  of the same blocks, never print. On screen that copy is `display: none`, and any copy kept
  only for measuring is `aria-hidden` and `inert`, so a screen reader reads the Document once. Below about 400px of column (a phone) the reflowed preview shows instead; the editor's
  column, at most about 460px, gets sheets drawn at about 56%.
- **A second renderer exists: the Word export.** It walks the same markdown-it tokens as
  `MarkdownDocument`, from one function the design system exports, which applies the rules before
  either sees a token (a link becomes its text, an image its alt text, raw HTML plain text), so
  they have one home; it reads `PAPER` and the print
  tokens. So the two renderers agree on what a Document holds, though not pixel for pixel on how
  it looks, which is accepted.

**Preferences get a table of identity's own** (option 2), `user_preferences`, one row per user at
most, whose first column is the nullable `paper_size`. No row, or null, means the default
(Letter). The Theme stays on `users`, as ADR-0103 decided: it comes with the session so the first
frame paints in it, which is the one thing a second read can't do; Paper size isn't needed until a
Document shows. ADR-0103 itself stands.

## Consequences

- Users who don't write Markdown can import a Word resume or paste from one and keep its
  structure, and the preview shows the pages the company will get.
- A file's contents reach the server only as Markdown. Nothing on the server can convert or print,
  so a feature that needs that there (emailing a Document as a file) revisits this.
- The three converters are dependencies of the web app (`docs/dependencies.md`), each in its own
  chunk. A converter that ever needs `'unsafe-eval'` is replaced, not allowed.
- Every Document, a Version sent before this included, prints with the new template, so
  re-downloading one no longer matches exactly what the company received. Accepted.
- The PDF and the Word file can differ slightly: browsers print differently (ADR-0081), and Word
  lays out its own lines.
- A block taller than a sheet gets a taller sheet on screen and breaks inside it in the PDF.
- A later per-user setting is a nullable column on `user_preferences` with its default in code, not
  a new table or endpoint.
- A second template to choose from is more print tokens and a preference column, not a new
  renderer.
