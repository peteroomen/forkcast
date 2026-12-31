import { getListPage } from "@/lib/list-data";
import { getReceiptInbox, tideUrl } from "@/lib/receipt-data";
import { ListScreen } from "./ListScreen";
import { ReceiptBar } from "./ReceiptBar";

// Scanning a long receipt runs from this page and can take a minute.
export const maxDuration = 120;

export const metadata = { title: "Shopping · Forkcast" };

export default async function ListPage() {
  const [data, receipts] = await Promise.all([getListPage(), getReceiptInbox()]);
  return <ListScreen data={data} receipts={tideUrl() ? <ReceiptBar receipts={receipts} /> : null} />;
}
