// Modules can't import the router (ADR-0049): one that moves to another page once something is
// done, rather than when a link is followed, navigates through this. Its `to` and `params` are
// checked against the shell's routes at compile time, like a `Link`'s. A page that reads what the
// navigation carried in its history state (`state`) reads it with `useLocation`.
export { useLocation, useNavigate } from '@tanstack/react-router';
