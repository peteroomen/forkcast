import { getPantryData } from "@/lib/pantry-data";
import { PantryEditor } from "./PantryEditor";
import { IngredientReview } from "./IngredientReview";

export const metadata = { title: "Pantry · Forkcast" };

export default async function PantryPage() {
  const { items, groups, dictionary } = await getPantryData();
  return <PantryEditor items={items} review={<IngredientReview groups={groups} dictionary={dictionary} />} />;
}
