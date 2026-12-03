import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { createContext, useContext, useState, type ReactNode } from 'react';
import {
  AgendaPage,
  ApplicationPage,
  ApplicationsPage,
  ForkComparisonPage,
  ForkPage,
} from '../modules/applications';
import {
  DocumentPage,
  DraftComparisonPage,
  PersonaPage,
  PersonasPage,
  SkillsPage,
  VersionPage,
  VersionsComparisonPage,
} from '../modules/personas';
import { NotFoundPage } from './NotFoundPage';

// The web app's routes (ADR-0049). The shell owns them: each path maps to a module's root
// component, with the URL's params passed as props, so no module knows the router or another
// module. Data loads through TanStack Query, not the router's loaders.

/** What every page is shown in (the top bar, the navigation), given by `Routes`'s caller. */
type Frame = (page: ReactNode) => ReactNode;

const FrameContext = createContext<Frame>((page) => page);

/** Every page, in its frame, inside the router, so the frame's links know the current page. */
function Layout() {
  return useContext(FrameContext)(<Outlet />);
}

const rootRoute = createRootRoute({ component: Layout, notFoundComponent: NotFoundPage });

// The Agenda is the home page; the Applications table has its own (ADR-0070).
const agendaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: AgendaPage,
});

const applicationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/applications',
  component: ApplicationsPage,
});

const applicationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/applications/$applicationId',
  component: function ApplicationRoute() {
    const { applicationId } = applicationRoute.useParams();

    return <ApplicationPage applicationId={applicationId} />;
  },
});

// An Application's Fork of a Document (GLOSSARY.md).
const forkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/applications/$applicationId/documents/$kind',
  component: function ForkRoute() {
    const { applicationId, kind } = forkRoute.useParams();

    return <ForkPage applicationId={applicationId} kind={kind} />;
  },
});

// A Comparison of a Fork with the Version it came from.
const forkComparisonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/applications/$applicationId/documents/$kind/compare',
  component: function ForkComparisonRoute() {
    const { applicationId, kind } = forkComparisonRoute.useParams();

    return <ForkComparisonPage applicationId={applicationId} kind={kind} />;
  },
});

const skillsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/skills',
  component: SkillsPage,
});

const personasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas',
  component: PersonasPage,
});

const personaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/$personaId',
  component: function PersonaRoute() {
    const { personaId } = personaRoute.useParams();

    return <PersonaPage personaId={personaId} />;
  },
});

const documentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/$personaId/documents/$kind',
  component: function DocumentRoute() {
    const { personaId, kind } = documentRoute.useParams();

    return <DocumentPage personaId={personaId} kind={kind} />;
  },
});

const versionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/versions/$versionId',
  component: function VersionRoute() {
    const { versionId } = versionRoute.useParams();

    return <VersionPage versionId={versionId} />;
  },
});

// A Comparison of a Version with its Document's draft.
const draftComparisonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/$personaId/documents/$kind/compare/$versionId',
  component: function DraftComparisonRoute() {
    const { personaId, kind, versionId } = draftComparisonRoute.useParams();

    return <DraftComparisonPage personaId={personaId} kind={kind} versionId={versionId} />;
  },
});

// A Comparison of two Versions of one Document.
const versionsComparisonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/versions/$versionId/compare/$otherId',
  component: function VersionsComparisonRoute() {
    const { versionId, otherId } = versionsComparisonRoute.useParams();

    return <VersionsComparisonPage versionId={versionId} otherId={otherId} />;
  },
});

const routeTree = rootRoute.addChildren([
  agendaRoute,
  applicationsRoute,
  applicationRoute,
  forkRoute,
  forkComparisonRoute,
  personasRoute,
  personaRoute,
  documentRoute,
  draftComparisonRoute,
  versionRoute,
  versionsComparisonRoute,
  skillsRoute,
]);

const createAppRouter = () => createRouter({ routeTree });

// Checks every `Link`'s `to` and `params` against these routes at compile time.
declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

/**
 * The signed-in pages, at the browser's URL, each inside `frame`. The shell renders it inside
 * `AuthGate`, so a link opened while signed out shows sign-in first and then this page, still at
 * the same URL: the router is made when it mounts, after sign-in.
 */
export function Routes({ frame }: { frame: Frame }) {
  const [router] = useState(createAppRouter);

  return (
    <FrameContext value={frame}>
      <RouterProvider router={router} />
    </FrameContext>
  );
}
