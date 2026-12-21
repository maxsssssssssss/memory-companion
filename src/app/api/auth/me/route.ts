import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/server/auth/session";

export async function GET(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  const user = await getAuthenticatedUser(request, undefined, revision => headers.set("X-Session-Revision", revision));
  if (!user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401, headers });
  }

  return NextResponse.json({ user }, { headers });
}
