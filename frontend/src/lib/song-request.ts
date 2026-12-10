import { z } from "zod";

/** Limits on user text sent to the LLM and music model. */
export const SONG_LIMITS = {
  description: 1_000,
  prompt: 1_000,
  lyrics: 5_000,
  title: 100,
} as const;

const text = (max: number) => z.string().trim().min(1).max(max);
const instrumental = z.boolean().optional();

/**
 * The three generation modes the backend supports. Anything else (an empty
 * request, a style prompt with no lyrics) has no endpoint and used to be
 * queued anyway, retried by Inngest, and then marked failed.
 */
export const generateRequestSchema = z.union([
  z
    .object({ fullDescribedSong: text(SONG_LIMITS.description), instrumental })
    .strict(),
  z
    .object({
      prompt: text(SONG_LIMITS.prompt),
      lyrics: text(SONG_LIMITS.lyrics),
      instrumental,
    })
    .strict(),
  z
    .object({
      prompt: text(SONG_LIMITS.prompt),
      describedLyrics: text(SONG_LIMITS.description),
      instrumental,
    })
    .strict(),
]);

export const songTitleSchema = text(SONG_LIMITS.title);
