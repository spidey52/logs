// Routes (TanStack Router, browser history). Every filter of a page is in its query (see url.ts).
//   /              Overview        ?view=today|7d|14d|30d
//   /logs          API logs        the filters (lib/logsUrl.ts) ?sort= ?order=
//   /caller-logs   Caller logs     ?from= ?to= ?slow= ?method= ?q= ?sort=
//   /slow          Slow requests   ?from= ?to= ?slow= ?method= ?view=endpoints|patterns|requests ?endpoint=
//   /projects      Projects        ?new=1 ?edit=<id>
//   /callers       Callers         ?q= ?edit=<id>
// ?log=<id> on any page opens that log in the drawer. The old /dashboard link goes to the overview.
import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { NotFound, Shell } from './Shell';
import { OverviewPage } from './pages/OverviewPage';
import { LogsPage } from './pages/LogsPage';
import { CallerLogsPage } from './pages/CallerLogsPage';
import { SlowPage } from './pages/SlowPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { CallersPage } from './pages/CallersPage';

const rootRoute = createRootRoute({ component: Shell, notFoundComponent: NotFound });
const parent = () => rootRoute;
const overview = createRoute({ getParentRoute: parent, path: '/', component: OverviewPage });
const dashboard = createRoute({
  getParentRoute: parent,
  path: '/dashboard',
  beforeLoad: () => {
    throw redirect({ to: '/' });
  },
});
const logs = createRoute({ getParentRoute: parent, path: '/logs', component: LogsPage });
const callerLogs = createRoute({ getParentRoute: parent, path: '/caller-logs', component: CallerLogsPage });
const slow = createRoute({ getParentRoute: parent, path: '/slow', component: SlowPage });
const projects = createRoute({ getParentRoute: parent, path: '/projects', component: ProjectsPage });
const callers = createRoute({ getParentRoute: parent, path: '/callers', component: CallersPage });

export const router = createRouter({
  routeTree: rootRoute.addChildren([overview, dashboard, logs, callerLogs, slow, projects, callers]),
  parseSearch: (s) => Object.fromEntries(new URLSearchParams(s)),
  stringifySearch: (o) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v != null && v !== '') p.set(k, String(v));
    const q = p.toString();
    return q ? `?${q}` : '';
  },
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
