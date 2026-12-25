# 0131. Leave PDF out of Export for now

- **Status:** Accepted
- **Date:** 2026-12-25
- **Amends:** [ADR-0081](0081-render-documents-in-the-browser-and-print-to-pdf.md) ("Download PDF"
  prints the Document) and
  [ADR-0126](0126-paged-documents-browser-conversion-and-user-preferences.md) (which kept it)

## Context

Submitting an Application becomes one click that downloads the resume and opens the posting (roadmap
Phase 4 step 10). A PDF is made by the browser's print dialog, so it can't be part of that click: the
user has to choose "Save as PDF" and a place first. A Word file downloads directly.

## Options considered

1. **Keep PDF in Export beside Word and Markdown.** Nothing is lost, but the user chooses a format
   each time, and one of them works differently from Submit.
2. **Make a real PDF file**, in the browser or on the server. One click, but ADR-0081 and ADR-0126
   weighed both and rejected them for now.
3. **Take PDF out of Export until it's worth bringing back.** Simplest, and quick to undo.

## Decision

Option 3, the owner's choice. The menu item, its print call and its hint go, everywhere Export shows
(ticket 07). The renderer, the sheets, the fixed `@page` and the print styles stay, so the browser's own
Print still gives the same pages. Everything else in ADR-0081 and ADR-0126 stands.

## Consequences

- A company that takes only PDFs needs the browser's own Print, or Word's "Save as PDF".
- The print styles are kept for a feature Export doesn't offer.
- Bringing it back is a menu item and its print call, listed under step 10's "Later". Revisit when a
  user needs a PDF.
