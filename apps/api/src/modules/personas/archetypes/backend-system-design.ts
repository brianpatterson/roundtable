import type { FileSkill, FileSubskill } from './types.js';

/** Its subskills in display order, by the name the Exercises below use for them. */
const subskills = {
  estimation: { id: '21b54341-90b4-4da5-b7a8-1960965e04ad', name: 'Requirements and estimation' },
  caching: { id: '9e4a6aed-3080-40f0-9a37-7660fd1c73eb', name: 'Caching and CDNs' },
  traffic: { id: '76f4a611-8ef7-443c-8078-d1fe9192b541', name: 'Load balancing and rate limiting' },
  partitioning: {
    id: '7078194e-6b1d-4926-bd29-c045118c894e',
    name: 'Partitioning and replication',
  },
  consistency: { id: '65c58b2c-5c94-47ac-af95-6f5741a6727d', name: 'Consistency and coordination' },
  messaging: { id: 'bbf02c64-4ee1-49e0-a543-8efede60d73c', name: 'Queues and stream processing' },
  realTime: { id: '9c156c7e-c70b-4fdd-a2fd-4244e9a0ea4f', name: 'Real-time delivery' },
  reliability: {
    id: 'c5670b69-bc4a-4427-98b0-0b1cda7fde30',
    name: 'Idempotency and failure handling',
  },
  search: { id: 'dd221c28-d79b-4424-8ee4-88fa7f7ff27f', name: 'Search and geospatial indexes' },
} as const satisfies Record<string, FileSubskill>;

export const BACKEND_SYSTEM_DESIGN: FileSkill = {
  id: 'e3538459-a269-4337-8cbd-b3efaa02ee95',
  name: 'Backend system design',
  interviewTypes: ['system_design'],
  subskills: Object.values(subskills),
  // From easiest to hardest: the app keeps this order.
  exercises: [
    {
      id: 'f47d198e-f0eb-4d35-8446-51bdce405b59',
      title: 'Design TinyURL',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-tinyurl.md',
      subskillIds: [subskills.estimation.id, subskills.caching.id],
    },
    {
      id: '9d4651f8-3ccb-48ba-8ce5-d495e93cf370',
      title: 'Design a system that scales to millions of users on AWS',
      link: 'https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/scaling_aws/README.md',
      subskillIds: [subskills.estimation.id, subskills.traffic.id, subskills.partitioning.id],
    },
    {
      id: '34f06a76-90ac-47dd-b69f-ac422063c921',
      title: 'Design a unique ID generator',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-unique-id-generator.md',
      subskillIds: [subskills.consistency.id, subskills.partitioning.id],
    },
    {
      id: 'c2eb2cb8-0727-4d7d-8eba-4cecc8b5f91e',
      title: 'Design a rate limiter',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-rate-limiter.md',
      subskillIds: [subskills.traffic.id, subskills.consistency.id],
    },
    {
      id: '2ab4df84-b19c-4229-bf0a-ffa6a33cdde4',
      title: 'Design an API gateway',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-api-gateway.md',
      subskillIds: [subskills.traffic.id, subskills.reliability.id],
    },
    {
      id: 'b88bb9df-35ae-432a-8aa0-a3c5f2924ceb',
      title: 'Design a notification system',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-notification-system.md',
      subskillIds: [subskills.messaging.id, subskills.reliability.id],
    },
    {
      id: 'df344d31-f2e7-4291-a303-2a49b34b8f3e',
      title: 'Design typeahead',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-typeahead-autocomplete.md',
      subskillIds: [subskills.search.id, subskills.caching.id],
    },
    {
      id: 'e7337e14-af7f-4cc6-9fd5-1886df61e0e6',
      title: 'Design Twitter',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-twitter.md',
      subskillIds: [subskills.caching.id, subskills.messaging.id, subskills.partitioning.id],
    },
    {
      id: 'd0dba958-5d67-4627-8024-eebeaa0e3989',
      title: 'Design a proximity service',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-proximity-service.md',
      subskillIds: [subskills.search.id, subskills.caching.id],
    },
    {
      id: '444b279c-1932-4255-9e56-dfcbf38f6b6e',
      title: 'Design WhatsApp',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-whatsapp.md',
      subskillIds: [subskills.realTime.id, subskills.messaging.id],
    },
    {
      id: 'adc5353e-6550-492b-a4ac-91c2d4af3c14',
      title: 'Design a distributed cache',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-distributed-cache.md',
      subskillIds: [subskills.caching.id, subskills.partitioning.id],
    },
    {
      id: 'ee019c34-9cb1-4fc2-85dd-0b37fa8a5946',
      title: 'Design a metrics and monitoring system',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-metrics-monitoring.md',
      subskillIds: [subskills.messaging.id, subskills.partitioning.id],
    },
    {
      id: '54b4ec26-1449-4fd2-8f00-93335473b9ba',
      title: 'Design YouTube',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-youtube.md',
      subskillIds: [subskills.estimation.id, subskills.caching.id, subskills.messaging.id],
    },
    {
      id: '8b38f49f-ce14-45cc-8434-51721123e4dd',
      title: 'Design a web crawler',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-web-crawler.md',
      subskillIds: [subskills.messaging.id, subskills.traffic.id, subskills.estimation.id],
    },
    {
      id: '9bb7602d-4626-43bc-92a4-6781dd9bcb6c',
      title: 'Design Ticketmaster',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-ticketmaster.md',
      subskillIds: [subskills.consistency.id, subskills.traffic.id],
    },
    {
      id: 'ebd22f96-5346-40ba-81ed-f2cd8e8e0780',
      title: 'Design a distributed job scheduler',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-distributed-job-scheduler.md',
      subskillIds: [subskills.reliability.id, subskills.consistency.id],
    },
    {
      id: '2792e755-3b01-4110-b62a-30e6fc39cb21',
      title: 'Design an ad click aggregator',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-ad-click-aggregator.md',
      subskillIds: [subskills.messaging.id, subskills.reliability.id],
    },
    {
      id: 'e6715b57-c4cb-4994-9bf0-c1bbcda26f24',
      title: 'Design a payment system',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-payment-system.md',
      subskillIds: [subskills.reliability.id, subskills.consistency.id],
    },
    {
      id: '0a2cf600-e783-4dd6-a93f-e952a64d135f',
      title: 'Design a distributed message queue',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-distributed-message-queue.md',
      subskillIds: [subskills.messaging.id, subskills.partitioning.id, subskills.consistency.id],
    },
    {
      id: '69723e95-ec11-44b6-aaa6-e32c14f6db21',
      title: 'Design ChatGPT',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/questions/design-chatgpt.md',
      subskillIds: [subskills.realTime.id, subskills.traffic.id],
    },
  ],
  credits: [
    {
      name: 'Grokking System Design by DesignGurus.io',
      url: 'https://github.com/design-gurus/grokking-system-design',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      changes:
        'We chose 19 of its questions, shortened some titles, put them in our own order, and matched them to our own subskills, which are based on its patterns.',
    },
    {
      name: 'The System Design Primer by Donne Martin',
      url: 'https://github.com/donnemartin/system-design-primer',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      changes: 'We use the title of one of its questions and link to its solution.',
    },
  ],
};
