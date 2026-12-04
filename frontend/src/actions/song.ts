"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "~/lib/auth";
import { songTitleSchema } from "~/lib/song-request";
import { db } from "~/server/db";

export async function setPublishedStatus(songId: string, published: boolean) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) redirect("/auth/sign-in");

  await db.song.update({
    where: {
      id: songId,
      userId: session.user.id,
    },
    data: {
      published,
    },
  });

  revalidatePath("/create");
}

export async function renameSong(songId: string, newTitle: string) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) redirect("/auth/sign-in");

  const title = songTitleSchema.safeParse(newTitle);
  if (!title.success) throw new Error("Invalid title");

  await db.song.update({
    where: {
      id: songId,
      userId: session.user.id,
    },
    data: {
      title: title.data,
    },
  });

  revalidatePath("/create");
}

export async function toggleLikeSong(songId: string) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) redirect("/auth/sign-in");

  // Only songs the user can see: published ones, or their own.
  await db.song.findFirstOrThrow({
    where: {
      id: songId,
      OR: [{ published: true }, { userId: session.user.id }],
    },
    select: { id: true },
  });

  // Delete-then-insert without a read first, so concurrent toggles cannot
  // collide on the (userId, songId) primary key.
  const removed = await db.like.deleteMany({
    where: { userId: session.user.id, songId },
  });
  if (removed.count === 0) {
    await db.like.createMany({
      data: [{ userId: session.user.id, songId }],
      skipDuplicates: true,
    });
  }

  revalidatePath("/");
}
