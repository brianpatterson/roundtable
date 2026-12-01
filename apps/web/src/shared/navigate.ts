// Modules can't import the router (ADR-0049): one that moves to another page once something is
// done, rather than when a link is followed, navigates through this. Its `to` and `params` are
// checked against the shell's routes at compile time, like a `Link`'s.
export { useNavigate } from '@tanstack/react-router';
