import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "~/lib/auth";
import { db } from "~/server/db";

const realFetch = globalThis.fetch;
const createdEmails: string[] = [];

function polarDown() {
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes("polar.sh")) {
        return new Response(JSON.stringify({ detail: "service unavailable" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        });
      }
      return realFetch(input, init);
    },
  );
}

describe("sign-up when Polar is unavailable", () => {
  beforeEach(() => polarDown());
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { in: createdEmails } } });
  });

  it("still creates a usable account", async () => {
    const email = `outage-${randomUUID()}@test.local`;
    const password = "correct-horse-battery-staple";
    createdEmails.push(email);

    const signUp = await auth.api.signUpEmail({
      body: { email, password, name: "Outage Test" },
    });
    expect(signUp.user.email).toBe(email);

    const signIn = await auth.api.signInEmail({ body: { email, password } });
    expect(signIn.token).toBeTruthy();
  });

  it("does not leave a half-created user behind when sign-up fails", async () => {
    const email = `outage-${randomUUID()}@test.local`;
    createdEmails.push(email);

    await auth.api
      .signUpEmail({ body: { email, password: "another-long-password", name: "X" } })
      .catch(() => undefined);

    const user = await db.user.findUnique({
      where: { email },
      include: { accounts: true },
    });
    // Either no user at all, or a user that has its credential account.
    if (user) expect(user.accounts).toHaveLength(1);
  });
});
