// The `errors` namespace's English catalog (ADR-0102): what the user sees when an API call fails,
// one key per key in `@roundtable/contract/client`'s error record (`errorKeys`), nested by its dot.
// It lives in shared/, not a module, because every module shows errors. Modules show it only
// through `errorText` and `useErrorText()`.
export const en = {
  // Applications
  applicationNotFound: 'That application no longer exists.',
  tooManyApplications: 'You can have at most {{max}} applications. Delete one to add another.',
  roundNotFound: 'That round no longer exists.',
  tooManyRounds: 'An application can have at most {{max}} rounds.',
  tooManyTags: 'A round can have at most {{max}} tags.',
  prepTaskNotFound: 'That prep task no longer exists.',
  tooManyPrepTasks: 'A round can have at most {{max}} prep tasks.',
  applicationSent: 'This application was sent, so its tailored documents can no longer change.',
  applicationHasNoPersona: 'Pick a persona for this application first, to tailor its documents.',
  applicationHasForks:
    'This application has tailored documents. Discard them to change its persona.',

  // Personas
  skillNotFound: 'That skill no longer exists.',
  skillNameTaken: {
    active: 'You already have a skill with that name.',
    archived: 'You have an archived skill with that name. Restore it instead.',
  },
  tooManySkills: 'You can have at most {{max}} skills, archived ones included.',
  skillArchived: "That skill isn't available any more. Pick another.",
  skillAlreadyMatched: 'Another of your skills already stands for that one.',
  exerciseNotFound: 'That exercise no longer exists.',
  tooManyExercises: 'You can have at most {{max}} exercises, archived ones included.',
  personaNotFound: 'That persona no longer exists.',
  personaArchived: 'That persona is archived. Restore it to pick it.',
  personaNameTaken: {
    active: 'You already have a persona with that name.',
    archived: 'You have an archived persona with that name. Restore it instead.',
  },
  tooManyPersonas: 'You can have at most {{max}} personas, archived ones included.',
  tooManyPersonaSkills: 'A persona can have at most {{max}} skills.',
  archetypeNotFound: 'That archetype no longer exists.',
  losesOwnItems: 'That would leave some of your own subskills or exercises unavailable.',
  draftChanged: 'This document changed in another tab or device. Reload to see the latest.',
  documentEmpty: "There's nothing to save yet: this document is empty.",
  versionNotFound: 'Version not found.',
  tooManyVersions:
    'You can have at most {{max}} versions across all your documents. Undo the changes since the latest version to save or send it.',
  forkNotFound: 'That tailored document no longer exists.',
  forkSent: 'This tailored document was sent with the application, so it can no longer change.',
  suggestionNotFound: 'That suggestion is gone.',
  suggestionNoLongerFits: 'That suggestion no longer fits the text.',
  forkTooLong: 'Accepting that would make the text longer than {{max}} characters.',

  // Identity
  connectedAppNotFound: 'That app is no longer connected.',

  // Support
  reportRateLimited: "We've received a lot of reports in the last hour. Please try again later.",
  reportNotFound: 'That report no longer exists.',

  // A request body the contract rejects before it's sent.
  invalidInput: 'Check what you entered and try again.',
  // Any other failure, and any error that isn't an API error.
  generic: 'Something went wrong. Please try again.',
};
