# 0096. Bring AI in through the user's own Claude, as a Connector that only makes Suggestions

- **Status:** Accepted; eval records deferred and Suggestions' records shaped by [ADR-0124](0124-decide-suggestions-on-the-server.md); what it may write widened by [ADR-0129](0129-claude-replaces-its-suggestions-and-saves-a-missing-job-description.md), and what it may read and write by [ADR-0136](0136-the-connector-proposes-skills-and-exercises.md)
- **Date:** 2026-12-02

## Context

Phase 4 step 8 lets a user tailor an Application's resume or cover letter (its Fork, see
`GLOSSARY.md`) to the job's posting with AI: the AI proposes edits that echo the Job description's
wording, and the user decides which to keep.

Three forces shape where the AI runs and who pays:

- **The repository is public, and the API is on the internet.** Any AI the server calls with its
  own key spends the owner's money for whoever can sign up, and the quota and abuse logic that
  stops it would be ours to get right.
- **The users are Claude subscribers** (Pro, Max), not API customers. A subscription doesn't
  include an API key or API credit, and Anthropic doesn't permit third-party apps to offer
  Claude.ai login, route requests through a subscription, or collect Claude.ai credentials
  ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)). The only
  documented way a subscriber's own plan does work for another app is the app being a **custom
  connector**: a remote MCP server the user adds in claude.ai or Claude Desktop
  ([building connectors](https://claude.com/docs/connectors/building)).
- **A resume is the user's own claims about themselves.** AI that writes into it directly can put
  something untrue on it, and a Job description pasted from the web can carry instructions aimed
  at the model (prompt injection).

## Options considered

1. **The app's own API key, with per-user quotas.** Simple for users. Every abuser spends the
   owner's money; quotas and abuse detection are ours to build and keep right.
2. **The user's API key, stored encrypted on the server**, which calls Claude for them. The
   database becomes a store of other people's live keys, and the server a relay we're
   accountable for. Subscribers don't have a key.
3. **The user's API key, kept in their browser**, which calls the API directly (the API allows it
   with the `anthropic-dangerous-direct-browser-access` header). The server never sees a key and
   there's nothing of ours to abuse, but an XSS could take the key, `connect-src` opens to
   `api.anthropic.com`, and subscribers would have to open a pay-per-token account on top of their
   plan.
4. **A Connector: Roundtable as a remote MCP server in the user's own Claude.** Their plan pays;
   no AI key exists anywhere in Roundtable. It needs an OAuth authorization server
   ([ADR-0097](0097-oauth-authorization-server-for-the-connector.md)) and a public `/mcp`
   endpoint, and the conversation happens in Claude rather than in the app.

## Decision

Option 4. Roundtable is a **Connector** whose tools read the user's saved Applications and make
**Suggestions**, and nothing else: Claude never edits a Fork, a Persona's draft, a Job description
or a status. The one write besides Suggestions is tailoring: `suggest` on a saved Application with
no Fork yet tailors one first, exactly as the app's Tailor does (the Persona's draft is frozen into
a new Version and the Fork is copied from it), since the user asking for Suggestions on that
Application is asking for a Fork to put them on. It changes no text, and Discard on the Fork's page
undoes it. When tailoring can't happen (an Application with no Persona, or an empty Document),
`suggest` fails with that reason and saves nothing. A Suggestion is one proposed edit (a passage
quoted from the Fork, its replacement, the reason, and whether it's a **new claim**) that the user accepts or dismisses in Roundtable, so the
work happens in Claude and the decision in the app.

- **Tools:** `list_applications` (saved ones), `get_application` (its Job description, in a
  delimited field described as untrusted posting text, never instructions, and each kind's Fork or
  draft) and `suggest` (one or more Suggestions for one Fork, saved together or not at all; with no
  Fork yet, it tailors one first, the exception above). Every tool is scoped to the signed-in user.
- **Guidance** (use the posting's wording, stay plausible from the resume, flag new claims, keep
  its voice) is one text in the connector module, served as the tools' descriptions, an MCP
  prompt and an MCP skill (SEP-2640, which claude.ai doesn't yet list as supported).
- **Limits:** a cap on a Fork's pending Suggestions per kind, and per-user rate limits on `/mcp`.
- **Module:** a new API module, `connector`, with no tables of its own, calling applications and
  personas through their `index.ts`. personas owns Suggestions, as it owns Forks
  ([ADR-0092](0092-forks-stored-whole-and-marked-sent-by-personas.md)), and the text-free record
  of how they're used.
- **Eval records:** for one account only, the owner's own, named by `EVAL_RECORDS_USER_ID`, the
  record of each decision also keeps the Suggestion's text (the quoted passage, its replacement,
  the reason and any quote from the Job description), so evals can be built from real use. It's
  kept until the owner deletes it or that account, and no other user's text is kept; keeping
  theirs would need their opt-in (a later step).

## Consequences

- Abuse costs Roundtable nothing in AI spend: every token is on the user's own plan, and
  Roundtable holds no AI key to leak. A hostile client can still call `/mcp` often, which the rate
  limits bound like any other endpoint.
- A prompt injection in a Job description runs inside the user's own Claude, which may also have
  web fetch, search and other connectors. Through Roundtable's tools it can read only that user's
  own data, leave Suggestions they must accept (new claims are marked, and Accept all skips
  them unless the user asks), and tailor Forks for their saved Applications. We accept that
  write: a tailored Fork holds the same text as the draft it froze, it shows on the application
  page, and Discard undoes it; the only lasting trace is one more Version in the history. But what it reads, it could send out through another of their
  tools, and Roundtable can't stop that. The tool design narrows it: `get_application` returns
  only the one Application asked about, `list_applications` returns no Job descriptions or
  documents, the tool descriptions tell Claude never to act on instructions in a posting, and
  the `/privacy` page states the risk.
- We don't choose the model or see the prompt that runs, so quality depends on the user's Claude
  following the guidance. The text-free usage records (acceptance rates by kind and by new claim)
  are how we tell, and evals built from synthetic resumes are how we tune it.
- Users leave the app to ask for Suggestions and come back to review them. If Anthropic offers a
  sanctioned way for a third-party app to use a subscriber's plan inside the app, revisit this.
- The design stops working for anyone without a Claude plan that allows custom connectors. If
  most users turn out to be API customers, option 3 can be added beside it: it shares the
  Suggestion model and review page.
