import type { FileSkill, FileSubskill } from './types.js';

/** Its subskills in display order, by the name the Exercises below use for them. */
const subskills = {
  modeling: { id: 'b9c834cf-9374-4835-b9b3-f6ff22c0548b', name: 'Classes and relationships' },
  interfaces: {
    id: '991ced42-6e39-42f6-9bd8-eacb42b9ad53',
    name: 'Interfaces and SOLID principles',
  },
  patterns: { id: '9a5c1c94-09f4-438f-96a6-0e15f8d0591e', name: 'Design patterns' },
  stateMachines: { id: '5a34ad65-3a81-4218-8dbb-db7479189c86', name: 'State machines' },
  dataStructures: { id: '4bade13e-04e3-42dc-b065-f5fc0418991f', name: 'Data structures' },
  concurrency: { id: '0932b2f1-1f78-43f5-93ab-1e0713b7e1d0', name: 'Concurrency' },
} as const satisfies Record<string, FileSubskill>;

export const LOW_LEVEL_DESIGN: FileSkill = {
  id: 'e064cb0c-b412-43bf-8b54-d170b8dc5d31',
  name: 'Low-level design',
  interviewTypes: ['low_level_design', 'coding'],
  subskills: Object.values(subskills),
  // From easiest to hardest: the app keeps this order.
  exercises: [
    {
      id: 'ce6b9471-1973-4d51-bc59-0059df4031a5',
      title: 'Design a deck of cards',
      link: 'https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/deck_of_cards/deck_of_cards.ipynb',
      subskillIds: [subskills.modeling.id],
    },
    {
      id: '18937ab5-817a-4397-b589-55d169747d04',
      title: 'Design a hash map',
      link: 'https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/hash_table/hash_map.ipynb',
      subskillIds: [subskills.dataStructures.id],
    },
    {
      id: '5cec7762-3742-4b74-8feb-893dfc56213a',
      title: 'Model a game of tic-tac-toe for any board size',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/tic-tac-toe.md',
      subskillIds: [subskills.modeling.id, subskills.dataStructures.id],
    },
    {
      id: 'f24ab951-b8e6-4848-a41e-bf3e7f866986',
      title: 'Design a parking lot',
      link: 'https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/parking_lot/parking_lot.ipynb',
      subskillIds: [subskills.modeling.id, subskills.interfaces.id],
    },
    {
      id: '793d108a-5216-40bd-94f1-20c2388a2d34',
      title: 'Design a least recently used cache',
      link: 'https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/lru_cache/lru_cache.ipynb',
      subskillIds: [subskills.dataStructures.id, subskills.concurrency.id],
    },
    {
      id: '9df811a3-b38a-4f5d-a2c5-2a773d74cddc',
      title: 'Model a vending machine that takes coins and gives change',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/vending-machine.md',
      subskillIds: [subskills.stateMachines.id],
    },
    {
      id: 'cf929292-bea4-4637-b7ed-9ec4bf45efbd',
      title: 'Control the lights at a crossroads',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/traffic-signal.md',
      subskillIds: [subskills.stateMachines.id, subskills.patterns.id],
    },
    {
      id: 'cf96cac1-480a-41d3-9e36-33207a41830c',
      title: 'Write a logger that can send to several places',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/logging-framework.md',
      subskillIds: [subskills.patterns.id, subskills.interfaces.id],
    },
    {
      id: '14173937-ede7-4df0-9a7b-2525854903d0',
      title: 'Lend, return and reserve a library’s books',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/library-management-system.md',
      subskillIds: [subskills.modeling.id, subskills.interfaces.id],
    },
    {
      id: '8d11ea5f-746b-4354-ba49-47c1cd521716',
      title: 'Design a call center',
      link: 'https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/call_center/call_center.ipynb',
      subskillIds: [subskills.modeling.id, subskills.patterns.id],
    },
    {
      id: '265dbfec-ebe4-49fb-9486-800a9100ced6',
      title: 'Split shared expenses among friends',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/splitwise.md',
      subskillIds: [subskills.modeling.id, subskills.patterns.id],
    },
    {
      id: '641f8b0d-0b05-441c-bcca-6b27c60f1051',
      title: 'Take a cash machine from card in to cash out',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/atm.md',
      subskillIds: [subskills.stateMachines.id, subskills.interfaces.id],
    },
    {
      id: '5a3b03d6-230e-4dbf-868b-01c6d6e4085c',
      title: 'Design a chat server',
      link: 'https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/online_chat/online_chat.ipynb',
      subskillIds: [subskills.modeling.id, subskills.concurrency.id],
    },
    {
      id: '076f3c43-c2c8-4cff-a6f9-79e613f60e94',
      title: 'Deliver messages to a topic’s subscribers, in one process',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/pub-sub-system.md',
      subskillIds: [subskills.patterns.id, subskills.concurrency.id],
    },
    {
      id: '2b5ee3bd-801b-449a-a4db-46d8061148eb',
      title: 'Model chess, with every piece’s moves',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/chess-game.md',
      subskillIds: [subskills.modeling.id, subskills.interfaces.id],
    },
    {
      id: 'ca8019fd-3eed-4931-bf4c-f26848f6c569',
      title: 'Sell cinema seats without selling one twice',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/movie-ticket-booking-system.md',
      subskillIds: [subskills.concurrency.id, subskills.modeling.id],
    },
    {
      id: 'c0c8999e-3116-4b3f-89f1-c1b12b8df47a',
      title: 'Run an auction that closes on time with bids still arriving',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/online-auction-system.md',
      subskillIds: [subskills.concurrency.id, subskills.stateMachines.id],
    },
    {
      id: 'd576cd18-b3d8-4c2d-bb49-2724e83829cb',
      title: 'Dispatch several elevators in one building',
      link: 'https://github.com/ashishps1/awesome-low-level-design/blob/main/problems/elevator-system.md',
      subskillIds: [subskills.stateMachines.id, subskills.patterns.id, subskills.concurrency.id],
    },
  ],
  credits: [
    {
      name: 'The System Design Primer by Donne Martin',
      url: 'https://github.com/donnemartin/system-design-primer',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      changes:
        'We use the titles of 6 of its object-oriented design questions, put in our own order, and link to its solutions. The other titles are ours.',
    },
  ],
};
