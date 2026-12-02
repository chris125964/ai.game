import { NextRequest, NextResponse } from "next/server";
import { getTokenFromCookie, getUserId, listUsers } from "@/lib/store";

export async function GET(request: NextRequest) {
  const userId = await getUserId(getTokenFromCookie(request.headers.get("cookie")));
  if (!userId) return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });
  return NextResponse.json({ users: await listUsers(userId) });
}
