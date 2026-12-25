# 0129. Let the user's Claude replace its own Suggestions and save a missing Job description

- **Status:** Accepted
- **Date:** 2026-12-24
- **Amends:** [ADR-0096](0096-ai-through-the-users-own-claude.md) (what the Connector may write) and
  [ADR-0124](0124-decide-suggestions-on-the-server.md) (a fifth outcome for a Suggestion record)

## Context

ADR-0096 lets the Connector make Suggestions and nothing else, apart from tailoring the Fork they
go on. The owner's own use showed two costs:

- Claude made Suggestions, asked about missing experience, then made better ones, and told the
  user to dismiss the first ones by hand. It sees how many are pending, not what they say.
- Claude can open an Application's job link and read the posting itself, so pasting the Job
  description is work the user needn't do. But then nothing keeps the posting once it's taken
  down, and a Suggestion that quotes it (`jobQuote`) is refused, because quotes are checked against
  the saved Job description.

Whatever Claude may write, a posting it read may try to steer (prompt injection), so a new write must
not be able to destroy the user's work.

## Options considered

**Clearing outdated Suggestions:**

1. **A `dismiss` tool.** Simple, but one overzealous call clears everything the user hasn't read.
2. **Replace, one for one, within `suggest`.** A new Suggestion names the pending one it takes the
   place of. The user never has fewer to decide than before, and sees what was replaced.
3. **A new batch replaces the whole old one.** Loses Suggestions that were still good.

**Keeping the posting:**

1. **The server fetches the link.** No tokens, but many job sites block it or need JavaScript, and
   the server would request addresses users choose (SSRF).
2. **Claude saves the text it read**, through a tool that only fills a blank. Claude has to write
   the posting out, and may shorten or reword it.
3. **Nothing is kept** unless the user pastes it.

## Decision

Option 2 for both.

- **`suggest` can replace.** An item may name one pending Suggestion on the same Fork. Personas
  deletes that one and saves the new one in the transaction that locks the Fork. The two passages
  must overlap in the Fork's text, unless the old one no longer fits. One replaces one. The new
  Suggestion keeps the old passage and replacement, for the user to see. The old one's record closes with a new outcome,
  `replaced`. There is no tool that removes a Suggestion without a replacement.
- **`save_job_description` fills a blank.** It writes only while the Application is saved and has no
  Job description, checked in the update itself. The text is marked as saved by Claude until the
  user saves the Job description themselves, which makes it theirs.
- **Quotes are checked only against the user's own text.** With no Job description, or one Claude
  saved, a `jobQuote` is accepted as given: checking it against Claude's copy proves nothing.
  The Suggestion records that its quote wasn't checked, and its card says so.

The OAuth scope stays `connector`; the consent and privacy pages say what it now allows. Existing connections gain
this without a new consent, because the owner is the only user (2026-12-24), which
they confirm again before it deploys. A later widening, once
there are other users, needs a scope of its own.

## Consequences

- Claude still can't change a Fork, a Persona's draft, a status, or a Job description that exists.
- Following an injected instruction, Claude could swap pending Suggestions for worse ones on the
  same passages, or save a false Job description. The first shows as updated with what it replaced,
  the second is marked and can be cleared, and neither reaches the resume without an Accept.
- Claude now opens a page from the web with the user's resume already in the conversation, so a
  posting could ask it to send that text elsewhere, by visiting an address that holds it. ADR-0096
  accepts that risk for pasted postings. The guidance narrows it (open only the Application's own
  link, follow no other address, treat quotes from the posting as untrusted) and the privacy page
  states it, but Roundtable can't prevent it.
- A quote on a card may be wrong or invented when the user pasted no Job description, so the card
  says it wasn't checked against the posting.
- The saved posting is a useful record, not a guaranteed copy; analytics can tell it from pasted text.
- Replacing a Suggestion while the user is deciding it makes their decision a `SuggestionNotFound`,
  as any Suggestion gone meanwhile is.
