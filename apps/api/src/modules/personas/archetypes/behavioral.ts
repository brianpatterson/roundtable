import type { FileSkill, FileSubskill } from './types.js';

/** Its subskills in display order, by the name the Exercises below use for them. */
const subskills = {
  background: { id: '4fdbdb92-15ac-414a-973e-f311414ee74b', name: 'Background and motivation' },
  learning: { id: '8ae38378-5bbb-412f-b3db-e1cb02fb0848', name: 'Learning' },
  mentoring: { id: '59f38016-e04e-4ce8-aaf0-ec0e20a10ca8', name: 'Helping others grow' },
  quality: { id: '3cba50e4-85c8-4cf6-bc79-f7ba4a4e95a8', name: 'Quality and simplicity' },
  customers: { id: 'e17efc52-a021-414d-9deb-75f8ae776dd0', name: 'Customer focus' },
  ownership: { id: '0b94677f-0801-40a4-ad9a-48105ec8174f', name: 'Ownership' },
  results: { id: 'f5c5719a-faf4-444b-bf7a-a26a69764172', name: 'Delivering results' },
  failure: { id: '36692ebc-51e6-4542-b2ae-e764be3c92d4', name: 'Failure and feedback' },
  judgment: { id: 'c1506753-9d84-4755-8eb3-4f59d2a016cc', name: 'Judgment' },
  disagreement: { id: '3e98ba13-fd10-4e7f-a57c-ecc89dedc637', name: 'Disagreement' },
} as const satisfies Record<string, FileSubskill>;

export const BEHAVIORAL: FileSkill = {
  id: 'e65abd40-cdfc-4791-8fde-c683441755c9',
  name: 'Behavioral',
  interviewTypes: ['behavioral', 'hiring_manager'],
  subskills: Object.values(subskills),
  // From easiest to hardest: the app keeps this order.
  exercises: [
    {
      id: '2f7503fb-5d3f-405c-9f63-f06d013b06f2',
      title: 'Walk me through your background.',
      subskillIds: [subskills.background.id],
    },
    {
      id: '01f6df2c-a556-4f0c-bfdf-424d48ad669a',
      title: 'Why do you want to work here?',
      subskillIds: [subskills.background.id],
    },
    {
      id: 'ea95a055-76d3-4a7b-bed6-6b2098f26ebe',
      title: 'Tell me about something you had to learn quickly.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/learn-and-be-curious.md',
      subskillIds: [subskills.learning.id],
    },
    {
      id: 'c26ffd62-a753-4234-b050-4c17d0cfc76f',
      title: 'Tell me about someone you mentored. What can that person do now?',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/hire-and-develop-the-best.md',
      subskillIds: [subskills.mentoring.id],
    },
    {
      id: '02b45cba-8a73-46e9-986b-198f51d22e95',
      title: 'Tell me about a time you made something simpler.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/invent-and-simplify.md',
      subskillIds: [subskills.quality.id],
    },
    {
      id: '185acfb0-e621-40c7-a5ca-6f88eedf42bd',
      title: 'Tell me about a time you changed a plan because of customer feedback.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/customer-obsession.md',
      subskillIds: [subskills.customers.id],
    },
    {
      id: '82efc033-5589-48b5-a8aa-569694eb1631',
      title: 'Tell me about a time you took on something outside your area of responsibility.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/ownership.md',
      subskillIds: [subskills.ownership.id],
    },
    {
      id: '90e0b30a-fb25-47a3-bdca-b36a051b6eed',
      title: 'Tell me about a time you delivered a project under a tight deadline.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/deliver-results.md',
      subskillIds: [subskills.results.id],
    },
    {
      id: '36074e3f-8e48-4f93-a9bf-41d29143a78a',
      title: 'Describe the most difficult problem you have debugged.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/dive-deep.md',
      subskillIds: [subskills.learning.id, subskills.results.id],
    },
    {
      id: '36f86658-ebbb-4dd2-8de0-00dc289d356a',
      title: 'Tell me about a mistake you made.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/earn-trust.md',
      subskillIds: [subskills.failure.id],
    },
    {
      id: '82965ffe-ea0c-4edc-8f0d-a7fe43ec390b',
      title: 'Give an example of a time you had too many priorities. How did you choose?',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/deliver-results.md',
      subskillIds: [subskills.results.id, subskills.judgment.id],
    },
    {
      id: 'e8673d3d-210a-4d44-ba10-1a75b1aaaddc',
      title: 'Tell me about a time you acted without waiting for approval.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/bias-for-action.md',
      subskillIds: [subskills.ownership.id, subskills.judgment.id],
    },
    {
      id: '08d180b5-4c65-42da-a6a2-8011a4104eb5',
      title: 'Describe a time you supported a colleague who was struggling.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/strive-to-be-earths-best-employer.md',
      subskillIds: [subskills.mentoring.id],
    },
    {
      id: '5ab80095-2a5e-4b45-acda-5420e36d88ad',
      title: 'Tell me about a decision you made without all the data you wanted.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/are-right-a-lot.md',
      subskillIds: [subskills.judgment.id],
    },
    {
      id: '92bbc49a-a5d6-4545-b231-ca5da014c069',
      title: 'Describe a time you received critical feedback. What did you do with it?',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/earn-trust.md',
      subskillIds: [subskills.failure.id, subskills.learning.id],
    },
    {
      id: '36495310-dcf1-4157-b7ec-23f4b4dc3f0f',
      title: 'Tell me about a time you had to say no to a customer request.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/customer-obsession.md',
      subskillIds: [subskills.customers.id, subskills.disagreement.id],
    },
    {
      id: 'cd1033b6-497f-4d8e-bc40-1e18fe3cb6da',
      title: 'Tell me about a time you did not meet a goal.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/deliver-results.md',
      subskillIds: [subskills.failure.id, subskills.results.id],
    },
    {
      id: 'e84b6ab5-44a7-47cf-8d1c-e4f0410229c3',
      title: 'How do you balance quality against a deadline? Give a specific example.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/insist-on-the-highest-standards.md',
      subskillIds: [subskills.quality.id, subskills.judgment.id],
    },
    {
      id: 'f0245b7e-0d08-49c0-a71a-5ae0a0076e8f',
      title: 'Tell me about a time you disagreed with your manager.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/have-backbone-disagree-and-commit.md',
      subskillIds: [subskills.disagreement.id],
    },
    {
      id: 'cde680f7-cfe0-4346-ac8d-2185e9e50e6e',
      title: 'Tell me about a time you committed to a decision you did not agree with.',
      link: 'https://github.com/design-gurus/amazon-leadership-principles/blob/main/principles/have-backbone-disagree-and-commit.md',
      subskillIds: [subskills.disagreement.id, subskills.ownership.id],
    },
  ],
  credits: [
    {
      name: 'Amazon Leadership Principles by DesignGurus.io',
      url: 'https://github.com/design-gurus/amazon-leadership-principles',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      changes:
        'We chose 18 of its questions, put them in our own order, and grouped them by what any company asks about instead of by principle. The other questions are ours.',
    },
  ],
};
