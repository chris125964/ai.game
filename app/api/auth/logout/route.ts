import { NextRequest, NextResponse } from "next/server";
import { deleteSession, getTokenFromCookie } from "@/lib/store";

export async function POST(request: NextRequest) {
  await deleteSession(getTokenFromCookie(request.headers.get("cookie")));
  const response = NextResponse.json({ ok: true });
  response.cookies.set("chat_session", "", { path: "/", maxAge: 0 });
  return response;
}
