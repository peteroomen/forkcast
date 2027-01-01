import { notFound } from "next/navigation";
import { getReceiptReview } from "@/lib/receipt-data";
import { ReceiptReviewScreen } from "./ReceiptReviewScreen";

export const metadata = { title: "Receipt · Forkcast" };

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const review = await getReceiptReview(id);
  if (!review || review.receipt.status !== "ready") notFound();
  return <ReceiptReviewScreen key={id} {...review} />;
}
