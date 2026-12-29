import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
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
  SkillPage,
  SkillsPage,
  VersionPage,
  VersionsComparisonPage,
} from '../modules/personas';
import { AccountPage } from '../modules/identity';
import { NotFoundPage } from './NotFoundPage';

// The web app's routes (ADR-0049). The shell owns them: each path maps to a module's root
// component, with the URL's params passed as props, so no module knows the router or another
// module. Data loads through TanStack Query, not the router's loaders.

/**
 * The stable page host (ADR-0112): the page, rendered once into one detached element, and the
 * anchor that attaches that element wherever a Frame places it. Changing Frame moves the element;
 * the page never remounts, so nothing typed in it is lost.
 */
export interface PageHost {
  /** The page, portalled into the host element. Render it once, beside the Frame. */
  readonly portal: ReactNode;
  /** Where the page goes: the Frame places it, and it attaches the host element there. */
  readonly anchor: ReactNode;
}

/** What every page is shown in (the signed-in shell), given by `Routes`'s caller. */
type Shell = (page: PageHost) => ReactNode;

export interface RoutesProps {
  readonly shell: Shell;
}

// Stryker disable next-line ArrowFunction: `Routes` always provides a shell, so no Layout ever reads the default
const ShellContext = createContext<Shell>(({ portal, anchor }) => (
  <>
    {anchor}
    {portal}
  </>
));

/** Attaches the host element here while it's mounted; another anchor takes it after. */
function PageAnchor({ host }: { readonly host: HTMLElement }) {
  const place = useRef<HTMLDivElement>(null);

  // A layout effect, so the page is in the document before its own effects focus anything.
  useLayoutEffect(() => {
    // Stryker disable next-line OptionalChaining: React attaches the ref before layout effects run, so it's never null here
    place.current?.append(host);

    // Stryker disable ArrayDeclaration: `host` comes from `useState` and never changes, so `[]` runs the effect just as often
    return () => host.remove();
  }, [host]);

  // Stryker restore ArrayDeclaration
  return <div ref={place} />;
}

/**
 * Every page, in the shell, inside the router, so the Frame's links know the current page. The
 * router is made once per signed-in session, and so is the host element.
 */
function Layout() {
  const shell = useContext(ShellContext);
  const [host] = useState(() => document.createElement('div'));

  return shell({ portal: createPortal(<Outlet />, host), anchor: <PageAnchor host={host} /> });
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

// The Skills (ADR-0138's tree) and each Skill's own page, by either id of its node or a subskill's.
const skillsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/skills',
  component: SkillsPage,
});

const skillRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/skills/$skillId',
  component: function SkillRoute() {
    const { skillId } = skillRoute.useParams();

    return <SkillPage skillId={skillId} />;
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

// The account page: the apps connected as the Connector (ADR-0097).
const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/account',
  component: AccountPage,
});

const routeTree = rootRoute.addChildren([
  agendaRoute,
  applicationsRoute,
  applicationRoute,
  forkRoute,
  forkComparisonRoute,
  personasRoute,
  personaRoute,
  skillsRoute,
  skillRoute,
  documentRoute,
  draftComparisonRoute,
  versionRoute,
  versionsComparisonRoute,
  accountRoute,
]);

const createAppRouter = () => createRouter({ routeTree });

// Checks every `Link`'s `to` and `params` against these routes at compile time.
declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

/**
 * The signed-in pages, at the browser's URL, each inside `shell`. The shell renders it inside
 * `AuthGate`, so a link opened while signed out shows sign-in first and then this page, still at
 * the same URL: the router is made when it mounts, after sign-in.
 */
export function Routes({ shell }: RoutesProps) {
  const [router] = useState(createAppRouter);

  return (
    <ShellContext value={shell}>
      <RouterProvider router={router} />
    </ShellContext>
  );
}
