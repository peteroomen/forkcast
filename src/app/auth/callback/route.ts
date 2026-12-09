import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";

/** Exchanges an OAuth / magic-link code for a session. */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  // ?next= or the cookie the sign-in page left (e.g. an invite link to come back to).
  const cookieStore = await cookies();
  const remembered = cookieStore.get("fc_next")?.value;
  const wanted = searchParams.get("next") ?? (remembered ? decodeURIComponent(remembered) : "/plan");
  const next = wanted.startsWith("/") && !wanted.startsWith("//") ? wanted : "/plan";
  if (remembered) cookieStore.delete("fc_next");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}${next}`);
  }
  return NextResponse.redirect(`${origin}/login?error=auth`);
}
