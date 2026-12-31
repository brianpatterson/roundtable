# Glossary

Roundtable's domain language: the words the code, tickets and reviews use for things in the
product. The architecture review proposes entries in its issues (ADR-0031); the pull
request that builds one adds them here. Terms marked _(planned)_ were designed ahead for Phase 4
(`docs/roadmap.md`) and aren't built yet: until the pull request that builds one removes the
mark, the code is what's true.

These are the words the code, the tests and the Corporate Theme use. The Fantasy Theme shows a
few terms under another label, noted on the term as _Fantasy:_, in its own catalogs beside the
English ones; the term itself never changes, in the code or in an error message.

- **Agenda**: the user's upcoming Rounds across their open Applications (not
  rejected, withdrawn or accepted), each with its Application, Interview type and time left, and
  its Prep progress. A dated Round stays upcoming until the end of its day (a
  take-home, its due day) in the user's time zone; dated Rounds come first in date order, then
  the ones not scheduled yet. The home page, and the answer to "what should I prepare for next?".
  _Fantasy: Adventure Log._
  _(planned)_ It becomes a day-by-day schedule: the next Round and the days left to it, then one
  day at a time, today first and up to 14 days ahead, with that day's Rounds and its Practice plan.
  Later Rounds, then those not scheduled yet, are listed after it.
- **Application**: one job the user is pursuing at one company, from the moment they save the
  posting until it ends (an offer accepted, a rejection, or a withdrawal). An application can
  exist before it is sent; its **applied date** is when it was sent, not when it was saved.
  Uses at most one Persona, or none. Its **status** is a coarse stage set by the user: saved, applied,
  interviewing, offer, accepted, rejected or withdrawn; Rounds carry the detail within
  interviewing. Adding the first Round moves an applied Application to interviewing.
  _Fantasy: Quest._
- **Archetype**: a kind of candidate Roundtable describes ("Frontend engineer"), with
  the Skills, subskills and Exercises that kind of job calls for. A Persona can be based on one or
  more, and inherits what they hold, later changes included: it's a link, never a copy. The user
  can hide an inherited Skill or subskill on a Persona and add their own beside or under it, but not
  change what's inherited. A Skill of the user's can **stand for** an inherited one when the user
  says they're the same, and the two are then one Skill. What Roundtable drops from an Archetype is
  **retired**, never deleted: it can't be newly picked, and practice history keeps it. It has no Documents and can't be used on an
  Application. Not a Persona.
- **Autosave**: saving a Document's draft a moment after the user stops typing, one save at a
  time, each from the revision the last one returned; it stops when the draft changed elsewhere
  (DraftChanged) until the user reloads.
- **Available** (of a Skill or subskill): it can be newly named, by a Round or a Prep
  task for example. One of the user's own is until it's archived, and also while it stands for an
  available inherited one. An inherited Skill is while some Persona inherits it and doesn't hide it,
  and an inherited subskill while some Persona has its Skill that way and hides neither. A subskill
  of the user's also needs its Skill to be available. What isn't available still shows wherever it's
  already named. An Exercise is available while it's neither archived nor retired and a Skill it
  names is available.
- **Comparison**: two texts of one Document side by side (stacked on a phone), its
  Markdown as written, line by line, with the changed words marked: any two of its Versions, a
  Version and the draft as last saved, or a Fork and the Version it came from.
- **Connected app**: an AI app, such as Claude, that the user allowed on Roundtable's consent page
  to use the Connector for them. Their account page lists each one, with Disconnect, which ends
  its access at once. Signing out of Roundtable, or removing the connector in Claude, doesn't.
- **Connector**: Roundtable as a custom connector in the user's own Claude (claude.ai
  or Claude Desktop), which they connect by signing in to Roundtable and can disconnect from the
  app. Through it their Claude reads their Applications and makes Suggestions, tailoring a
  Fork first when the Application has none, and saves the Job description of an Application that
  has none; it changes nothing else. Their Claude plan pays for the work, never Roundtable.
  _(planned)_ It also reads their Skills, Exercises and Practice sessions, and the Job
  description and Rounds of every open Application, and makes Proposals.
- **Document**: a Persona's resume or its cover letter, written in Markdown. Each
  Persona has exactly one of each, empty until the user writes it. A Document has a **draft**
  the user edits freely, saved as they type, and a history of Versions. Documents come only
  through a Persona: an Application with no Persona is sent with none. It exports as a Word file
  or Markdown; the browser's own Print prints it as it looks in its preview.
- **Documents list**: what an Application will send of each kind of Document while saved, or
  what it sent once sent, as the API lists it (ADR-0092); the page reads it only once it
  describes the Application's current status and Persona.
- **Exercise**: something to do to practice Skills ("Design a news feed", "read the
  caching article"): a title, an optional link to where it's done, the Skills it's best for and the
  user's own note. Never the question's text, except that a behavioral question is its own title. It
  comes from an Archetype or from the user, and is listed on a Skill's page. _(planned)_ It can be
  practiced many times. Not a Prep task, which is done once.
- **Export**: downloading a Document's draft, a Version or a Fork as a file, as a
  Word file or its Markdown, from every page that shows one. The file is named
  for the user, the kind of Document and, when the page knows the Application, the company; never
  the Persona.
- **Finished** (of a Round): its end has passed (its start, when it has no duration), or
  its due day is over in the user's time zone. One not scheduled is never finished. Not the
  opposite of upcoming: the Agenda keeps a dated Round upcoming until its day ends.
- **Fork**: an Application's own copy of a Version, tailored for that company (a cover letter
  addressed to them, two reworded bullets). It remembers the Version it came from and never
  changes the Persona's draft. Made by **tailoring** a Document of an unsent Application's
  Persona: its draft is frozen first, as sending does, and the Fork copies that Version (an empty
  Document can't be tailored). At most one per Application for each kind of Document. Edited like
  a draft while the Application is saved, and sent in place of the Persona's Document; read-only
  once sent, and editable again if the Application goes back to saved. Discarded only while
  unsent, and with the Application when it's deleted. An Application's Persona can't change while
  it has Forks.
- **Import**: replacing a Persona's Document draft with the text of a file the user
  picks (Markdown, plain text or Word), converted to Markdown. The draft is first saved as a
  Version, labeled as an import, unless it's empty or matches the latest Version, so an import can
  be undone; if the draft changes during the import, the file can't be read, or there's no room
  for another Version, nothing changes.
  Never into a Fork.
- **Interview type**: what a Round tests, from a fixed list (recruiter screen, hiring manager,
  coding, algorithms, low-level design (which a frontend interview calls component design), system
  design, behavioral, take-home, presentation, other). Fixed so analytics can compare like with
  like; finer detail goes in Tags. Coding is for one whose kind the user doesn't know yet. A
  Round's can be changed at any time, and nothing else about the Round changes with it.
- **Job description**: the posting's text, pasted by the user onto an Application, up
  to 20,000 characters. Kept after the posting disappears, and editable at any status. Roundtable
  never fetches it from the job's link. The user's Claude may save what it read there
  through the Connector, only while the Application is saved and has none; it's then marked as
  saved by Claude, which may have shortened or reworded it, until the user saves or clears it
  themselves.
- **Library**: a user's named, archivable list (the skill library, their Personas). A name is
  unique per user ignoring case and surrounding spaces (a subskill's only within its Skill, and a
  top-level Skill's only among the top-level ones); it has a limit that counts archived
  entries; entries are renamed, archived and restored, never deleted. Skills and Personas are each
  a Library.
- **Mode**: how bright the app is: light, dark, or following the device's system
  setting. Set per browser, because it depends on the screen and the room rather than the person.
  Every Theme has a light and a dark Mode. Not the Theme.
- **Next step**: the one thing an Application's page asks the user to do now, worked out
  from its status, its job link and Job description, its Persona, its Forks, their Suggestions, its
  Rounds and the user's Connected apps, never stored: connect
  Claude, tailor the resume, review Suggestions, submit, rate a Round. An Application that ended
  has none. Not a stage of its own: the status is still what the user sets.
- **Outcome** (of a Round): whether the user advanced past it: pending, passed, failed or unknown
  (never told). A new Round is pending. The user can set it, and one they set is never
  overridden. Inferred where possible: adding the next Round passes the earlier pending ones
  that could already have happened (finished, or never scheduled), and a rejection fails the
  latest pending ones. Often known days later, and a rejection after several same-day Rounds
  fails them all. An inferred Outcome is shown as such until the user sets one. Compare Self-rating.
- **Paper size**: Letter (the default) or A4, chosen per user, like the Theme, and kept
  with the user's other preferences rather than their session. A
  Document's preview is drawn as sheets of that size, with its page count, and the browser
  prints it on that size, so the pages match.
- **Pass rate** _(planned)_: for a group of Rounds (one Interview type, say), the share of those with a known
  Outcome that passed. Pending and unknown Rounds don't count either way, and the number of
  Rounds behind it is always shown with it.
- **Persona**: one way the user presents themselves for a kind of job (for example "Backend
  engineer" or "Engineering manager"). It holds the skills to practice for applications made as
  that persona, and its resume and cover letter, which are Documents. Not to be confused with the user's account. A name is
  up to 80 characters, and two that differ only in case or surrounding spaces are the same
  Persona. Renamed, archived and restored, never deleted; an archived Persona can't be picked for
  an Application but still shows on the ones that use it. It can be based on Archetypes, and its
  **Skills** are the ones it inherits from them and doesn't hide, and the user's own picked from
  the skill library (an archived Skill can't be added, but stays where it was), listed by name.
  When one of the user's own has the name of one it inherits, its page asks whether they're the
  same. An
  Application's Persona can be set, changed or cleared at any time, and its Skills come first
  when picking a prep task's Skill for that Application's Rounds.
- **Practice plan** _(planned)_: what the user should practice on each day, as part of the Agenda: a
  number of items they choose (3 to begin with), each a Skill, usually with an Exercise, or a Prep
  task, and why it was picked. Today's is fixed once opened, unless the user swaps, skips, asks for
  more or refreshes; later days are a forecast. A day with a scheduled Round other than a recruiter
  screen, or a weekday the user has set as off, has none unless the user asks. An unfinished item
  carries over into the next plan's number until it's done or skipped (with one item a day, once
  only). **More tomorrow** logs today's Practice session and keeps a place on the next day with a
  plan for the same Skill.
- **Practice session** _(planned)_: one time the user practiced, with its day, an optional Exercise
  and an optional note. Its **focus** is the one Skill or subskill it was for; it counts for that
  and for any other the user says they also worked on, never for everything its Exercise covers. A
  subskill's session counts for its parent Skill too. Kept when an Application is deleted. Each
  Skill or subskill the user worked on is rated struggled, okay or easy (okay if left unrated),
  which sets when it's **due** again; a parent Skill isn't rated through its subskill.
- **Prep**: what the user does to get ready for one Round: its **Prep notes** and
  its **prep tasks**. Belongs to the Round and goes with it. _Fantasy: Training (Training notes,
  training tasks)._
  _(planned)_ A prep task can also belong to an Application or to neither, outside any Round's Prep.
- **Prep notes**: one plain-text note per Round, written before it ("they use Go, review
  the concurrency chapter"), up to 10,000 characters. Not the Self-rating's note, which is
  written after.
- **Prep progress**: a Round's prep tasks done out of its total ("2 of 5 done", or "Prep done"
  once all are); a Round with no prep tasks has none. Prep notes don't count. Shown on the
  Agenda and in the Round's Prep.
- **Prep task**: one thing to do before a Round ("redo the LRU cache problem"), up to
  200 characters, optionally naming the Skill it practices. Done when the user ticks it, which
  records when; unticking clears that. Listed in the order added, up to 50 per Round.
  _(planned)_ It can also belong to an Application ("build a Chrome extension") or to neither
  ("compose behavioral stories"), with an optional due date for those two.
- **Proposal** _(planned)_: something the user's Claude puts forward through the Connector for them
  to accept or dismiss: a Skill, a subskill, an Exercise, or the Skills a Round tests. It changes nothing
  until accepted, and what's accepted is the user's own. Not a Suggestion, which edits a Fork.
- **Round**: one interview within an Application, of one Interview type. An onsite of four
  back-to-back interviews is four Rounds on the same day, not one. It has a scheduled time (a
  start, and a duration when the company gave one), a due date (a take-home), or neither yet (the
  company named the step but hasn't booked it). It names up to 10 Skills it tests, picked when it's
  added (starting with the Persona's one Skill for its Interview type, when there's exactly one)
  and changed with its type and schedule later; an open Round lists them. Listed in reverse Round
  order. _Fantasy: Trial._
- **Round order**: the order an Application's Rounds happen in: dated Rounds first, a
  scheduled Round by its start and a take-home by the start of its due day in the user's time
  zone, then the rest in the order they were added. Outcome inference, the Next step and Round names
  (`Coding 2`) use it; the Application's page lists it in reverse, the latest first.
- **Self-rating**: the user's own score for a Round, given right after it, from 1 (went badly) to
  5 (went well), with a note on what went wrong (up to 2000 characters). Both are optional and
  can be changed or cleared. Immediate and per Round, where the Outcome is late and coarse.
- **Sending** (an Application): moving it out of saved. Personas first marks its Forks sent and
  freezes the draft of each kind without one, deleting its Forks' pending Suggestions; the
  Application then records them with its applied date. Moving back to saved undoes both in the same
  order: personas first, then the Application. A send that fails between the two is finished by
  sending again.
- **Session expiry**: the moment the API answers `Unauthorized` for a user the web app still
  shows as signed in. Owned by the identity module, which returns the user to sign-in with a
  notice ([ADR-0032](docs/adr/0032-web-identity-owns-session-expiry.md)).
- **Sheet**: one page of a Document's preview, drawn at the user's Paper size with the
  margins the browser prints it with, so the preview's pages are the printed ones. A preview too narrow for
  sheets reflows the text instead and shows only the page count.
- **Skill**: something the user practices ("system design", "behavioral stories"). Each user has
  one skill library, the Skills page, where they add, rename, archive and restore Skills, and each
  Skill has a page of its own; a name is up to 80
  characters, and two that differ only in case or surrounding spaces are the same Skill. An
  archived Skill can't be picked for a new prep task but still shows on the ones that name it.
  A Persona picks the Skills it needs, so practice counts for every Persona that shares a Skill.
  A Skill can be a **subskill** of one other Skill ("graphs" under "algorithms"), one
  level deep, and never moves to another; a subskill's name is unique within its Skill, so
  "caching" can sit under two Skills as two subskills, and beside a top-level "caching" too. A
  Skill under no other is **top-level**. A subskill is available only while its Skill is too. A
  Skill of the user's and the inherited one it stands for count as one Skill
  ([ADR-0138](docs/adr/0138-how-inherited-skills-resolve-match-and-hide.md)). A Persona has whole
  Skills, each with all its subskills but the ones hidden on that Persona. A Round names the Skills
  it tests: naming one that has subskills means any of them may come up, and naming subskills
  narrows it.
- **Skill tree**: every Skill a user can name, each once: the Archetype files' Skills and the
  user's own, with a Skill of theirs and the inherited one it stands for as one node, found by
  either id, and whether each is available
  ([ADR-0138](docs/adr/0138-how-inherited-skills-resolve-match-and-hide.md)). Worked out for each
  request by personas; other modules and the web app ask it rather than deciding again.
- **Suggestion**: one proposed edit to a Fork, made by the user's Claude through the
  Connector: a passage quoted from the Fork, the text to put in its place, and why, echoing the Job
  description's wording where it can, and it may quote the words of the Job description it echoes.
  A quote is checked word for word against the Job description only when the user saved it; with
  none, or only one Claude saved, it's taken as given and its card says it wasn't checked against
  the posting.
  The replacement may be empty, which deletes the passage. It may add something the Fork doesn't say
  yet, as long as it's plausible from what's there; it's then marked a **new claim**, for the user
  to check is true. A Fork can have several, which the user decides on the Application's page,
  accepting or dismissing them one at a time, or accepting all at once: **Accept all** takes them oldest first and leaves pending the new claims
  (unless the user includes them), any that no longer fit by their turn, and any that would make the
  Fork too long. Accepting replaces the quoted passage in the Fork; a Suggestion whose passage is no
  longer in the Fork exactly once **no longer fits** and can only be dismissed. The user's own edits
  to the Fork never remove one, only make it no longer fit. Claude may **replace** a
  pending Suggestion with a new one for the same part of the Fork (any part, once the old one no
  longer fits), never remove one without a replacement; the new one keeps what it replaced, and
  its card is marked as updated and shows it. It never changes the Fork by itself.
  Suggestions exist only while the Application is saved: sending deletes them, as do discarding the
  Fork and deleting the Application, and going back to saved doesn't bring them back. A resume's
  Fork holds at most 10 pending and a cover letter's 5. Every Suggestion leaves a **Suggestion
  record** without its text: whether it was for a resume or a cover letter, whether it was a new
  claim, and whether it was accepted (alone or with Accept all), dismissed, deleted unanswered
  (**expired**) or replaced by Claude.
- **Tag**: a free-form label on a Round for detail the Interview type doesn't carry ("React",
  "SQL", "live debugging"). Up to 10 per Round, each up to 40 characters; two that differ only in
  case or surrounding spaces are the same Tag.
- **Theme**: the app's personality: **Fantasy** (the default: the Knights of the Round
  Table, with heraldic colors, illustrations and a few renamed terms) or **Corporate** (plain and
  serious, every term as written here). Chosen by the user and kept with their account, so it
  follows them to every device; a new user starts in Fantasy. A Theme changes how things look
  and what a few are called, never what they do. Not the Mode.
- **Version**: a frozen copy of a Document's draft, numbered per Document (v1, v2, …)
  with an optional label of up to 80 characters. One is made automatically when an Application is
  sent with a draft whose text differs from the latest Version's (an unchanged draft reuses that
  Version, and an empty Document sends nothing), and the user can save one by hand. A Version is
  never changed or deleted; copying one to the draft is how the user goes back to it. Every
  Application that was sent points at the Versions (or Forks) it went out with; moving it back to
  saved clears them, and changing its Persona later doesn't.
