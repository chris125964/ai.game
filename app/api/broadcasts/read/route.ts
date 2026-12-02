import { NextRequest, NextResponse } from "next/server";
import { getTokenFromCookie, getUserId, markBroadcastRead } from "@/lib/store";

export async function POST(request: NextRequest) {
  const userId = await getUserId(getTokenFromCookie(request.headers.get("cookie")));
  if (!userId) return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });

  try {
    const { broadcastId } = await request.json();
    if (typeof broadcastId !== "string" || !(await markBroadcastRead(userId, broadcastId))) {
      return NextResponse.json({ error: "Broadcast wurde nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Broadcast konnte nicht aktualisiert werden." },
      { status: 400 },
    );
  }
}
