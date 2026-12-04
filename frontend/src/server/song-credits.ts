import { db } from "~/server/db";

/**
 * Move a queued song to "processing" and take one credit for it, atomically.
 *
 * The balance check and the charge happen in one conditional UPDATE, so two
 * runs for the same user cannot both spend the last credit. Safe to call again
 * for the same song (an Inngest step retry): a song that is already processing
 * has its credit and is not charged twice.
 *
 * @returns true if the song may be generated
 */
export async function reserveCreditForSong(songId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const song = await tx.song.findUniqueOrThrow({
      where: { id: songId },
      select: { userId: true },
    });

    const claimed = await tx.song.updateMany({
      where: { id: songId, status: "queued" },
      data: { status: "processing" },
    });
    if (claimed.count === 0) {
      // Already claimed by an earlier attempt of this run. Read the status
      // after the claim attempt, not before it.
      const current = await tx.song.findUniqueOrThrow({
        where: { id: songId },
        select: { status: true },
      });
      return current.status === "processing";
    }

    const charged = await tx.user.updateMany({
      where: { id: song.userId, credits: { gt: 0 } },
      data: { credits: { decrement: 1 } },
    });
    if (charged.count === 0) {
      await tx.song.update({
        where: { id: songId },
        data: { status: "no credits" },
      });
      return false;
    }
    return true;
  });
}

/**
 * Mark a song failed and, if it was holding a reserved credit (status
 * "processing"), give the credit back. Refunds at most once per song.
 *
 * @returns true if a credit was refunded
 */
export async function failSongAndRefund(songId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const released = await tx.song.updateMany({
      where: { id: songId, status: "processing" },
      data: { status: "failed" },
    });
    if (released.count === 0) {
      await tx.song.updateMany({
        where: { id: songId, status: "queued" },
        data: { status: "failed" },
      });
      return false;
    }
    const song = await tx.song.findUniqueOrThrow({
      where: { id: songId },
      select: { userId: true },
    });
    await tx.user.update({
      where: { id: song.userId },
      data: { credits: { increment: 1 } },
    });
    return true;
  });
}
