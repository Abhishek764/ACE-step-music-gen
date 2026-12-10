import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Server actions read the session from request headers and revalidate Next's
// cache; neither exists outside a request, so stub those edges.
const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("~/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () =>
        session.userId ? { user: { id: session.userId } } : null,
    },
  },
}));
const sent = vi.hoisted(() => ({ events: [] as unknown[] }));
vi.mock("~/inngest/client", () => ({
  inngest: {
    send: async (event: unknown) => {
      sent.events.push(event);
      return { ids: [] };
    },
  },
}));

const { generateSong } = await import("~/actions/generation");
const { renameSong } = await import("~/actions/song");
const { db } = await import("~/server/db");

const userIds: string[] = [];

async function createUser(credits = 100) {
  const id = randomUUID();
  userIds.push(id);
  const now = new Date();
  await db.user.create({
    data: {
      id,
      name: "Action Test",
      email: `actions-${id}@test.local`,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
      credits,
    },
  });
  return id;
}

const songsOf = (userId: string) => db.song.findMany({ where: { userId } });

beforeEach(() => {
  sent.events = [];
});

afterAll(async () => {
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("generateSong", () => {
  it("queues two variants for a valid description", async () => {
    session.userId = await createUser();
    await generateSong({ fullDescribedSong: "upbeat synthwave about night drives" });

    expect(await songsOf(session.userId)).toHaveLength(2);
    expect(sent.events).toHaveLength(2);
  });

  it.each([
    ["an empty request", {}],
    ["a style prompt with no lyrics", { prompt: "rock, guitar" }],
    ["a blank description", { fullDescribedSong: "   " }],
    ["a description over 1,000 characters", { fullDescribedSong: "x".repeat(1_001) }],
    ["lyrics over 5,000 characters", { prompt: "pop", lyrics: "la ".repeat(2_000) }],
    ["a non-boolean instrumental flag", { fullDescribedSong: "jazz", instrumental: "yes" }],
  ])("rejects %s without queueing anything", async (_, request) => {
    session.userId = await createUser();

    await expect(generateSong(request as never)).rejects.toThrow();

    expect(await songsOf(session.userId)).toHaveLength(0);
    expect(sent.events).toHaveLength(0);
  });

  it("rejects a user with no credits without queueing anything", async () => {
    session.userId = await createUser(0);

    await expect(
      generateSong({ fullDescribedSong: "a sad piano ballad" }),
    ).rejects.toThrow(/credits/i);

    expect(await songsOf(session.userId)).toHaveLength(0);
    expect(sent.events).toHaveLength(0);
  });
});

describe("renameSong", () => {
  it.each([
    ["an empty title", "   "],
    ["a title over 100 characters", "t".repeat(101)],
  ])("rejects %s", async (_, title) => {
    session.userId = await createUser();
    const song = await db.song.create({
      data: { userId: session.userId, title: "Original" },
    });

    await expect(renameSong(song.id, title)).rejects.toThrow();

    const after = await db.song.findUniqueOrThrow({ where: { id: song.id } });
    expect(after.title).toBe("Original");
  });
});
