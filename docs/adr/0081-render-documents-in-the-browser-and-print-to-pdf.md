# 0081. Render Documents in the browser with raw HTML off, and make their PDFs with the browser's print

- **Status:** Accepted; the unfixed `@page`, the preview as the page that prints, and the one
  renderer are superseded by
  [ADR-0126](0126-paged-documents-browser-conversion-and-user-preferences.md);
  PDF leaves Export until it's brought back (roadmap Phase 4 step 10, ticket 07), and the print
  styles stay
- **Date:** 2026-11-28

## Context

A Persona's Documents (resume, cover letter) are Markdown, edited in the app, and turned into a
PDF from a template ([ADR-0043](0043-markdown-documents.md)), which left the rendering to this
decision. The user needs a preview while writing and a PDF to upload to a company's form; the two
should look the same, or the preview misleads. Documents are short (5–30 KB of text,
[ADR-0042](0042-version-persona-documents.md)), there's one template, and production is one small
droplet ([ADR-0012](0012-hosting-single-vps.md)).

The text is the user's own, but it's shown inside our origin, where the session cookie lives:
whatever renders it must not let a Document run script or load content from elsewhere.

## Options considered

1. **In the browser, printed by the browser**: the web app renders the Markdown into the
   template, styled with print CSS (`@page`, margins, the design tokens' fonts). "Download PDF"
   prints only the Document, and the user picks "Save as PDF". The preview _is_ the PDF; no server
   work. But the user takes one more step in the print dialog, and output differs slightly
   between browsers.
2. **On the server, with headless Chromium**: the API renders the same HTML and prints it with
   Playwright, returning a real `.pdf`. The same file every time and a true download, but Chromium
   adds about 300 MB to the API image and hundreds of megabytes of memory per render on the
   droplet, and needs its own sandboxing.
3. **On the server, without a browser** (Typst, or a PDF library laying out the page itself):
   light and identical every time, but a second rendering path that the browser's preview no
   longer matches.

## Decision

Option 1. The web app renders Documents with one Markdown renderer configured with raw HTML off
(`markdown-it`'s `html: false`), so a Document can only produce the elements Markdown itself
makes; links are printed as their text. The same component draws the preview and the page that
is printed, with no fixed `@page` size so the print dialog's Letter or A4 applies.

## Consequences

- No new infrastructure, and what the user sees while writing is what the company gets.
- "Download PDF" is a print dialog, not a file download; the page says to choose "Save as PDF".
- Small differences between browsers' PDFs are accepted.
- Nothing on the server can make a PDF, so a feature that needs one there (emailing a Document,
  an API that returns PDFs) revisits this, most likely with option 2 rendering the same template.
- A second template or a custom layout is CSS on the same component, not a new renderer.
