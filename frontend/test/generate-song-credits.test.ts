import { randomUUID } from "node:crypto";
import { InngestTestEngine } from "@inngest/test";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { generateSong } from "~/inngest/functions";
import { db } from "~/server/db";
import { failSongAndRefund, reserveCreditForSong } from "~/server/song-credits";

const userIds: string[] = [];
let modalCalls = 0;
let modalOk = true;
let duringModalCall: (() => Promise<unknown>) | undefined;
let modalCategories = ["Pop"];

/**
 * Stand-in for the Modal endpoint. step.fetch() is executed by Inngest, so the
 * test engine needs the gateway step mocked by its id.
 */
const modalStep = {
  id: "step.fetch: 127.0.0.1",
  handler: async () => {
    modalCalls++;
    await duringModalCall?.();
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (!modalOk) {
      return { status_code: 500, headers: {}, body: "GPU error" };
    }
    const key = randomUUID();
    return {
      status_code: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        s3_key: `${key}.wav`,
        cover_image_s3_key: `${key}.png`,
        categories: modalCategories,
      }),
    };
  },
};

async function userWithSongs(credits: number, songCount: number) {
  const userId = randomUUID();
  userIds.push(userId);
  const now = new Date();
  await db.user.create({
    data: {
      id: userId,
      name: "Credit Test",
      email: `credits-${userId}@test.local`,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
      credits,
    },
  });
  const songs = [];
  for (let i = 0; i < songCount; i++) {
    songs.push(
      await db.song.create({
        data: {
          userId,
          title: `Song ${i}`,
          fullDescribedSong: `a calm piano piece number ${i}`,
          guidanceScale: i % 2 ? 15 : 7.5,
          audioDuration: 180,
        },
      }),
    );
  }
  return { userId, songs };
}

function run(songId: string, userId: string) {
  const engine = new InngestTestEngine({
    function: generateSong,
    events: [{ name: "generate-song-event", data: { songId, userId } }],
    steps: [modalStep],
  });
  return engine.execute();
}

describe("generate-song credits", () => {
  beforeEach(() => {
    modalCalls = 0;
    modalOk = true;
    duringModalCall = undefined;
    modalCategories = ["Pop"];
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("generates only one song when two runs race for the last credit", async () => {
    const { userId, songs } = await userWithSongs(1, 2);

    await Promise.all(songs.map((song) => run(song.id, userId)));

    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    const statuses = (
      await db.song.findMany({ where: { userId }, select: { status: true } })
    )
      .map((s) => s.status)
      .sort();

    expect(user.credits).toBe(0);
    expect(statuses).toEqual(["no credits", "processed"]);
    expect(modalCalls).toBe(1);
  });

  it("charges one credit per successful song", async () => {
    const { userId, songs } = await userWithSongs(5, 2);

    await Promise.all(songs.map((song) => run(song.id, userId)));

    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.credits).toBe(3);
  });

  it("does not charge when generation fails", async () => {
    modalOk = false;
    const { userId, songs } = await userWithSongs(5, 1);

    await run(songs[0]!.id, userId);

    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    const song = await db.song.findUniqueOrThrow({ where: { id: songs[0]!.id } });
    expect(song.status).toBe("failed");
    expect(user.credits).toBe(5);
  });

  it("charges once when the reserve step is retried after a lost response", async () => {
    const { userId, songs } = await userWithSongs(5, 1);

    expect(await reserveCreditForSong(songs[0]!.id)).toBe(true);
    expect(await reserveCreditForSong(songs[0]!.id)).toBe(true);

    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.credits).toBe(4);
  });

  it("keeps a song failed when its result arrives after the stale sweep", async () => {
    const { userId, songs } = await userWithSongs(5, 1);
    const songId = songs[0]!.id;
    // The sweep gives up on the song while the GPU call is still running.
    duringModalCall = () => failSongAndRefund(songId);

    await run(songId, userId);

    const song = await db.song.findUniqueOrThrow({ where: { id: songId } });
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(song.status).toBe("failed");
    expect(song.s3Key).toBeNull();
    expect(user.credits).toBe(5);
  });

  it("never leaves a processed song without its categories", async () => {
    // Concurrent runs creating the same new category race on its unique name.
    modalCategories = [`Genre ${randomUUID()}`];
    const users = await Promise.all(
      Array.from({ length: 10 }, () => userWithSongs(5, 1)),
    );

    const runAll = () =>
      Promise.all(
        users.map(async ({ userId, songs }) => {
          const song = await db.song.findUniqueOrThrow({
            where: { id: songs[0]!.id },
          });
          if (song.status === "processed") return;
          await run(song.id, userId).catch(() => undefined);
        }),
      );

    await runAll();
    const songs = await db.song.findMany({
      where: { userId: { in: users.map((u) => u.userId) } },
      include: { categories: true },
    });
    for (const song of songs) {
      if (song.status === "processed") expect(song.categories).toHaveLength(1);
      else expect(song.status).toBe("processing"); // left for Inngest to retry
    }

    // Inngest retries failed steps; a retry must finish the job.
    await runAll();
    const after = await db.song.findMany({
      where: { userId: { in: users.map((u) => u.userId) } },
      include: { categories: true },
    });
    expect(after.map((s) => s.status)).toEqual(Array(10).fill("processed"));
    expect(after.every((s) => s.categories.length === 1)).toBe(true);
  });
});
