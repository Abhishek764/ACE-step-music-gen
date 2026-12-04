import { db } from "~/server/db";
import { failSongAndRefund } from "~/server/song-credits";

/** A song still "processing" after this long has lost its run. */
export const STALE_AFTER_MINUTES = 30;

/**
 * Fail songs whose generation run is gone, and refund their reserved credit.
 *
 * A run is lost when Inngest exhausts its retries while the app is down: the
 * onFailure handler cannot reach the app either, so the song would show
 * "Processing" forever.
 *
 * @returns number of songs failed and refunded
 */
export async function failStaleSongs(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - STALE_AFTER_MINUTES * 60_000);
  const stale = await db.song.findMany({
    where: { status: "processing", updatedAt: { lt: cutoff } },
    select: { id: true },
    take: 500,
  });

  let refunded = 0;
  for (const { id } of stale) {
    if (await failSongAndRefund(id)) refunded++;
  }
  return refunded;
}
