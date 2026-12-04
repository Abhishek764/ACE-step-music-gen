import { db } from "~/server/db";
import { failSongAndRefund, reserveCreditForSong } from "~/server/song-credits";
import { failStaleSongs } from "~/server/stale-songs";
import { inngest } from "./client";
import { env } from "~/env";

export const generateSong = inngest.createFunction(
  {
    id: "generate-song",
    concurrency: {
      limit: 1,
      key: "event.data.userId",
    },
    onFailure: async ({ event }) => {
      // Refunds the reserved credit if the run died mid-generation.
      await failSongAndRefund(
        (event?.data?.event?.data as { songId: string }).songId,
      );
    },
  },
  { event: "generate-song-event" },
  async ({ event, step }) => {
    const { songId } = event.data as {
      songId: string;
      userId: string;
    };

    const { endpoint, body } = await step.run("build-request", async () => {
      const song = await db.song.findUniqueOrThrow({
        where: {
          id: songId,
        },
        select: {
          prompt: true,
          lyrics: true,
          fullDescribedSong: true,
          describedLyrics: true,
          instrumental: true,
          guidanceScale: true,
          inferStep: true,
          audioDuration: true,
          seed: true,
        },
      });

      type RequestBody = {
        guidance_scale?: number;
        infer_step?: number;
        audio_duration?: number;
        seed?: number;
        full_described_song?: string;
        prompt?: string;
        lyrics?: string;
        described_lyrics?: string;
        instrumental?: boolean;
      };

      let endpoint = "";
      let body: RequestBody = {};

      const commomParams = {
        guidance_scale: song.guidanceScale ?? undefined,
        infer_step: song.inferStep ?? undefined,
        audio_duration: song.audioDuration ?? undefined,
        seed: song.seed ?? undefined,
        instrumental: song.instrumental ?? undefined,
      };

      // Description of a song
      if (song.fullDescribedSong) {
        endpoint = env.GENERATE_FROM_DESCRIPTION;
        body = {
          full_described_song: song.fullDescribedSong,
          ...commomParams,
        };
      }

      // Custom mode: Lyrics + prompt
      else if (song.lyrics && song.prompt) {
        endpoint = env.GENERATE_WITH_LYRICS;
        body = {
          lyrics: song.lyrics,
          prompt: song.prompt,
          ...commomParams,
        };
      }

      // Custom mode: Prompt + described lyrics
      else if (song.describedLyrics && song.prompt) {
        endpoint = env.GENERATE_FROM_DESCRIBED_LYRICS;
        body = {
          described_lyrics: song.describedLyrics,
          prompt: song.prompt,
          ...commomParams,
        };
      }

      return { endpoint, body };
    });

    // Check and charge in one atomic step. Checking here and deducting after
    // generation let concurrent runs spend the same last credit.
    const reserved = await step.run("reserve-credit", () =>
      reserveCreditForSong(songId),
    );
    if (!reserved) return;

    const response = await step.fetch(endpoint, {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        "Modal-Key": env.MODAL_KEY,
        "Modal-Secret": env.MODAL_SECRET,
      },
    });

    await step.run("update-song-result", async () => {
      if (!response.ok) {
        await failSongAndRefund(songId);
        return;
      }

      const responseData = (await response.json()) as {
        s3_key: string;
        cover_image_s3_key: string;
        categories: string[];
      };

      // One transaction, so a failure (such as two runs creating the same new
      // category at once) rolls the status back and the step retry redoes it.
      await db.$transaction(async (tx) => {
        // Only a song still waiting on this run. If the stale-song sweep
        // already failed and refunded it, keep that outcome.
        const saved = await tx.song.updateMany({
          where: { id: songId, status: "processing" },
          data: {
            s3Key: responseData.s3_key,
            thumbnailS3Key: responseData.cover_image_s3_key,
            status: "processed",
          },
        });
        if (saved.count === 0 || responseData.categories.length === 0) return;

        await tx.song.update({
          where: { id: songId },
          data: {
            categories: {
              connectOrCreate: responseData.categories.map((categoryName) => ({
                where: { name: categoryName },
                create: { name: categoryName },
              })),
            },
          },
        });
      });
    });
  },
);

export const failStaleSongsJob = inngest.createFunction(
  { id: "fail-stale-songs" },
  { cron: "*/10 * * * *" },
  async ({ step }) =>
    step.run("fail-stale-songs", () => failStaleSongs(new Date())),
);
