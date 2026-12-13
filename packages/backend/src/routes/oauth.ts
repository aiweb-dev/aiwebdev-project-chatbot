import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../types";
import { issueTrackerResource } from "../mcp/config";
import { decrypt, encrypt } from "../oauth/crypto";
import {
  authorizationUrl,
  callbackUrl,
  clientIdFor,
  clientMetadata,
  discover,
  pkce,
  randomState,
  requestToken,
} from "../oauth/client";
import { deleteTokens, saveTokens } from "../oauth/tokens";
import { invalidateTrackerIdentity } from "../mcp/identity";

/**
 * Connecting the issue tracker (design §9). Mounted at /oauth, outside /api,
 * so the client metadata URL can get its own Access bypass.
 */
const app = new Hono<AppEnv>();

const STATE_COOKIE = "issue_tracker_oauth";
const STATE_CONTEXT = "oauth-state";
const STATE_TTL_S = 600;

/** What /connect remembers for /callback, sealed in a cookie. */
interface PendingLogin {
  state: string;
  verifier: string;
  clientId: string;
  issuer: string;
  owner: string;
  returnTo: string;
  /** "popup": the callback answers with a result page instead of a redirect (design D2). */
  mode: "popup" | "redirect";
  expiresAt: number;
}

/** A path on this site, never another origin (`//evil.example`). */
export function safeReturnTo(value: string | undefined): string {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : "/";
}

const ownerOf = (c: Context<AppEnv>): string => c.get("userId");

/** Not the request URL: wrangler dev rewrites the host to the custom domain. */
function appUrl(c: Context<AppEnv>): string {
  if (!c.env.APP_URL) throw new Error("APP_URL is not set");
  return c.env.APP_URL;
}

type LoginResult = "connected" | "denied" | "error";

/**
 * Runs in the page /oauth/callback serves: tells every open tab of the app how
 * the login ended (BroadcastChannel, same origin, so it works even when the
 * tracker's page cut window.opener), then closes the popup. window.close() is
 * ignored in a tab the user opened, so the page's text stays as the fallback.
 * Fixed text, so the CSP can allow it by hash.
 */
const RESULT_SCRIPT =
  "(function(){var d=document.body.dataset;" +
  "if(d.result){try{new BroadcastChannel('connections').postMessage({type:'issue-tracker',result:d.result})}catch(e){}}" +
  "if(d.close){setTimeout(function(){window.close()},100)}})();";

let resultScriptHash: Promise<string> | undefined;
function scriptHash(): Promise<string> {
  resultScriptHash ??= crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(RESULT_SCRIPT))
    .then((digest) => `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`);
  return resultScriptHash;
}

/** For text content only (never attribute values). */
const escapeHtml = (text: string) => text.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]!);

/**
 * The page the callback answers with when it doesn't redirect. With `notify`
 * it announces `result` to the app's tabs and closes itself (popup logins, and
 * failures where the login cookie is gone so the mode is unknown). It never
 * carries a token or an authorization code.
 */
async function resultPage(
  c: Context<AppEnv>,
  { title, message, result, notify, status = 200 }: { title: string; message: string; result: LoginResult; notify: boolean; status?: 200 | 400 }
) {
  c.header("cache-control", "no-store");
  c.header("content-security-policy", `default-src 'none'; script-src ${await scriptHash()}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  c.header("referrer-policy", "no-referrer");
  const data = notify ? ` data-result="${result}" data-close="1"` : "";
  return c.html(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>${escapeHtml(title)}</title><style>body{font:15px/1.5 system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem;color:#222}</style></head>` +
      `<body${data}><h1 style="font-size:1.1rem">${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>` +
      `<p><a href="/">Back to the chat</a> (or close this window).</p>` +
      `<script>${RESULT_SCRIPT}</script></body></html>`,
    status
  );
}

/**
 * A failed callback. `mode` is undefined when the login cookie is missing or
 * unreadable; then the page still notifies, since in a tab the user opened
 * the close is a no-op and the message only resets a "connecting" card.
 */
const problem = (c: Context<AppEnv>, message: string, mode?: PendingLogin["mode"]) =>
  resultPage(c, {
    title: "Couldn't connect the issue tracker",
    message: `${message} Go back to the chat and try connecting again.`,
    result: "error",
    notify: mode !== "redirect",
    status: 400,
  });

// The Client ID Metadata Document: the issue tracker fetches it, without an
// Access login, to learn who "Team Assistant" is and where it may redirect.
app.get("/client-metadata.json", (c) => {
  c.header("cache-control", "public, max-age=300");
  return c.json(clientMetadata(appUrl(c)));
});

app.get("/connect", async (c) => {
  const owner = ownerOf(c);

  const resource = issueTrackerResource(c.env);
  const server = await discover(resource);
  const clientId = await clientIdFor(server, appUrl(c));
  const { verifier, challenge } = await pkce();
  const pending: PendingLogin = {
    state: randomState(),
    verifier,
    clientId,
    issuer: server.issuer,
    owner,
    returnTo: safeReturnTo(c.req.query("return_to")),
    mode: c.req.query("mode") === "popup" ? "popup" : "redirect",
    expiresAt: Date.now() + STATE_TTL_S * 1000,
  };
  setCookie(c, STATE_COOKIE, await encrypt(c.env.TOKEN_ENCRYPTION_KEY, JSON.stringify(pending), STATE_CONTEXT), {
    path: "/oauth",
    httpOnly: true,
    secure: appUrl(c).startsWith("https:"),
    // Lax, not Strict: the callback is a cross-site redirect from the tracker.
    sameSite: "Lax",
    maxAge: STATE_TTL_S,
  });
  return c.redirect(
    authorizationUrl(server, {
      clientId,
      redirectUri: callbackUrl(appUrl(c)),
      challenge,
      state: pending.state,
      resource,
    })
  );
});

app.get("/callback", async (c) => {
  const sealed = getCookie(c, STATE_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: "/oauth" });
  if (!sealed) return problem(c, "This sign-in has expired or was already used.");

  let pending: PendingLogin;
  try {
    pending = JSON.parse(await decrypt(c.env.TOKEN_ENCRYPTION_KEY, sealed, STATE_CONTEXT));
  } catch {
    return problem(c, "This sign-in couldn't be verified.");
  }
  const { state, code, error, iss } = c.req.query();
  // Logins started before popup mode existed have no mode: they redirect.
  const mode = pending.mode ?? "redirect";
  if (state !== pending.state || Date.now() > pending.expiresAt) {
    return problem(c, "This sign-in has expired or doesn't match.", mode);
  }
  if (pending.owner !== ownerOf(c)) return problem(c, "This sign-in was started by another user.", mode);
  // RFC 9207: the response must come from the server we sent the user to.
  if (iss !== undefined && iss !== pending.issuer) return problem(c, "Unexpected authorization server.", mode);
  // Denied on the tracker's consent page: back to the chat, still unconnected.
  if (error || !code) {
    if (mode === "redirect") return c.redirect(pending.returnTo);
    return resultPage(c, {
      title: "Issue tracker not connected",
      message: "You didn't allow access, so the issue tracker stays disconnected.",
      result: "denied",
      notify: true,
    });
  }

  const resource = issueTrackerResource(c.env);
  const tokens = await requestToken(await discover(resource), {
    grant_type: "authorization_code",
    code,
    redirect_uri: callbackUrl(appUrl(c)),
    client_id: pending.clientId,
    code_verifier: pending.verifier,
    resource,
  });
  await saveTokens(c.env, pending.owner, pending.clientId, tokens);
  invalidateTrackerIdentity(pending.owner);
  if (mode === "redirect") return c.redirect(pending.returnTo);
  return resultPage(c, {
    title: "Issue tracker connected",
    message: "You can close this window and go back to the chat.",
    result: "connected",
    notify: true,
  });
});

app.post("/disconnect", async (c) => {
  const owner = ownerOf(c);
  await deleteTokens(c.env.DB, owner);
  invalidateTrackerIdentity(owner);
  return c.body(null, 204);
});

export default app;
