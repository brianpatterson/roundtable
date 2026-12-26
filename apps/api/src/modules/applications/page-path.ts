/**
 * The path of Application `id`'s page in the web app, for a link from outside the browser. The
 * module that owns the page answers it, so no other writes the address by hand.
 */
export const applicationPagePath = (id: string) => `/applications/${id}`;
