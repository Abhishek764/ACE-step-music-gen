import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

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
const { toggleLikeSong } = await import("~/actions/song");
const { db } = await import("~/server/db");

const userIds: string[] = [];

async function createUser() {
  const id = randomUUID();
  userIds.push(id);
  const now = new Date();
  await db.user.create({
    data: {
      id,
      name: "Like Test",
      email: `likes-${id}@test.local`,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    },
  });
  return id;
}

afterAll(async () => {
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("toggleLikeSong", () => {
  it("survives concurrent toggles from the same user", async () => {
    const owner = await createUser();
    const song = await db.song.create({
      data: { userId: owner, title: "Public", published: true },
    });
    session.userId = await createUser();

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => toggleLikeSong(song.id)),
    );

    expect(results.filter((r) => r.status === "rejected")).toHaveLength(0);
    const likes = await db.like.count({ where: { songId: song.id } });
    expect([0, 1]).toContain(likes);
  });

  it("does not let users like someone else's private song", async () => {
    const owner = await createUser();
    const song = await db.song.create({
      data: { userId: owner, title: "Private", published: false },
    });
    session.userId = await createUser();

    await expect(toggleLikeSong(song.id)).rejects.toThrow();
    expect(await db.like.count({ where: { songId: song.id } })).toBe(0);
  });
});
