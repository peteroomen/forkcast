/** Vercel refuses request bodies over 4.5 MB, and Tide accepts 4 MB of photos. */
const MAX_BYTES = 4_000_000;
export const MAX_PHOTOS = 6;

/** Browser only: re-encode a photo so [count] of them fit in one request. Small print needs the pixels. */
export async function shrinkPhoto(file: File, count: number): Promise<File> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    for (const edge of [2400, 2000, 1600, 1200]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.82));
      if (blob && blob.size <= MAX_BYTES / count) return new File([blob], "receipt.jpg", { type: "image/jpeg" });
    }
  } finally {
    bitmap.close();
  }
  throw new Error("Photo is too large");
}
