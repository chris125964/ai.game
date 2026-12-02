import { NextRequest, NextResponse } from "next/server";
import { getPublicUser, getTokenFromCookie, getUserId } from "@/lib/store";

export async function GET(request: NextRequest) {
  const token = getTokenFromCookie(request.headers.get("cookie"));
  const userId = await getUserId(token);
  return NextResponse.json({ user: userId ? await getPublicUser(userId) : null });
}
