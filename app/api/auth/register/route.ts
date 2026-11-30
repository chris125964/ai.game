import { NextResponse } from "next/server";
import { registerUser } from "@/lib/store";

export async function POST(request: Request) {
  try {
    const { username, password } = await request.json();
    const session = await registerUser(username, password);
    const response = NextResponse.json({ user: session.user, token: session.token });
    response.cookies.set("chat_session", session.token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    return response;
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Registrierung fehlgeschlagen." },
      { status: 400 },
    );
  }
}
