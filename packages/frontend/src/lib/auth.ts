/** Where a signed-out visitor goes; `redirect_url` brings them back afterwards. */
export function signInUrl(returnTo: string = window.location.pathname + window.location.search): string {
  return `/sign-in?redirect_url=${encodeURIComponent(returnTo)}`;
}

/** Only paths on this site: never an open redirect through `redirect_url`. */
export function safeRedirect(value: unknown): string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\")
    ? value
    : "/";
}

/**
 * `fetch` for /api calls. The Clerk session cookie rides along (same origin);
 * a 401 means the session ended, so send the user to sign in and return here.
 */
export const apiFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  if (res.status === 401 && window.location.pathname !== "/sign-in") {
    window.location.assign(signInUrl());
  }
  return res;
};
