import { NextResponse } from "next/server";
import { clearSessionCookieHeader, deleteSessionForRequest } from "@/lib/server/auth/session";

export async function POST(request: Request) {
  const revision = request.headers.get("X-Session-Revision");
  if (revision !== null) {
    // A late Set-Cookie deletion would log out a newer session before JS
    // could discard the stale response. Revoke only the matching session.
    const result = await deleteSessionForRequest(request, undefined, revision);
    if (result === "expired") return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
    if (result !== "revoked") return NextResponse.json({ error: "session_changed" }, { status: 409 });
    return NextResponse.json({ ok: true });
  }
  await deleteSessionForRequest(request);
  const response = NextResponse.json({ ok: true });
  response.headers.append("set-cookie", clearSessionCookieHeader());
  return response;
}
