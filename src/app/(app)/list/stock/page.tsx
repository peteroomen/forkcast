import { getStockPage } from "@/lib/stock-data";
import { StockEditor } from "./StockEditor";

export const metadata = { title: "In the house · Forkcast" };

export default async function StockPage() {
  const { today, lots } = await getStockPage();
  return <StockEditor lots={lots} today={today} />;
}
