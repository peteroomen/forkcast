import Link from "next/link";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/data";
import { Logo } from "@/components/Logo";

export const metadata = { title: "Join · Forkcast" };

/**
 * An invite link. Signed-out visitors are sent to /login by middleware and come
 * back here afterwards. Joining happens on arrival: the database checks the
 * token (unused, not expired, that person has no login yet) and adds this
 * login to the household as that person.
 */
export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { supabase, user, household } = await getContext();

  const { data: preview } = await supabase.rpc("invite_preview", { p_token: token }).maybeSingle<{
    household_name: string;
    member_name: string;
    status: "ok" | "used" | "expired";
  }>();
  const { data: result, error } = await supabase.rpc("accept_household_invite", { p_token: token });
  if (result === "ok") redirect("/plan");

  const who = preview?.member_name;
  const where = preview?.household_name ?? "the household";
  let title = "This link doesn't work";
  let body = "Check you've got the whole link, or ask for a new one.";
  if (error) {
    title = "Something went wrong";
    body = "Try opening the link again in a minute.";
  } else if (result === "used") {
    title = "This invite's been used";
    body = `Someone has already joined ${where}${who ? ` as ${who}` : ""} with this link. If that wasn't you, ask for a new one.`;
  } else if (result === "expired") {
    title = "This invite has expired";
    body = `Invite links last two weeks. Ask for a new one: it's under Settings, The household${who ? `, next to ${who}` : ""}.`;
  } else if (result === "has_household") {
    title = household?.name === preview?.household_name ? "You're already in" : "You're already in a household";
    body =
      household?.name === preview?.household_name
        ? `You're signed in as ${user.email}, which is already part of ${where}. This link is for ${who ?? "someone else"}: send it to them.`
        : `You're signed in as ${user.email}, which already belongs to ${household?.name ?? "another household"}. To join ${where}, sign out and open the link again with a different account.`;
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="card w-full max-w-sm p-6">
        <Logo />
        <h1 className="mt-5 font-display text-xl font-semibold">{title}</h1>
        <p className="mt-2 text-[15px] text-muted">{body}</p>
        {household && (
          <Link href="/plan" className="btn-primary mt-5 w-full">
            Go to the plan
          </Link>
        )}
      </div>
    </main>
  );
}
