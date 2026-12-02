/** Where things get bought. Pak'nSave and Countdown are one "Supermarket": whichever is handy. */
export const SHOPS = [
  { id: "supermarket", label: "Supermarket" },
  { id: "costco", label: "Costco" },
  { id: "butcher", label: "Butcher" },
  { id: "asian", label: "Asian mart" },
] as const;

export type ShopId = (typeof SHOPS)[number]["id"];
export const SHOP_IDS = SHOPS.map((s) => s.id) as [ShopId, ...ShopId[]];
export const SHOP_LABEL: Record<string, string> = Object.fromEntries(SHOPS.map((s) => [s.id, s.label]));
export const DEFAULT_SHOP: ShopId = "supermarket";
