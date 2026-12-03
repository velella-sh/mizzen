/**
 * The host side of private documentation: a verified identity and an access manifest decide one request. Mizzen never
 * authenticates, issues a session, or stores a password. A host adapter verifies its own credential, names the
 * audiences the identity holds, and asks this function; the answer never repeats a title, a body, or a page count.
 */
import type { AccessManifest, HostAccessDecision, HostAccessRequest } from "../contracts/permissions.ts";

/** A denial body that names only the status and a stable code. */
function bodyOf(status: 401 | 403 | 404, code: string): string {
  return `${JSON.stringify({ error: code, status })}\n`;
}

/** Headers for a denial: never stored, and never shared across identities. */
function deniedHeaders(): Readonly<Record<string, string>> {
  return { "Cache-Control": "private, no-store", Vary: "Authorization" };
}

/**
 * Decides one resource for one request. A resource the manifest does not name is 404, even to an authenticated reader,
 * so an unknown path cannot become an enumeration oracle. A private resource without a verified identity is 401; a
 * verified identity missing an audience is 403; a permitted request is 200 and carries the variant's cache policy.
 */
export function decideHostAccess(manifest: AccessManifest, request: HostAccessRequest): HostAccessDecision {
  const resource = manifest.resources.find(
    (entry) => entry.kind === request.resource.kind && entry.id === request.resource.id,
  );
  if (resource === undefined) {
    return { status: 404, allowed: false, headers: deniedHeaders(), body: bodyOf(404, "not_found") };
  }
  if (!resource.private) {
    return {
      status: 200,
      allowed: true,
      headers: { "Cache-Control": manifest.variant.cache.directives[0] ?? "public, max-age=300" },
    };
  }
  const identity = request.identity;
  if (identity === undefined || !identity.authenticated) {
    return { status: 401, allowed: false, headers: deniedHeaders(), body: bodyOf(401, "authentication_required") };
  }
  if (!resource.audiences.every((audience) => identity.audiences.includes(audience))) {
    return { status: 403, allowed: false, headers: deniedHeaders(), body: bodyOf(403, "forbidden") };
  }
  return {
    status: 200,
    allowed: true,
    headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
  };
}
