import { NextRequest, NextResponse } from "next/server";
import { normalizeEmail, verifyPassword, workspaceOf } from "@/lib/authStore";
import { cookieOptions, createToken, SESSION_COOKIE, SESSION_TTL_S } from "@/lib/session";

const WRONG = "That email or password is incorrect.";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) return NextResponse.json({ error: WRONG }, { status: 400 });

  const account = await verifyPassword(email, password);
  if (!account || account.status !== "active") return NextResponse.json({ error: WRONG }, { status: 401 });

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, createToken(email, "session", SESSION_TTL_S, { ws: workspaceOf(account) }), cookieOptions(SESSION_TTL_S));
  return res;
}
