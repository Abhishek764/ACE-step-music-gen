import {
  hashPassword as defaultHash,
  verifyPassword as defaultVerify,
} from "better-auth/crypto";
import { describe, expect, it } from "vitest";
import { auth } from "~/lib/auth";

/** How late a timer fires while `work` runs. */
async function timerLateness(work: () => Promise<unknown>, delayMs = 20) {
  const scheduled = performance.now();
  const fired = new Promise<number>((resolve) =>
    setTimeout(() => resolve(performance.now() - scheduled - delayMs), delayMs),
  );
  await work();
  return fired;
}

describe("password hashing", () => {
  it("leaves the event loop responsive while several sign-ups hash at once", async () => {
    const ctx = await auth.$context;
    const lateness = await timerLateness(() =>
      Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          ctx.password.hash(`concurrent-password-${i}`),
        ),
      ),
    );

    // Any other request (a page render, a health check) waits this long.
    // Pure-JS scrypt on the main thread starves timers until every hash is
    // done; hashing on the thread pool keeps the loop free.
    expect(lateness).toBeLessThan(250);
  });

  it("verifies hashes written by the previous hasher", async () => {
    const ctx = await auth.$context;
    const legacy = await defaultHash("legacy-password-123");
    await expect(
      ctx.password.verify({ hash: legacy, password: "legacy-password-123" }),
    ).resolves.toBe(true);
    await expect(
      ctx.password.verify({ hash: legacy, password: "wrong-password-123" }),
    ).resolves.toBe(false);
  });

  it("writes hashes the previous verifier accepts", async () => {
    const ctx = await auth.$context;
    const hash = await ctx.password.hash("forward-compatible-pw");
    await expect(
      defaultVerify({ hash, password: "forward-compatible-pw" }),
    ).resolves.toBe(true);
  });
});
