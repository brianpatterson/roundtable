import { MutationCache, QueryClient } from '@tanstack/react-query';
import type { Document, Fork } from '@roundtable/contract';
import { makeApiClient } from '@roundtable/contract/client';
import { describe, expect, it, vi } from 'vitest';
import { isUnauthorized } from '../../shared/api-errors';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { SAVE_DELAY_MS, createDrafts, type Clock, type Draft, type OpenOptions } from './draft';
import { documentQueryKey } from './queries';

// The Draft through its interface, against the in-memory API (ADR-0071), which keeps Documents'
// revisions like the API: a save from an old revision is `DraftChanged`. Time passes only when a
// test moves the clock, so no test waits for the save delay.
const fake = setUpFakeApi();

const api = makeApiClient({ baseUrl: 'http://localhost', fetch: fake.fetch });

/** A clock that moves only when told to. */
function testClock() {
  let now = 0;
  let timers: { at: number; callback: () => void }[] = [];

  const clock: Clock = {
    after: (ms, callback) => {
      const timer = { at: now + ms, callback };

      timers.push(timer);

      return () => {
        timers = timers.filter((t) => t !== timer);
      };
    },
  };

  /** Moves the clock `ms` on, running every timer that comes due. */
  const advance = (ms: number) => {
    now += ms;

    const due = timers.filter((t) => t.at <= now);

    timers = timers.filter((t) => t.at > now);

    for (const timer of due) timer.callback();
  };

  return { clock, advance };
}

/** A Persona whose resume draft is `text` (unsaved when empty), and the app's Drafts. */
function setUp(text = '') {
  const persona = fake.seedPersona();

  if (text !== '') fake.seedDocument(persona.id, 'resume', text);

  const queryClient = new QueryClient();
  const { clock, advance } = testClock();
  const drafts = createDrafts({ api, queryClient, clock });

  /** A Draft opened on the resume as the API holds it now, as an editor opens on it. */
  const open = async (options?: OpenOptions) =>
    drafts.open(await api.getDocument(persona.id, 'resume'), options);

  const cached = () => queryClient.getQueryData<Document>(documentQueryKey(persona.id, 'resume'));

  return { persona, drafts, open, advance, cached };
}

const settled = (draft: Draft<Document> | Draft<Fork>) =>
  vi.waitFor(() => expect(draft.getState().status).not.toBe('saving'));

describe('Draft: autosave', () => {
  it('saves once, a delay after the last edit, from the revision it opened on', async () => {
    const { persona, open, advance, cached } = setUp('Hi');
    const draft = await open();

    draft.edit('Hi A');
    advance(SAVE_DELAY_MS - 1);
    draft.edit('Hi Ada');
    advance(SAVE_DELAY_MS - 1);

    expect(draft.getState()).toEqual({
      text: 'Hi Ada',
      status: undefined,
      changedElsewhere: false,
    });
    expect(fake.received('documents.put')).toEqual([]);

    advance(1);

    expect(draft.getState().status).toBe('saving');
    await settled(draft);
    expect(draft.getState().status).toBe('saved');
    expect(fake.received('documents.put')).toEqual([{ text: 'Hi Ada', revision: 1 }]);
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: 'Hi Ada', revision: 2 });
    expect(cached()).toMatchObject({ text: 'Hi Ada', revision: 2 });
  });

  it('tells its subscribers each change of state', async () => {
    const { open, advance } = setUp();
    const draft = await open();
    const seen: unknown[] = [];

    draft.subscribe(() => seen.push(draft.getState().status));
    draft.edit('A');
    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(seen).toEqual([undefined, 'saving', 'saved']);
  });

  it('saves nothing when the text is back to what the server holds', async () => {
    const { open, advance } = setUp('Hi');
    const draft = await open();

    draft.edit('Hi!');
    draft.edit('Hi');
    advance(SAVE_DELAY_MS);

    expect(fake.received('documents.put')).toEqual([]);
    expect(draft.hasUnsavedChanges()).toBe(false);
  });

  it('sends an edit made during a save after it, from the revision it returned', async () => {
    const { persona, open, advance } = setUp();
    const draft = await open();
    const release = fake.hold('documents.put');
    draft.edit('A');
    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));

    draft.edit('AB');
    advance(SAVE_DELAY_MS);
    // One save at a time: the second waits for the first's answer.
    expect(fake.received('documents.put')).toHaveLength(1);

    release();
    await vi.waitFor(() => expect(draft.getState().status).toBe('saved'));

    expect(fake.received('documents.put')).toEqual([
      { text: 'A', revision: 0 },
      { text: 'AB', revision: 1 },
    ]);
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: 'AB', revision: 2 });
  });

  it('reports a failed save, says so, keeps the text and tries again on the next pause', async () => {
    const { persona, open, advance } = setUp();
    const onSaveFailed = vi.fn();
    const draft = await open({ onSaveFailed });

    fake.on('documents.put', serverError);
    draft.edit('Ada');
    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(draft.getState()).toEqual({ text: 'Ada', status: 'failed', changedElsewhere: false });
    expect(onSaveFailed).toHaveBeenCalledOnce();
    expect(onSaveFailed.mock.calls[0]?.[0]).toHaveProperty(
      'message',
      'Something went wrong. Please try again.',
    );

    fake.off('documents.put');
    draft.edit('Ada!');
    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(draft.getState().status).toBe('saved');
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: 'Ada!', revision: 1 });
  });

  it('says a save failed when it was opened without onSaveFailed', async () => {
    const { open, advance } = setUp();
    const draft = await open();

    fake.on('documents.put', serverError);
    draft.edit('Ada');
    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(draft.getState()).toEqual({ text: 'Ada', status: 'failed', changedElsewhere: false });
  });

  it('says nothing is saved when the text moved on while the save was sent', async () => {
    const { open, cached } = setUp();
    const draft = await open();
    const release = fake.hold('documents.put');
    draft.edit('A');
    draft.flush();
    await vi.waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));

    draft.edit('AB');
    release();
    await vi.waitFor(() => expect(cached()?.text).toBe('A'));

    expect(draft.getState()).toEqual({ text: 'AB', status: undefined, changedElsewhere: false });
    expect(draft.hasUnsavedChanges()).toBe(true);
  });

  it('still waits for the pause before sending an edit made during a later save', async () => {
    const { persona, open, advance, cached } = setUp();
    const draft = await open();
    // A save asked for while one is sent goes out once that one lands,
    const releaseFirst = fake.hold('documents.put');
    draft.edit('A');
    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));
    draft.edit('AB');
    advance(SAVE_DELAY_MS);
    releaseFirst();
    await vi.waitFor(() => expect(draft.getState().status).toBe('saved'));

    // but an edit made during a later save waits for its own pause.
    const releaseSecond = fake.hold('documents.put');
    draft.edit('ABC');
    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(fake.received('documents.put')).toHaveLength(3));
    draft.edit('ABCD');
    releaseSecond();
    await vi.waitFor(() => expect(cached()?.text).toBe('ABC'));

    expect(fake.received('documents.put')).toHaveLength(3);

    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(draft.getState().status).toBe('saved'));

    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: 'ABCD', revision: 4 });
  });

  it('stops telling a subscriber once it unsubscribes', async () => {
    const { open } = setUp();
    const draft = await open();
    const subscriber = vi.fn();

    const unsubscribe = draft.subscribe(subscriber);

    unsubscribe();
    draft.edit('A');

    expect(subscriber).not.toHaveBeenCalled();
  });
});

// An ended session is the shell's: it hears every write's failure through the app's MutationCache.
describe('Draft: the session ended', () => {
  /** Drafts whose app cache records every failed write, as the shell's hears them. */
  function setUpHeard() {
    const persona = fake.seedPersona();
    const heard: Error[] = [];

    const queryClient = new QueryClient({
      mutationCache: new MutationCache({ onError: (error) => void heard.push(error) }),
    });

    const { clock, advance } = testClock();
    const drafts = createDrafts({ api, queryClient, clock });

    const open = async (options?: OpenOptions) =>
      drafts.open(await api.getDocument(persona.id, 'resume'), options);

    return { heard, open, advance };
  }

  const unauthorized = () => fake.calls().filter((call) => call.status === 401);

  it('tells the app cache, not the page, and sends nothing more', async () => {
    const { heard, open, advance } = setUpHeard();
    const onSaveFailed = vi.fn();
    const draft = await open({ onSaveFailed });

    fake.endSession();
    draft.edit('Ada');
    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(heard).toHaveLength(1));
    await settled(draft);

    expect(heard.map(isUnauthorized)).toEqual([true]);
    expect(onSaveFailed).not.toHaveBeenCalled();
    expect(draft.getState()).toEqual({ text: 'Ada', status: undefined, changedElsewhere: false });

    draft.edit('Ada!');
    advance(SAVE_DELAY_MS * 5);
    draft.flush();

    expect(await draft.saveNow()).toBe(false);
    expect(unauthorized()).toHaveLength(1);
  });

  it('tells the app cache of any other failure too, and the page, and tries again', async () => {
    const { heard, open, advance } = setUpHeard();
    const onSaveFailed = vi.fn();
    const draft = await open({ onSaveFailed });

    fake.on('documents.put', serverError);
    draft.edit('Ada');
    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(heard).toHaveLength(1);
    expect(onSaveFailed).toHaveBeenCalledOnce();

    draft.edit('Ada!');
    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(fake.received('documents.put')).toHaveLength(2);
  });
});

describe('Draft: changed elsewhere', () => {
  it('stops on DraftChanged and saves nothing more until reload, then saves from the latest', async () => {
    const { persona, open, advance, cached } = setUp();
    const onSaveFailed = vi.fn();
    const draft = await open({ onSaveFailed });

    // Another tab saves first, so this Draft's save is from an old revision.
    fake.seedDocument(persona.id, 'resume', 'From the other tab');
    draft.edit('Mine');
    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(draft.getState().changedElsewhere).toBe(true));

    expect(draft.getState()).toEqual({ text: 'Mine', status: undefined, changedElsewhere: true });
    expect(onSaveFailed).not.toHaveBeenCalled();

    draft.edit('Mine, more');
    advance(SAVE_DELAY_MS * 5);
    draft.flush();

    expect(fake.received('documents.put')).toHaveLength(1);
    expect(draft.hasUnsavedChanges()).toBe(true);

    await draft.reload();

    expect(draft.getState()).toEqual({
      text: 'From the other tab',
      status: undefined,
      changedElsewhere: false,
    });
    expect(cached()).toMatchObject({ text: 'From the other tab', revision: 1 });

    draft.edit('From the other tab!');
    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(draft.getState().status).toBe('saved');
    expect(fake.document(persona.id, 'resume')).toMatchObject({
      text: 'From the other tab!',
      revision: 2,
    });
  });

  it('waits for the pause after a reload before sending an edit made during a save', async () => {
    const { persona, open, advance, cached } = setUp('Hi');
    const draft = await open();
    await draft.reload();

    const release = fake.hold('documents.put');
    draft.edit('Hi A');
    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));
    draft.edit('Hi Ada');
    release();
    await vi.waitFor(() => expect(cached()?.text).toBe('Hi A'));

    expect(fake.received('documents.put')).toHaveLength(1);

    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(draft.getState().status).toBe('saved'));

    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: 'Hi Ada', revision: 3 });
  });

  it('sends nothing on the pause an edit made before a reload was waiting for', async () => {
    const { open, advance, cached } = setUp('Hi');
    const draft = await open();
    const release = fake.hold('documents.put');
    draft.edit('Hi A');
    draft.flush();
    await vi.waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));

    // An edit made during the save waits for its pause, and a reload reads before the save lands.
    draft.edit('Hi AB');
    await draft.reload();
    release();
    await vi.waitFor(() => expect(cached()?.text).toBe('Hi A'));

    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(draft.getState().status).toBeUndefined();
    expect(fake.received('documents.put')).toEqual([{ text: 'Hi A', revision: 1 }]);
  });

  it('keeps the edit when reloading fails', async () => {
    const { open } = setUp();
    const draft = await open();

    draft.edit('Mine');
    fake.on('documents.get', serverError);

    await expect(draft.reload()).rejects.toThrow('Something went wrong. Please try again.');
    expect(draft.getState().text).toBe('Mine');
  });
});

describe('Draft: saveNow', () => {
  it('saves the pending edit at once, without waiting for the pause', async () => {
    const { persona, open } = setUp();
    const draft = await open();

    draft.edit('Ada');

    expect(await draft.saveNow()).toBe(true);
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: 'Ada', revision: 1 });
  });

  it('answers true at once when there is nothing to save', async () => {
    const { open } = setUp('Hi');
    const draft = await open();

    expect(await draft.saveNow()).toBe(true);
    expect(fake.received('documents.put')).toEqual([]);
  });

  it('waits for the save in flight, and then for the edits made while it waited', async () => {
    const { persona, open } = setUp();
    const draft = await open();
    const release = fake.hold('documents.put');
    draft.edit('Ada');

    const saving = draft.saveNow();

    await vi.waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));
    draft.edit('Ada!');
    release();

    expect(await saving).toBe(true);
    expect(fake.received('documents.put')).toEqual([
      { text: 'Ada', revision: 0 },
      { text: 'Ada!', revision: 1 },
    ]);
    expect(fake.document(persona.id, 'resume')?.text).toBe('Ada!');
  });

  it('answers false when the save failed', async () => {
    const { open } = setUp();
    const onSaveFailed = vi.fn();
    const draft = await open({ onSaveFailed });

    fake.on('documents.put', serverError);
    draft.edit('Ada');

    expect(await draft.saveNow()).toBe(false);
    expect(onSaveFailed).toHaveBeenCalledOnce();
    expect(fake.received('documents.put')).toHaveLength(1);
  });

  it('answers false when the draft changed elsewhere', async () => {
    const { persona, open } = setUp();
    const draft = await open();

    fake.seedDocument(persona.id, 'resume', 'From the other tab');
    draft.edit('Mine');

    expect(await draft.saveNow()).toBe(false);
    expect(draft.getState().changedElsewhere).toBe(true);
  });
});

describe('Draft: leaving', () => {
  it('saves at once on flush, and has unsaved changes until the save lands', async () => {
    const { persona, open } = setUp();
    const draft = await open();
    expect(draft.hasUnsavedChanges()).toBe(false);

    const release = fake.hold('documents.put');
    draft.edit('Ada');

    expect(draft.hasUnsavedChanges()).toBe(true);

    draft.flush();
    await vi.waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));

    expect(draft.hasUnsavedChanges()).toBe(true);

    release();
    await settled(draft);

    expect(draft.hasUnsavedChanges()).toBe(false);
    expect(fake.document(persona.id, 'resume')?.text).toBe('Ada');
  });
});

describe('Drafts: isSaving', () => {
  it('is true while a save of that draft is sent, and false once it has landed in the cache', async () => {
    const { persona, drafts, open, cached } = setUp();
    const draft = await open();
    const seen: [boolean, number | undefined][] = [];

    drafts.subscribe(() => seen.push([drafts.isSaving(persona.id, 'resume'), cached()?.revision]));
    const release = fake.hold('documents.put');
    draft.edit('Ada');
    draft.flush();

    expect(drafts.isSaving(persona.id, 'resume')).toBe(true);
    expect(drafts.isSaving(persona.id, 'cover-letter')).toBe(false);

    release();
    await vi.waitFor(() => expect(drafts.isSaving(persona.id, 'resume')).toBe(false));

    // The cache held the saved draft by the time it stopped saving.
    expect(seen).toEqual([
      [true, undefined],
      [false, 1],
    ]);
  });

  it('stops telling a listener once it unsubscribes', async () => {
    const { drafts, open } = setUp();
    const draft = await open();
    const listener = vi.fn();

    const unsubscribe = drafts.subscribe(listener);

    unsubscribe();
    draft.edit('Ada');
    draft.flush();
    await settled(draft);

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('Draft: discard', () => {
  it('drops the pending edit, saves nothing more, and has nothing unsaved', async () => {
    const { open, advance } = setUp('Hi');
    const draft = await open();

    draft.edit('Hi Ada');
    draft.discard();
    advance(SAVE_DELAY_MS);
    draft.flush();

    expect(fake.received('documents.put')).toEqual([]);
    expect(draft.hasUnsavedChanges()).toBe(false);
    expect(await draft.saveNow()).toBe(false);
  });
});

const FORK_KEY = ['applications', 'test', 'forks', 'resume'] as const;

/** A saved Application with a resume Fork of `text`, and the app's Drafts. */
function setUpFork(text = 'Tailored') {
  const persona = fake.seedPersona();
  const version = fake.seedVersion(persona.id, 'resume', 'From v1');
  const application = fake.seedApplication({ status: 'saved', personaId: persona.id });

  const fork = fake.seedFork(application.id, 'resume', version.id, text);

  const queryClient = new QueryClient();
  const { clock, advance } = testClock();
  const drafts = createDrafts({ api, queryClient, clock });

  const open = async (options?: OpenOptions) =>
    drafts.openFork(await api.getFork(application.id, 'resume'), FORK_KEY, options);

  const cached = () => queryClient.getQueryData<Fork>(FORK_KEY);

  return { application, fork, drafts, open, advance, cached };
}

// A Fork is saved by the same Draft, through its own endpoints and under the key it's opened with.
describe('Draft: a Fork', () => {
  it('saves it a delay after the last edit, from its revision, and caches it under its key', async () => {
    const { application, drafts, open, advance, cached } = setUpFork();
    const draft = await open();

    draft.edit('Tailored for Acme');
    advance(SAVE_DELAY_MS);

    expect(drafts.isForkSaving(application.id, 'resume')).toBe(true);
    expect(drafts.isForkSaving(application.id, 'cover-letter')).toBe(false);
    await settled(draft);

    expect(draft.getState().status).toBe('saved');
    expect(drafts.isForkSaving(application.id, 'resume')).toBe(false);
    expect(fake.received('applications.putFork')).toEqual([
      { text: 'Tailored for Acme', revision: 1 },
    ]);
    expect(fake.received('documents.put')).toEqual([]);
    expect(fake.fork(application.id, 'resume')).toMatchObject({
      text: 'Tailored for Acme',
      revision: 2,
    });
    expect(cached()).toMatchObject({ text: 'Tailored for Acme', revision: 2 });
  });

  it('stops on DraftChanged, and Reload reads the Fork again', async () => {
    const { application, fork, open, advance, cached } = setUpFork();
    const draft = await open();

    // Another tab saves first, so this Draft's save is from an old revision.
    fake.seedFork(application.id, 'resume', fork.versionId, 'From the other tab');

    draft.edit('Mine');
    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(draft.getState().changedElsewhere).toBe(true));

    await draft.reload();

    expect(draft.getState()).toEqual({
      text: 'From the other tab',
      status: undefined,
      changedElsewhere: false,
    });
    expect(cached()).toMatchObject({ text: 'From the other tab', revision: 2 });
  });

  it.each([
    [
      'ForkSent',
      'This tailored document was sent with the application, so it can no longer change.',
      (fork: Fork) => {
        fake.seedFork(fork.applicationId, 'resume', fork.versionId, fork.text, {
          revision: fork.revision,
          sentAt: new Date(),
        });
      },
    ],
    [
      'ApplicationSent',
      'This application was sent, so its tailored documents can no longer change.',
      (fork: Fork) => fake.changeApplication(fork.applicationId, { status: 'applied' }),
    ],
  ])('locks on %s: says why, and saves nothing more', async (_, message, send) => {
    const { fork, open, advance } = setUpFork();
    const onSaveFailed = vi.fn();
    const draft = await open({ onSaveFailed });

    send(fork);
    draft.edit('Mine');
    advance(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(draft.getState().locked).toBeDefined());

    expect(draft.getState()).toMatchObject({
      text: 'Mine',
      status: undefined,
      changedElsewhere: false,
    });
    expect(draft.getState().locked?.message).toBe(message);
    expect(onSaveFailed).not.toHaveBeenCalled();

    draft.edit('Mine, more');
    advance(SAVE_DELAY_MS * 5);

    expect(await draft.saveNow()).toBe(false);
    expect(fake.received('applications.putFork')).toHaveLength(1);
  });

  it('keeps a Document’s draft and a Fork apart', async () => {
    const { application, drafts, open } = setUpFork();
    const draft = await open();
    const persona = fake.seedPersona();

    draft.edit('Tailored!');
    draft.flush();

    expect(drafts.isForkSaving(application.id, 'resume')).toBe(true);
    expect(drafts.isSaving(application.id, 'resume')).toBe(false);
    expect(drafts.isSaving(persona.id, 'resume')).toBe(false);
    await settled(draft);
  });
});

// A write the server makes from the saved text: accepting a Suggestion on a Fork here, and on a
// Document's draft a PUT of other text, which the API checks against the revision as it would an
// Import's.
describe('Draft: write', () => {
  /** A Fork of `Engineer at Acme` with one Suggestion on it, and a Draft opened on it. */
  async function setUpAccept(options?: OpenOptions) {
    const setup = setUpFork('Engineer at Acme');
    const { application } = setup;

    const suggestion = fake.seedSuggestion(application.id, 'resume', {
      passage: 'Engineer',
      replacement: 'Senior engineer',
    });

    const draft = await setup.open(options);

    /** Accepts the Suggestion through `draft.write`, from the revision the Draft gives it. */
    const accept = () =>
      draft.write(
        (revision) => api.acceptSuggestion(application.id, 'resume', suggestion.id, { revision }),
        (fork) => fork,
      );

    return { ...setup, draft, accept };
  }

  it('saves the pending edit first, and sends from the revision that save returned', async () => {
    const { persona, open } = setUp('Hi');
    const draft = await open();

    draft.edit('Hi Ada');

    const written = await draft.write(
      (revision) => api.putDocument(persona.id, 'resume', { text: 'From the server', revision }),
      (document) => document,
    );

    expect(fake.received('documents.put')).toEqual([
      { text: 'Hi Ada', revision: 1 },
      { text: 'From the server', revision: 2 },
    ]);
    expect(written).toMatchObject({
      outcome: 'written',
      answer: { text: 'From the server', revision: 3 },
    });
  });

  it('sends nothing and answers unsaved when the save before it fails, saying why', async () => {
    const onSaveFailed = vi.fn();
    const { draft, fork } = await setUpAccept({ onSaveFailed });
    const send = vi.fn(async () => fork);

    fake.on('applications.putFork', serverError);
    draft.edit('Engineer at Acme!');

    expect(await draft.write(send, (fork) => fork)).toEqual({ outcome: 'unsaved' });
    expect(send).not.toHaveBeenCalled();
    expect(onSaveFailed).toHaveBeenCalledOnce();
    expect(draft.getState()).toEqual({
      text: 'Engineer at Acme!',
      status: 'failed',
      changedElsewhere: false,
    });
  });

  it('refuses edits until the answer lands, from before the save it waits for, and sends none', async () => {
    const { application, drafts, draft, accept, advance } = await setUpAccept();

    draft.edit('Engineer at Acme.');

    const releaseSave = fake.hold('applications.putFork');
    const releaseAccept = fake.hold('applications.acceptSuggestion');
    const writing = accept();

    expect(draft.getState().writing).toBe(true);
    draft.edit('Typed during the save');

    releaseSave();
    await vi.waitFor(() => expect(fake.received('applications.acceptSuggestion')).toHaveLength(1));

    expect(drafts.isForkSaving(application.id, 'resume')).toBe(true);
    draft.edit('Typed during the write');
    advance(SAVE_DELAY_MS * 5);

    expect(draft.getState()).toMatchObject({ text: 'Engineer at Acme.', writing: true });

    releaseAccept();
    await writing;

    expect(draft.getState().writing).toBeUndefined();
    expect(drafts.isForkSaving(application.id, 'resume')).toBe(false);
    expect(fake.received('applications.putFork')).toEqual([
      { text: 'Engineer at Acme.', revision: 1 },
    ]);
    expect(fake.received('applications.acceptSuggestion')).toEqual([{ revision: 2 }]);
  });

  it('shows and caches the answer, and autosaves from its revision, reading nothing more', async () => {
    const { application, draft, accept, advance, cached } = await setUpAccept();
    const reads = fake.received('applications.getFork').length;

    const written = await accept();

    expect(written).toMatchObject({
      outcome: 'written',
      answer: { text: 'Senior engineer at Acme', revision: 2 },
    });
    expect(draft.getState()).toEqual({
      text: 'Senior engineer at Acme',
      status: undefined,
      changedElsewhere: false,
    });
    expect(cached()).toMatchObject({ text: 'Senior engineer at Acme', revision: 2 });
    expect(draft.hasUnsavedChanges()).toBe(false);

    draft.edit('Senior engineer at Acme!');
    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(draft.getState().status).toBe('saved');
    expect(fake.received('applications.putFork')).toEqual([
      { text: 'Senior engineer at Acme!', revision: 2 },
    ]);
    expect(fake.fork(application.id, 'resume')).toMatchObject({ revision: 3 });
    expect(fake.received('applications.getFork')).toHaveLength(reads);
  });

  it('reloads on DraftChanged, answers changed, and is editable again', async () => {
    const { application, fork, draft, accept, advance, cached } = await setUpAccept();

    // Another tab saves first, so the Draft's revision is old.
    fake.seedFork(application.id, 'resume', fork.versionId, 'Engineer at Acme, from the other tab');

    expect(await accept()).toEqual({ outcome: 'changed' });
    expect(draft.getState()).toEqual({
      text: 'Engineer at Acme, from the other tab',
      status: undefined,
      changedElsewhere: false,
    });
    expect(cached()).toMatchObject({ revision: 2 });

    draft.edit('Engineer at Acme, from the other tab!');
    advance(SAVE_DELAY_MS);
    await settled(draft);

    expect(draft.getState().status).toBe('saved');
  });

  it('rejects with any other error, keeping the text, and is editable again', async () => {
    const { draft, accept, cached } = await setUpAccept();

    fake.on('applications.acceptSuggestion', serverError);

    await expect(accept()).rejects.toThrow('Something went wrong. Please try again.');
    expect(draft.getState()).toEqual({
      text: 'Engineer at Acme',
      status: undefined,
      changedElsewhere: false,
    });
    expect(cached()).toBeUndefined();

    draft.edit('Engineer at Acme!');

    expect(draft.getState().text).toBe('Engineer at Acme!');
  });

  it('locks when the Fork was sent meanwhile, and rejects with why', async () => {
    const { application, draft, accept } = await setUpAccept();

    fake.changeApplication(application.id, { status: 'applied' });

    await expect(accept()).rejects.toThrow(
      'This application was sent, so its tailored documents can no longer change.',
    );
    expect(draft.getState().locked?.message).toBe(
      'This application was sent, so its tailored documents can no longer change.',
    );
    expect(draft.getState().writing).toBeUndefined();

    draft.edit('Engineer at Acme!');

    expect(await draft.saveNow()).toBe(false);
    expect(fake.received('applications.putFork')).toEqual([]);
  });
});

describe('Drafts: replace', () => {
  it('replaces the draft from the revision it is at, and caches the answer', async () => {
    const { persona, drafts, cached } = setUp('Today’s draft');

    expect(await drafts.replace(persona.id, 'resume', 'From v1')).toMatchObject({
      text: 'From v1',
      revision: 2,
    });
    expect(fake.received('documents.put')).toEqual([{ text: 'From v1', revision: 1 }]);
    expect(cached()).toMatchObject({ text: 'From v1', revision: 2 });
  });

  it('tries once more from a fresh revision when the draft changed meanwhile', async () => {
    const { persona, drafts } = setUp('Today’s draft');
    let saves = 0;

    // The first save finds the draft saved from another tab since it was read.
    fake.on('documents.put', () => {
      saves += 1;

      if (saves === 1) fake.seedDocument(persona.id, 'resume', 'From the other tab');

      return undefined;
    });

    await drafts.replace(persona.id, 'resume', 'From v1');

    expect(fake.received('documents.put')).toEqual([
      { text: 'From v1', revision: 1 },
      { text: 'From v1', revision: 2 },
    ]);
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: 'From v1', revision: 3 });
  });

  it('fails when the draft changed again on the retry', async () => {
    const { persona, drafts, cached } = setUp('Today’s draft');

    // Every save finds the draft saved from another tab since it was read.
    fake.on('documents.put', () => {
      fake.seedDocument(persona.id, 'resume', 'From the other tab');

      return undefined;
    });

    await expect(drafts.replace(persona.id, 'resume', 'From v1')).rejects.toThrow(
      'This document changed in another tab or device. Reload to see the latest.',
    );
    expect(fake.received('documents.put')).toHaveLength(2);
    expect(cached()).toBeUndefined();
  });

  it('fails on any other error without trying again', async () => {
    const { persona, drafts } = setUp('Today’s draft');

    fake.on('documents.put', serverError);

    await expect(drafts.replace(persona.id, 'resume', 'From v1')).rejects.toThrow(
      'Something went wrong. Please try again.',
    );
    expect(fake.received('documents.put')).toHaveLength(1);
  });
});
