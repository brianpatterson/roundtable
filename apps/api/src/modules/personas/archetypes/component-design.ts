import type { FileSkill, FileSubskill } from './types.js';

/** Its subskills in display order, by the name the Exercises below use for them. */
const subskills = {
  componentApi: { id: '285fa34c-4147-43e8-bee2-58967f97dc0b', name: 'Component APIs' },
  state: { id: '23d88858-f2e8-4bb1-a8e6-f0196ef91ec5', name: 'State and data flow' },
  keyboard: { id: '8cba74ea-ddf7-4135-9444-f2e990756241', name: 'Keyboard and focus' },
  forms: { id: '2ead52e5-0275-4e10-b11d-1004d429d0de', name: 'Forms and inputs' },
  overlays: { id: 'a6b0d790-c771-44d4-86bc-d4b45f0ca020', name: 'Overlays and positioning' },
  asyncData: { id: '2528b8d3-a52a-4825-957a-1b82d28bcfd2', name: 'Async data and race conditions' },
  largeLists: { id: 'bd9c929e-341c-4eca-9812-9e5c157333a7', name: 'Large lists and tables' },
  pointer: { id: '4befe188-3f7d-4e85-9d3b-5f0164e47cbe', name: 'Drag and pointer input' },
} as const satisfies Record<string, FileSubskill>;

export const COMPONENT_DESIGN: FileSkill = {
  id: '03da9f7b-9ad0-4936-ad63-e0f1765661f8',
  name: 'Component design',
  interviewTypes: ['low_level_design', 'coding'],
  subskills: Object.values(subskills),
  // From easiest to hardest: the app keeps this order.
  exercises: [
    {
      id: '8788a14e-6f2e-40ac-ac4a-412141cd703a',
      title: 'Build a to-do list with filters',
      subskillIds: [subskills.state.id],
    },
    {
      id: '5dca3164-621e-41de-8003-10393e5f3e3d',
      title: 'Build an accordion',
      link: 'https://www.w3.org/WAI/ARIA/apg/patterns/accordion/',
      subskillIds: [subskills.componentApi.id, subskills.keyboard.id],
    },
    {
      id: '77b810a8-f2e1-4743-9880-abea89587759',
      title: 'Build tabs',
      link: 'https://www.w3.org/WAI/ARIA/apg/patterns/tabs/',
      subskillIds: [subskills.componentApi.id, subskills.keyboard.id],
    },
    {
      id: '48b6e761-cb82-4a56-b7c9-7cfa8dd77e89',
      title: 'Build a star rating',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/16-machine-coding/star-rating.md',
      subskillIds: [subskills.forms.id, subskills.keyboard.id, subskills.pointer.id],
    },
    {
      id: 'a32bd49f-e301-4458-ac26-8362d0908aad',
      title: 'Build a one-time code input',
      subskillIds: [subskills.forms.id, subskills.keyboard.id],
    },
    {
      id: '47fcc9f0-22db-45b7-9565-7bbcaa0bdfe3',
      title: 'Build a form with validation',
      link: 'https://developer.mozilla.org/en-US/docs/Web/HTML/Guides/Constraint_validation',
      subskillIds: [subskills.forms.id, subskills.state.id],
    },
    {
      id: '542bb3f1-3c7a-4037-be57-10c561530570',
      title: 'Build an accessible modal dialog',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/16-machine-coding/modal-dialog.md',
      subskillIds: [subskills.overlays.id, subskills.keyboard.id],
    },
    {
      id: 'bfa918c1-5fa3-4fbf-9fed-d938b21b7e30',
      title: 'Build nested comments',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/16-machine-coding/nested-comments.md',
      subskillIds: [subskills.state.id, subskills.componentApi.id],
    },
    {
      id: 'e428c75c-40ec-449c-856f-de54b000c8f7',
      title: 'Build a carousel',
      link: 'https://www.w3.org/WAI/ARIA/apg/patterns/carousel/',
      subskillIds: [subskills.componentApi.id, subskills.state.id],
    },
    {
      id: '0acdc94d-8c84-405d-bb26-bb669068c1af',
      title: 'Build a toast system',
      subskillIds: [subskills.overlays.id, subskills.state.id, subskills.componentApi.id],
    },
    {
      id: '56c173c4-84f0-46cc-83a6-d7d51cddd41f',
      title: 'Build an autocomplete',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/16-machine-coding/autocomplete-component.md',
      subskillIds: [subskills.asyncData.id, subskills.keyboard.id],
    },
    {
      id: '91a3bc02-bdb5-4861-9f4c-30c3052e0c4f',
      title: 'Build an infinite scrolling list',
      link: 'https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API',
      subskillIds: [subskills.asyncData.id, subskills.largeLists.id],
    },
    {
      id: '7190aae0-59ba-49ec-865d-889968a026bb',
      title: 'Build a range slider with two thumbs',
      link: 'https://www.w3.org/WAI/ARIA/apg/patterns/slider-multithumb/',
      subskillIds: [subskills.pointer.id, subskills.forms.id],
    },
    {
      id: '7bb03670-cde5-4fff-91de-2a59dfff8c29',
      title: 'Build a tree view with three-state checkboxes',
      link: 'https://www.w3.org/WAI/ARIA/apg/patterns/treeview/',
      subskillIds: [subskills.state.id, subskills.keyboard.id],
    },
    {
      id: 'c1e60822-06cb-479c-a5d5-bdc086ae1139',
      title: 'Build a multi-select with search',
      link: 'https://www.w3.org/WAI/ARIA/apg/patterns/combobox/',
      subskillIds: [subskills.forms.id, subskills.overlays.id, subskills.keyboard.id],
    },
    {
      id: '2991205b-b552-47a6-84bd-96be7f0e0ccb',
      title: 'Build a virtualized list',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/06-react/build-a-virtualized-list.md',
      subskillIds: [subskills.largeLists.id],
    },
    {
      id: '76b4eec0-c3e6-4ffb-b71d-30538dfc709a',
      title: 'Build a command palette',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/16-machine-coding/command-palette.md',
      subskillIds: [subskills.overlays.id, subskills.keyboard.id, subskills.asyncData.id],
    },
    {
      id: 'ff231f6d-fe06-4007-aa91-aa1bc97c273b',
      title: 'Build a date picker',
      link: 'https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/examples/datepicker-dialog/',
      subskillIds: [subskills.overlays.id, subskills.forms.id, subskills.keyboard.id],
    },
    {
      id: 'fe9bda30-63e5-4976-b839-1cc4d4379ecb',
      title: 'Build a sortable, virtualized data grid',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/16-machine-coding/data-grid.md',
      subskillIds: [subskills.largeLists.id, subskills.componentApi.id],
    },
    {
      id: '55876d51-a9d7-485f-944a-9d7eeb955b56',
      title: 'Build a kanban board with drag and drop',
      link: 'https://github.com/sumitsingh4411/frontend-interview-questions/blob/main/16-machine-coding/kanban-drag-and-drop.md',
      subskillIds: [subskills.pointer.id, subskills.state.id],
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
        'We chose from its component exercises, reworded their titles, put them in our own order and matched them to our own subskills. Some links go elsewhere.',
    },
  ],
};
