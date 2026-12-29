import type { FileSkill, FileSubskill } from './types.js';

/** Its subskills in display order, by the name the Exercises below use for them. */
const subskills = {
  rendering: { id: 'd3908a18-dbd1-40e9-9539-bb05cfc72a9f', name: 'Rendering strategies' },
  state: { id: '07cd9e95-ae38-4e7e-8ad1-4bff15ea7b3b', name: 'State management' },
  data: { id: '638d879a-6db8-42e6-91c0-0cc66fb5a6d9', name: 'Data fetching and caching' },
  performance: {
    id: '754cf927-a913-4fa3-b4d4-dbb74e397a0c',
    name: 'Performance and Core Web Vitals',
  },
  realTime: { id: 'b8eff6f9-7be2-4d5b-9628-a936cbe94993', name: 'Real-time updates' },
  offline: { id: '1b7239f5-a35c-4449-a07c-149e0dca7256', name: 'Offline and storage' },
  componentApi: { id: '407a9ddc-ab39-4710-a335-e7d28bd4073b', name: 'Component API design' },
  architecture: { id: '33ebef39-9dbe-4a75-9912-d26a6d15d269', name: 'Architecture across teams' },
} as const satisfies Record<string, FileSubskill>;

export const FRONTEND_SYSTEM_DESIGN: FileSkill = {
  id: 'cb29d633-69e5-4384-b9be-a3ebb4efa08f',
  name: 'Frontend system design',
  interviewTypes: ['system_design'],
  subskills: Object.values(subskills),
  // From easiest to hardest: the app keeps this order.
  exercises: [
    {
      id: 'fc617d8d-c4b3-4f1d-97fb-0d0d86de58b9',
      title: 'Design an image gallery',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/questions/design-an-image-gallery.md',
      subskillIds: [subskills.performance.id, subskills.componentApi.id],
    },
    {
      id: 'd7f76e3b-74de-455a-a929-5fc7968c8bf8',
      title: 'Design a toast notification system',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#component-questions',
      subskillIds: [subskills.componentApi.id, subskills.state.id],
    },
    {
      id: 'c4cfcfda-f49a-466f-ac40-6e5283cd8006',
      title: 'Design autocomplete',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/questions/design-autocomplete.md',
      subskillIds: [subskills.data.id, subskills.componentApi.id],
    },
    {
      id: 'a905e550-ab52-42af-9d1f-9bd885446469',
      title: 'Design a product page for an online store',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/questions/design-a-product-page.md',
      subskillIds: [subskills.rendering.id, subskills.performance.id],
    },
    {
      id: '269f6373-8d84-4458-8df1-208cffc47003',
      title: 'Design a multi-step form with validation and saved progress',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#component-questions',
      subskillIds: [subskills.state.id, subskills.offline.id],
    },
    {
      id: '703dd74f-dfc7-47ac-a393-5a04bf17c300',
      title: 'Design a news feed',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/questions/design-a-news-feed.md',
      subskillIds: [subskills.data.id, subskills.performance.id, subskills.state.id],
    },
    {
      id: '5d11c125-aefc-4926-89c3-aca3fa24dfea',
      title: 'Design a checkout flow',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#application-questions',
      subskillIds: [subskills.state.id, subskills.rendering.id],
    },
    {
      id: '72b3f369-cdb1-46a3-a507-98e61b8ae91d',
      title: 'Design a data table with sorting, filtering and 100,000 rows',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#component-questions',
      subskillIds: [subskills.performance.id, subskills.data.id, subskills.componentApi.id],
    },
    {
      id: 'a453485e-2de8-465e-893d-4552e07c269f',
      title: 'Design a travel search page with a map',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#application-questions',
      subskillIds: [subskills.data.id, subskills.state.id, subskills.rendering.id],
    },
    {
      id: 'da737c8f-a54b-4124-8548-69fa248eb0a2',
      title: 'Design a chat app',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/questions/design-a-chat-app.md',
      subskillIds: [subskills.realTime.id, subskills.offline.id, subskills.state.id],
    },
    {
      id: '1b360ab6-4a54-4752-8bf8-93bfa6d175ac',
      title: 'Design a real-time dashboard',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/questions/design-a-real-time-dashboard.md',
      subskillIds: [subskills.realTime.id, subskills.performance.id],
    },
    {
      id: '11e200fa-6509-43d2-94af-0c25a62fb5f2',
      title: 'Design an AI chat assistant with streamed responses',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#application-questions',
      subskillIds: [subskills.realTime.id, subskills.state.id],
    },
    {
      id: '8e8d9787-f315-4857-9435-93146aa8df29',
      title: 'Design a file uploader with progress, pause and resume',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#component-questions',
      subskillIds: [subskills.data.id, subskills.offline.id],
    },
    {
      id: '236c6642-8a2f-4372-90e5-a8f28cb22cdf',
      title: 'Design a video player',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/questions/design-a-video-player.md',
      subskillIds: [subskills.performance.id, subskills.componentApi.id],
    },
    {
      id: 'a66a67b5-9cb1-4e11-a93f-fdfc4fea757c',
      title: 'Design a kanban board with drag and drop',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#application-questions',
      subskillIds: [subskills.state.id, subskills.realTime.id],
    },
    {
      id: '07ef08d1-42a2-437f-ae7f-3ec07a81457b',
      title: 'Design an email client',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#application-questions',
      subskillIds: [subskills.data.id, subskills.offline.id, subskills.state.id],
    },
    {
      id: '254d7806-73f9-402a-820e-ecde92d00c3c',
      title: 'Design client-side error monitoring and performance reporting',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#platform-questions',
      subskillIds: [subskills.architecture.id, subskills.performance.id],
    },
    {
      id: '8e75b515-414e-40d9-922b-ad3a71b15383',
      title: 'Design a design system used by 40 teams',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/cheat-sheets/question-bank.md#platform-questions',
      subskillIds: [subskills.architecture.id, subskills.componentApi.id],
    },
    {
      id: '2550ddee-1a51-493c-b1f2-1c915aed7632',
      title: 'Split one large frontend among 10 teams',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/concepts/micro-frontends.md',
      subskillIds: [subskills.architecture.id, subskills.rendering.id],
    },
    {
      id: '1f410311-6ad1-4d8f-b7bd-5819c930370d',
      title: 'Design a collaborative editor',
      link: 'https://github.com/design-gurus/frontend-system-design-interview/blob/main/questions/design-a-collaborative-editor.md',
      subskillIds: [subskills.realTime.id, subskills.offline.id, subskills.state.id],
    },
  ],
  credits: [
    {
      name: 'Frontend System Design Interview by DesignGurus.io',
      url: 'https://github.com/design-gurus/frontend-system-design-interview',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      changes:
        'We chose 20 of its questions, shortened some titles, put them in our own order, and matched them to subskills based on its concepts.',
    },
  ],
};
