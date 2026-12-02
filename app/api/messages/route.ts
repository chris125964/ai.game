import { NextRequest, NextResponse } from "next/server";
import { addMessage, getConversation, getTokenFromCookie, getUserId } from "@/lib/store";

export async function GET(request: NextRequest) {
  const userId = await getUserId(getTokenFromCookie(request.headers.get("cookie")));
  if (!userId) return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });

  const otherUserId = request.nextUrl.searchParams.get("user");
  if (!otherUserId) return NextResponse.json({ error: "Empfänger fehlt." }, { status: 400 });

  return NextResponse.json({ messages: await getConversation(userId, otherUserId) });
}

export async function POST(request: NextRequest) {
  const userId = await getUserId(getTokenFromCookie(request.headers.get("cookie")));
  if (!userId) return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });

  try {
    const { recipientId, text } = await request.json();
    const message = await addMessage(userId, recipientId, text);

    return NextResponse.json({ message });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Nachricht konnte nicht gesendet werden." },
      { status: 400 },
    );
  }
}
