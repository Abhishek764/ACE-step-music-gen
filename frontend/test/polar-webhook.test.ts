import { createHmac, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { auth } from "~/lib/auth";
import { db } from "~/server/db";

const SMALL_PACK = "a209b547-608c-44e7-9178-4976a73c7135"; // +10 credits
const userIds: string[] = [];

async function createUser() {
  const id = randomUUID();
  userIds.push(id);
  const now = new Date();
  await db.user.create({
    data: {
      id,
      name: "Webhook Test",
      email: `webhook-${id}@test.local`,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    },
  });
  return id;
}

function orderPaidBody(userId: string, orderId: string) {
  const now = new Date().toISOString();
  const org = randomUUID();
  const customer = {
    id: randomUUID(),
    created_at: now,
    modified_at: null,
    metadata: {},
    external_id: userId,
    email: "buyer@test.local",
    email_verified: false,
    name: "Buyer",
    billing_address: null,
    tax_id: null,
    organization_id: org,
    deleted_at: null,
    avatar_url: "https://example.com/a.png",
  };
  const product = {
    id: SMALL_PACK,
    created_at: now,
    modified_at: null,
    trial_interval: null,
    trial_interval_count: null,
    name: "Small pack",
    description: null,
    recurring_interval: null,
    is_recurring: false,
    is_archived: false,
    organization_id: org,
    metadata: {},
    prices: [],
    benefits: [],
    medias: [],
    attached_custom_fields: [],
  };
  return JSON.stringify({
    type: "order.paid",
    data: {
      id: orderId,
      created_at: now,
      modified_at: null,
      status: "paid",
      paid: true,
      subtotal_amount: 500,
      discount_amount: 0,
      net_amount: 500,
      amount: 500,
      tax_amount: 0,
      total_amount: 500,
      refunded_amount: 0,
      refunded_tax_amount: 0,
      currency: "usd",
      billing_reason: "purchase",
      billing_name: null,
      billing_address: null,
      is_invoice_generated: false,
      customer_id: customer.id,
      product_id: SMALL_PACK,
      discount_id: null,
      subscription_id: null,
      checkout_id: randomUUID(),
      metadata: {},
      custom_field_data: {},
      customer,
      user_id: randomUUID(),
      product,
      discount: null,
      subscription: null,
      items: [],
    },
  });
}

/** Deliver a webhook the way Polar does (Standard Webhooks signature). */
async function deliver(body: string, webhookId: string) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac(
    "sha256",
    Buffer.from(process.env.POLAR_WEBHOOK_SECRET!, "utf-8"),
  )
    .update(`${webhookId}.${timestamp}.${body}`)
    .digest("base64");
  return auth.handler(
    new Request("http://localhost:3000/api/auth/polar/webhooks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": webhookId,
        "webhook-timestamp": timestamp,
        "webhook-signature": `v1,${signature}`,
      },
      body,
    }),
  );
}

async function creditsOf(userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  return user.credits;
}

describe("Polar order.paid webhook", () => {
  afterAll(async () => {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("adds credits once when Polar redelivers the same order", async () => {
    const userId = await createUser();
    const body = orderPaidBody(userId, randomUUID());
    const webhookId = `msg_${randomUUID()}`;

    const first = await deliver(body, webhookId);
    expect(first.status).toBe(200);
    const retry = await deliver(body, webhookId);
    expect(retry.status).toBe(200);

    expect(await creditsOf(userId)).toBe(100 + 10);
  });

  it("adds credits once when the same order arrives concurrently", async () => {
    const userId = await createUser();
    const body = orderPaidBody(userId, randomUUID());
    const webhookId = `msg_${randomUUID()}`;

    await Promise.all([deliver(body, webhookId), deliver(body, webhookId)]);

    expect(await creditsOf(userId)).toBe(100 + 10);
  });

  it("still credits two different orders", async () => {
    const userId = await createUser();
    await deliver(orderPaidBody(userId, randomUUID()), `msg_${randomUUID()}`);
    await deliver(orderPaidBody(userId, randomUUID()), `msg_${randomUUID()}`);

    expect(await creditsOf(userId)).toBe(100 + 20);
  });

  it("rejects a delivery with a bad signature", async () => {
    const userId = await createUser();
    const body = orderPaidBody(userId, randomUUID());
    const res = await auth.handler(
      new Request("http://localhost:3000/api/auth/polar/webhooks", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": "msg_forged",
          "webhook-timestamp": Math.floor(Date.now() / 1000).toString(),
          "webhook-signature": "v1,Zm9yZ2Vk",
        },
        body,
      }),
    );
    expect(res.status).toBe(400);
    expect(await creditsOf(userId)).toBe(100);
  });
});
