import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "~/server/db";
import { failStaleSongs } from "~/server/stale-songs";

const userIds: string[] = [];

async function songWith(status: string, minutesAgo: number) {
  const userId = randomUUID();
  userIds.push(userId);
  const now = new Date();
  await db.user.create({
    data: {
      id: userId,
      name: "Stale Test",
      email: `stale-${userId}@test.local`,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    },
  });
  const song = await db.song.create({
    data: { userId, title: `${status} ${minutesAgo}m`, status },
  });
  // An explicit value overrides @updatedAt, which lets the test backdate it.
  await db.song.update({
    where: { id: song.id },
    data: { updatedAt: new Date(Date.now() - minutesAgo * 60_000) },
  });
  return { id: song.id, userId };
}

const statusOf = async ({ id }: { id: string }) =>
  (await db.song.findUniqueOrThrow({ where: { id } })).status;
const creditsOf = async ({ userId }: { userId: string }) =>
  (await db.user.findUniqueOrThrow({ where: { id: userId } })).credits;

describe("failStaleSongs", () => {
  afterAll(async () => {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("fails songs stuck in processing and leaves everything else alone", async () => {
    const stuck = await songWith("processing", 45);
    const working = await songWith("processing", 5);
    const queued = await songWith("queued", 45);
    const done = await songWith("processed", 120);

    const count = await failStaleSongs(new Date());

    expect(count).toBeGreaterThanOrEqual(1);
    expect(await statusOf(stuck)).toBe("failed");
    expect(await statusOf(working)).toBe("processing");
    expect(await statusOf(queued)).toBe("queued");
    expect(await statusOf(done)).toBe("processed");

    // A processing song holds the credit reserved for it; failing it refunds.
    expect(await creditsOf(stuck)).toBe(101);
    expect(await creditsOf(working)).toBe(100);
  });

  it("refunds a stuck song only once when sweeps overlap", async () => {
    const stuck = await songWith("processing", 45);

    await Promise.all([failStaleSongs(new Date()), failStaleSongs(new Date())]);

    expect(await statusOf(stuck)).toBe("failed");
    expect(await creditsOf(stuck)).toBe(101);
  });
});
