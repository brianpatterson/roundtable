import type { FileSkill, FileSubskill } from './types.js';

/** Its subskills in display order, by the name the Exercises below use for them. */
const subskills = {
  semantics: { id: '0905c94c-a163-4f4d-8146-1f88c90155cd', name: 'Semantic HTML and landmarks' },
  names: { id: '7a8043a2-5f8f-49e2-af4a-c5415149897e', name: 'Labels and text alternatives' },
  keyboard: { id: 'd0dac086-7636-4932-a32b-e3aa9a117d5e', name: 'Keyboard and focus' },
  visual: { id: '865c89fe-ae71-4010-9ae6-212255585113', name: 'Color, zoom and motion' },
  forms: { id: 'cb5fcde2-ee18-4a8d-b553-50b378e0bcef', name: 'Forms and errors' },
  aria: { id: '5a7f3029-96f0-4ae1-9653-bf5e5e1cf59a', name: 'ARIA' },
  screenReaders: {
    id: '89dc07df-09fa-4a04-ba6b-bc47a7dc5058',
    name: 'Screen readers and live regions',
  },
  testing: { id: 'b1a2e1f6-449c-4da9-9c33-b50620458849', name: 'WCAG and testing' },
} as const satisfies Record<string, FileSubskill>;

export const ACCESSIBILITY: FileSkill = {
  id: '92c2cbf9-c214-442b-847b-80a21786ace2',
  name: 'Accessibility',
  interviewTypes: [],
  subskills: Object.values(subskills),
  // From easiest to hardest: the app keeps this order.
  exercises: [
    {
      id: 'cbab570b-5101-41b5-b21d-69b57949c281',
      title: 'Rebuild a page made of divs with semantic elements',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/semantic-html-first.md',
      subskillIds: [subskills.semantics.id],
    },
    {
      id: '1f26a780-6867-4c01-b0e1-4371652355e8',
      title: 'Write the alt text for a photo, an icon button, a chart and a decoration',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/text-alternatives-alt-labels.md',
      subskillIds: [subskills.names.id],
    },
    {
      id: '83f220cf-35bd-41ce-a025-ced4aad7ddfe',
      title: 'Add a skip link and landmarks to a page',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/skip-links-landmarks.md',
      subskillIds: [subskills.semantics.id, subskills.keyboard.id],
    },
    {
      id: '590401ac-3df5-4dbb-9614-bca757cdb4ce',
      title: 'Fix a color palette that fails contrast',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/color-contrast.md',
      subskillIds: [subskills.visual.id],
    },
    {
      id: 'c9d76f88-d49f-4f81-8aa8-8f4a3cb04c2f',
      title: 'Explain the four WCAG principles with a failure of each',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/wcag-pour-principles.md',
      subskillIds: [subskills.testing.id],
    },
    {
      id: '61daa9c9-b62b-47cc-a43e-f3aab1e05483',
      title: 'Use a site with only the keyboard, and fix what you can’t reach',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/keyboard-navigation-tab-order.md',
      subskillIds: [subskills.keyboard.id, subskills.testing.id],
    },
    {
      id: '37838cbc-6167-4b0b-8c53-0f2c5c5b98b9',
      title: 'Make an animated page respect reduced motion',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/reduced-motion-prefers.md',
      subskillIds: [subskills.visual.id],
    },
    {
      id: '50f8249f-a61d-453d-bd71-993909d603d0',
      title: 'Label a form and tie each error to its field',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/accessible-forms.md',
      subskillIds: [subskills.forms.id, subskills.names.id],
    },
    {
      id: '0f82d51a-1896-47c4-903e-73165b616b1d',
      title: 'Mark up a sortable data table',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/accessible-tables.md',
      subskillIds: [subskills.semantics.id, subskills.aria.id],
    },
    {
      id: 'cca8a43f-491c-4389-b3f8-e14022230418',
      title: 'Explain how an element gets its accessible name',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/the-accessibility-tree.md',
      subskillIds: [subskills.names.id, subskills.screenReaders.id],
    },
    {
      id: '85748221-ed10-456b-bbaf-18ab04f27a2c',
      title: 'Remove the ARIA that makes a page worse',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/when-not-to-use-aria.md',
      subskillIds: [subskills.aria.id, subskills.semantics.id],
    },
    {
      id: 'b97dd348-b6dd-4588-af89-719b4ff83d60',
      title: 'Finish a checkout with a screen reader and the screen off',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/screen-readers-how-they-work.md',
      subskillIds: [subskills.screenReaders.id, subskills.testing.id],
    },
    {
      id: 'db37e8d8-e0f9-4769-a548-230d60a65c65',
      title: 'Make a page work at 400% zoom',
      link: 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html',
      subskillIds: [subskills.visual.id, subskills.testing.id],
    },
    {
      id: '55b12e3e-591a-4828-8e07-5d4ae2aa46f6',
      title: 'Build tabs with arrow keys and the right roles',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/accessible-tabs.md',
      subskillIds: [subskills.aria.id, subskills.keyboard.id],
    },
    {
      id: '78f994b8-f2e4-401e-a444-545ae03e52f0',
      title: 'Announce new search results without moving focus',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/live-regions-announcements.md',
      subskillIds: [subskills.screenReaders.id, subskills.aria.id],
    },
    {
      id: 'b0547240-6f79-4212-b9f7-ac0629133399',
      title: 'Show the errors of a long form after it’s submitted',
      link: 'https://www.w3.org/WAI/tutorials/forms/notifications/',
      subskillIds: [subskills.forms.id, subskills.screenReaders.id],
    },
    {
      id: 'e5cf4cd7-9b7c-48eb-90ac-a5b066015be9',
      title: 'Build a dialog that keeps focus inside and gives it back',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/focus-trapping-modals.md',
      subskillIds: [subskills.keyboard.id, subskills.aria.id],
    },
    {
      id: 'ac18f93f-186e-4d0a-ad68-f2ed621479b2',
      title: 'Decide where focus goes after a route change and after a delete',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/focus-management.md',
      subskillIds: [subskills.keyboard.id, subskills.screenReaders.id],
    },
    {
      id: 'f144a943-1df5-4ea9-bb8a-2c9ee7ae3e96',
      title: 'Build a combobox that screen readers can use',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/11-accessibility/topics/accessible-menus-comboboxes.md',
      subskillIds: [subskills.aria.id, subskills.keyboard.id, subskills.screenReaders.id],
    },
    {
      id: '484313c2-fe92-48a4-9d1b-1d33195e1d1a',
      title: 'Audit a page against WCAG 2.2 AA and put the fixes in order',
      link: 'https://www.w3.org/WAI/WCAG22/quickref/',
      subskillIds: [subskills.testing.id],
    },
  ],
  credits: [
    {
      name: 'Frontend interview questions by sumitsingh4411 and contributors',
      url: 'https://github.com/sumitsingh4411/frontend-interview-questions',
      license: 'MIT',
      licenseUrl:
        'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/LICENSE',
      changes:
        'We link to 17 of its accessibility topics. The titles, the grouping and the other Exercises are ours.',
    },
  ],
};
