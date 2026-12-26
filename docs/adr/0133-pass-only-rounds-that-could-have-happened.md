# 0133. Pass an earlier Round only if it could already have happened

- **Status:** Accepted
- **Date:** 2026-12-26

Amends [ADR-0061](0061-inferred-round-outcomes.md): its rule for adding a Round. The rest of it
stands, a rejection's rule included.

## Context

Adding a Round passes the pending ones before it, because being invited to the next one suggests
they went well (ADR-0061). That doesn't hold for a Round that hasn't happened yet. When a company
schedules a whole interview loop at once, adding its second Round marked the first
`Passed (inferred)` days before it took place, and the Next step, which prepares the user for the
first pending Round still to come, skipped it (#849).

## Options considered

1. **Let the Next step accept an inferred Outcome on an unfinished Round.** Only the web app
   changes. But the list still says the user passed an interview they haven't had, and everything
   else that reads Outcomes, such as the planned pass rates, would need the same exception.
2. **Infer only for Rounds that could already have happened (chosen).** The API compares each
   earlier Round with the time the new one is added. The stored Outcome is right, so nothing that
   reads it needs an exception.

## Decision

Adding a Round passes an earlier one that ADR-0061's rule would pass only if it also isn't
scheduled, or is dated and finished when the new Round is added. Finished has one definition,
`isFinished` in the contract, which the Next step uses too: a scheduled Round once its end has
passed (its start, without a duration), a take-home once its due day is over in the user's time
zone.

## Consequences

- A loop scheduled at once stays pending, and the Next step names its first Round.
- Nothing passes those Rounds once they do happen, unless another Round is added later or the user
  sets their Outcome.
- Outcomes an earlier release inferred too soon stay as stored: they can't be told from right ones
  once the Round is over. `isCurrentRound` still opens the next dated Round when its Outcome is
  inferred, for those.
- The rule reads the API's clock, so a test of it sets the time.
