import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { createChatwootIdentityHash } from "@/lib/chatwoot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user) {
    return NextResponse.json(
      { error: "unauthenticated" },
      {
        status: 401,
        headers: { "cache-control": "no-store", vary: "cookie" },
      },
    );
  }

  const identitySecret = process.env.CHATWOOT_IDENTITY_VALIDATION_TOKEN;
  if (!identitySecret || identitySecret.length < 32) {
    return NextResponse.json(
      { error: "identity_validation_not_configured" },
      {
        status: 503,
        headers: { "cache-control": "no-store", vary: "cookie" },
      },
    );
  }

  return NextResponse.json(
    {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      identifierHash: createChatwootIdentityHash(
        session.user.id,
        identitySecret,
      ),
    },
    {
      status: 200,
      headers: { "cache-control": "no-store, private", vary: "cookie" },
    },
  );
}
