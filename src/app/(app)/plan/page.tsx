import { requireHousehold } from "@/lib/data";
import { getPlanPage } from "@/lib/plan-data";
import { PlanScreen } from "./PlanScreen";
import { localMinutes } from "@/lib/notifications";

export const metadata = { title: "Plan · Forkcast" };

export default async function PlanPage() {
  const [{ members, household, user }, data] = await Promise.all([requireHousehold(), getPlanPage()]);
  const tonight = {
    timezone: household.timezone,
    cook_from: household.cook_from ?? "16:00",
    evening_ends: household.evening_ends ?? "21:00",
    meat_from_freezer: household.meat_from_freezer,
  };
  return (
    <PlanScreen
      data={data}
      members={members}
      cycleLength={household.cycle_length_days}
      tonight={tonight}
      serverMinutes={localMinutes(new Date(), household.timezone)}
      meId={members.find((m) => m.user_id === user.id)?.id ?? null}
    />
  );
}
