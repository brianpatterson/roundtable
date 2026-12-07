import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { DraftComparisonPage, VersionsComparisonPage } from './index';

// The pages call the real typed client, answered by the in-memory API (ADR-0071).
const fake = setUpFakeApi();

const MISSING_ID = '00000000-0000-4000-8000-000000000009';

// `path` is where the page shows, as the shell routes it; pass the last render's `queryClient` to
// open another page in the same app, with what it has already read.
const renderPage = (
  page: ReactNode,
  { path = '/here', queryClient: reused }: { path?: string; queryClient?: QueryClient } = {},
) => {
  const queryClient = reused ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <TestRouterProvider router={createTestRouter(page, path)} />
    </QueryClientProvider>,
  );

  return { ...rendered, queryClient };
};

// Holds an endpoint's answers until `release` is called.
const hold = () => {
  let release = () => {};

  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  return {
    release,
    override: async () => {
      await held;

      return undefined;
    },
  };
};

const linkTo = (name: string) => screen.getByRole('link', { name }).getAttribute('href');

const isCurrent = (name: string) =>
  screen.getByRole('link', { name }).getAttribute('aria-current') === 'page';

const expectNotFound = async () => {
  expect(await screen.findByRole('heading', { name: 'Version not found' })).toBeDefined();
  expect(linkTo('Back to my personas')).toBe('/personas');
};

/** A Persona with a resume draft and three Versions of it. */
const seed = () => {
  const persona = fake.seedPersona({ name: 'Backend engineer' });

  fake.seedDocument(persona.id, 'resume', 'Ada Lovelace\nEngineer at Initech');

  const v1 = fake.seedVersion(persona.id, 'resume', 'Ada Lovelace\nAnalyst at Babbage');

  const v2 = fake.seedVersion(persona.id, 'resume', 'Ada Lovelace\nEngineer at Babbage', {
    label: 'Sent to Acme',
  });

  const v3 = fake.seedVersion(persona.id, 'resume', 'Ada Lovelace\nEngineer at Acme');

  return { persona, v1, v2, v3 };
};

const marked = (selector: string) =>
  Array.from(document.querySelectorAll(selector), (element) => element.textContent);

describe('VersionsComparisonPage', () => {
  it('compares the lower-numbered Version before the other, whichever order the URL names them', async () => {
    const { v1, v2 } = seed();

    renderPage(<VersionsComparisonPage versionId={v2.id} otherId={v1.id} />);

    expect(await screen.findByRole('heading', { name: 'Resume v1 → v2' })).toBeDefined();
    expect(marked('del')).toEqual(['Analyst']);
    expect(marked('ins')).toEqual(['Engineer']);
  });

  it('announces removed and added words, so color isn’t the only cue', async () => {
    const { v1, v2 } = seed();

    renderPage(<VersionsComparisonPage versionId={v1.id} otherId={v2.id} />);
    await screen.findByRole('heading', { name: 'Resume v1 → v2' });

    expect(screen.getAllByText('Removed:')).toHaveLength(1);
    expect(screen.getAllByText('Added:')).toHaveLength(1);
  });

  it('links back to the Document and to each Version’s page', async () => {
    const { persona, v1, v2 } = seed();

    renderPage(<VersionsComparisonPage versionId={v1.id} otherId={v2.id} />);
    await screen.findByRole('heading', { name: 'Resume v1 → v2' });

    expect(linkTo('Back to Resume')).toBe(`/personas/${persona.id}/documents/resume`);
    expect(
      within(screen.getByRole('list', { name: 'Compared' }))
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Resume v1', 'Resume v2 – Sent to Acme']);
    expect(linkTo('Resume v1')).toBe(`/versions/${v1.id}`);
    expect(linkTo('Resume v2 – Sent to Acme')).toBe(`/versions/${v2.id}`);
  });

  it('says there are no differences between Versions with the same text', async () => {
    const persona = fake.seedPersona();
    const first = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,');
    const second = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,');

    renderPage(<VersionsComparisonPage versionId={first.id} otherId={second.id} />);

    expect(await screen.findByRole('heading', { name: 'Cover letter v1 → v2' })).toBeDefined();
    expect(screen.getByText('No differences')).toBeDefined();
  });

  it.each([
    ['a missing Version (or another user’s)', () => [seed().v1.id, MISSING_ID]],
    ['a malformed id', () => [seed().v1.id, 'not-an-id']],
    [
      'Versions of different Documents',
      () => {
        const { persona, v1 } = seed();

        return [v1.id, fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,').id];
      },
    ],
    [
      'Versions of different Personas',
      () => {
        const { v1 } = seed();

        return [v1.id, fake.seedVersion(fake.seedPersona().id, 'resume', 'Other').id];
      },
    ],
    ['a missing first Version (or another user’s)', () => [MISSING_ID, seed().v1.id]],
  ])('says the Version is not found for %s', async (_, ids) => {
    const [versionId = '', otherId = ''] = ids();

    renderPage(<VersionsComparisonPage versionId={versionId} otherId={otherId} />);

    await expectNotFound();
  });

  it('shows Loading… until the other Version comes, when one was already read', async () => {
    const { v1, v2, v3 } = seed();

    const earlier = renderPage(<VersionsComparisonPage versionId={v1.id} otherId={v2.id} />);

    await screen.findByRole('heading', { name: 'Resume v1 → v2' });
    earlier.unmount();

    const third = hold();

    fake.on('versions.get', third.override);

    renderPage(<VersionsComparisonPage versionId={v1.id} otherId={v3.id} />, {
      queryClient: earlier.queryClient,
    });

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Comparison' })).toBeDefined();
    expect(linkTo('Back to Resume')).toBe(`/personas/${v1.personaId}/documents/resume`);
    third.release();
    expect(await screen.findByRole('heading', { name: 'Resume v1 → v3' })).toBeDefined();
    expect(screen.getByRole('region', { name: 'Resume v1 → v3' })).toBeDefined();
  });

  it('reads Loading… under a Comparison heading and the way back while the Versions load', async () => {
    const { v1, v2 } = seed();
    const versions = hold();

    fake.on('versions.get', versions.override);
    renderPage(<VersionsComparisonPage versionId={v1.id} otherId={v2.id} />);

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Comparison' })).toBeDefined();
    expect(screen.getByRole('region', { name: 'Comparison' })).toBeDefined();
    expect(linkTo('Back to my personas')).toBe('/personas');
    versions.release();
    expect(await screen.findByRole('heading', { name: 'Resume v1 → v2' })).toBeDefined();
  });

  it('names its not-found region by its heading', async () => {
    renderPage(<VersionsComparisonPage versionId={MISSING_ID} otherId="not-an-id" />);

    expect(await screen.findByRole('region', { name: 'Version not found' })).toBeDefined();
  });

  it('marks neither Version’s link as the current page', async () => {
    const { v1, v2 } = seed();

    renderPage(<VersionsComparisonPage versionId={v1.id} otherId={v2.id} />, {
      path: `/versions/${v1.id}/compare/${v2.id}`,
    });

    await screen.findByRole('heading', { name: 'Resume v1 → v2' });

    expect(isCurrent('Resume v1')).toBe(false);
    expect(isCurrent('Resume v2 – Sent to Acme')).toBe(false);
  });

  it('asks the API nothing for a malformed id', async () => {
    renderPage(<VersionsComparisonPage versionId="not-an-id" otherId={MISSING_ID} />);

    await expectNotFound();
    expect(fake.received('versions.get')).toEqual([]);
  });

  it('shows why a Version couldn’t load', async () => {
    const { v1, v2 } = seed();

    fake.on('versions.get', serverError);
    renderPage(<VersionsComparisonPage versionId={v1.id} otherId={v2.id} />);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.getByRole('region', { name: 'Comparison' })).toBeDefined();
  });

  it.each([
    ['the first', 0],
    ['the second', 1],
  ])('shows why %s Version couldn’t load when the other did', async (_, failing) => {
    const { v1, v2 } = seed();
    const failingId = [v1.id, v2.id][failing] ?? '';

    fake.on('versions.get', (request) =>
      request.url.endsWith(failingId) ? serverError() : undefined,
    );

    renderPage(<VersionsComparisonPage versionId={v1.id} otherId={v2.id} />);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
  });
});

describe('DraftComparisonPage', () => {
  it('compares the Version before with the draft as last saved after', async () => {
    const { persona, v3 } = seed();

    renderPage(<DraftComparisonPage personaId={persona.id} kind="resume" versionId={v3.id} />);

    expect(await screen.findByRole('heading', { name: 'Resume v3 → draft' })).toBeDefined();
    expect(screen.getByText('Draft')).toBeDefined();
    expect(marked('del')).toEqual(['Acme']);
    expect(marked('ins')).toEqual(['Initech']);
  });

  it('announces removed and added words, so color isn’t the only cue', async () => {
    const { persona, v3 } = seed();

    renderPage(<DraftComparisonPage personaId={persona.id} kind="resume" versionId={v3.id} />);
    await screen.findByRole('heading', { name: 'Resume v3 → draft' });

    expect(screen.getAllByText('Removed:')).toHaveLength(1);
    expect(screen.getAllByText('Added:')).toHaveLength(1);
  });

  it('says there are no differences when the draft is the Version’s text', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'cover-letter', 'Dear Acme,');

    const version = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,');

    renderPage(
      <DraftComparisonPage personaId={persona.id} kind="cover-letter" versionId={version.id} />,
    );

    expect(await screen.findByRole('heading', { name: 'Cover letter v1 → draft' })).toBeDefined();
    expect(screen.getByText('No differences')).toBeDefined();
  });

  it('shows Loading… until the draft comes', async () => {
    const { persona, v1 } = seed();
    const draft = hold();

    fake.on('documents.get', draft.override);
    renderPage(<DraftComparisonPage personaId={persona.id} kind="resume" versionId={v1.id} />);

    expect(await screen.findByText('Loading…')).toBeDefined();
    draft.release();
    expect(await screen.findByRole('heading', { name: 'Resume v1 → draft' })).toBeDefined();
  });

  it('links back to the Document and to the Version’s page', async () => {
    const { persona, v2 } = seed();

    renderPage(<DraftComparisonPage personaId={persona.id} kind="resume" versionId={v2.id} />);
    await screen.findByRole('heading', { name: 'Resume v2 → draft' });

    expect(linkTo('Back to Resume')).toBe(`/personas/${persona.id}/documents/resume`);
    expect(linkTo('Resume v2 – Sent to Acme')).toBe(`/versions/${v2.id}`);
  });

  it('shows every line of the Version as removed when the draft is empty', async () => {
    const persona = fake.seedPersona();
    const version = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,\nHello');

    renderPage(
      <DraftComparisonPage personaId={persona.id} kind="cover-letter" versionId={version.id} />,
    );

    expect(await screen.findByRole('heading', { name: 'Cover letter v1 → draft' })).toBeDefined();
    expect(marked('del')).toEqual(['Dear Acme,', 'Hello']);
    expect(marked('ins')).toEqual([]);
  });

  it.each([
    [
      'a Version of the Persona’s other Document',
      () => {
        const { persona } = seed();
        const letter = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,');

        return { personaId: persona.id, kind: 'resume', versionId: letter.id };
      },
    ],
    [
      'a Version of another Persona',
      () => {
        const { persona } = seed();
        const other = fake.seedVersion(fake.seedPersona().id, 'resume', 'Other');

        return { personaId: persona.id, kind: 'resume', versionId: other.id };
      },
    ],
    [
      'a missing Version (or another user’s)',
      () => ({ personaId: seed().persona.id, kind: 'resume', versionId: MISSING_ID }),
    ],
    [
      'a malformed Version id',
      () => ({ personaId: seed().persona.id, kind: 'resume', versionId: 'not-an-id' }),
    ],
    [
      'an unknown kind',
      () => {
        const { persona, v1 } = seed();

        return { personaId: persona.id, kind: 'portfolio', versionId: v1.id };
      },
    ],
    [
      'a malformed Persona id',
      () => ({ personaId: 'not-an-id', kind: 'resume', versionId: seed().v1.id }),
    ],
  ])('says the Version is not found for %s', async (_, props) => {
    renderPage(<DraftComparisonPage {...props()} />);

    await expectNotFound();
  });

  it.each([
    ['an unknown kind', () => ({ personaId: seed().persona.id, kind: 'portfolio' })],
    ['a malformed Persona id', () => ({ personaId: 'not-an-id', kind: 'resume' })],
  ])('says the Version is not found for %s without waiting for the Version', async (_, props) => {
    const { v1 } = seed();
    const version = hold();

    fake.on('versions.get', version.override);
    renderPage(<DraftComparisonPage {...props()} versionId={v1.id} />);

    await expectNotFound();
    version.release();
  });

  it('reads no draft of a Persona the Version isn’t of', async () => {
    const { persona } = seed();
    const other = fake.seedVersion(fake.seedPersona().id, 'resume', 'Other');

    renderPage(<DraftComparisonPage personaId={persona.id} kind="resume" versionId={other.id} />);

    await expectNotFound();
    expect(fake.received('documents.get')).toEqual([]);
  });

  it('says the Version is not found when the API doesn’t find the draft’s Persona', async () => {
    const { persona, v1 } = seed();

    fake.on('documents.get', () => Response.json({ _tag: 'PersonaNotFound' }, { status: 404 }));
    renderPage(<DraftComparisonPage personaId={persona.id} kind="resume" versionId={v1.id} />);

    await expectNotFound();
  });

  it('marks the link back to the Document as not the current page', async () => {
    const { persona, v1 } = seed();

    renderPage(<DraftComparisonPage personaId={persona.id} kind="resume" versionId={v1.id} />, {
      path: `/personas/${persona.id}/documents/resume/compare/${v1.id}`,
    });

    await screen.findByRole('heading', { name: 'Resume v1 → draft' });

    expect(isCurrent('Back to Resume')).toBe(false);
  });

  it('shows why the draft couldn’t load', async () => {
    const { persona, v1 } = seed();

    fake.on('documents.get', serverError);
    renderPage(<DraftComparisonPage personaId={persona.id} kind="resume" versionId={v1.id} />);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.getByRole('region', { name: 'Comparison' })).toBeDefined();
    expect(linkTo('Back to Resume')).toBe(`/personas/${persona.id}/documents/resume`);
  });

  it('reads Loading… under a Comparison heading while the draft loads', async () => {
    const { persona, v1 } = seed();
    const draft = hold();

    fake.on('documents.get', draft.override);
    renderPage(<DraftComparisonPage personaId={persona.id} kind="resume" versionId={v1.id} />);

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Comparison' })).toBeDefined();
    draft.release();
    expect(await screen.findByRole('heading', { name: 'Resume v1 → draft' })).toBeDefined();
    expect(screen.getByRole('region', { name: 'Resume v1 → draft' })).toBeDefined();
  });
});
