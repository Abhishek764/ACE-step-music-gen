import { Prisma } from "@prisma/client";
import { db } from "~/server/db";

/** Credits granted per Polar product. */
export const CREDIT_PACKS: Record<string, number> = {
  "a209b547-608c-44e7-9178-4976a73c7135": 10, // small
  "11bce5cb-bfda-4c8f-afcc-4a512e2d7361": 25, // medium
  "7ddf3794-111c-45ba-bd4c-36935d8ed81b": 50, // large
};

/**
 * Grant the credits for a paid order exactly once.
 *
 * Polar retries webhook deliveries, and retries can overlap. Recording the
 * order and incrementing the balance in one transaction, keyed by order id,
 * makes repeat deliveries a no-op.
 *
 * @returns credits granted by this call (0 if the order was already applied)
 */
export async function grantOrderCredits(order: {
  orderId: string;
  productId: string;
  userId: string;
}): Promise<number> {
  const credits = CREDIT_PACKS[order.productId];
  if (credits === undefined) {
    throw new Error(`Unknown Polar product ${order.productId} on order ${order.orderId}`);
  }

  try {
    await db.$transaction([
      db.creditPurchase.create({
        data: {
          orderId: order.orderId,
          productId: order.productId,
          userId: order.userId,
          credits,
        },
      }),
      db.user.update({
        where: { id: order.userId },
        data: { credits: { increment: credits } },
      }),
    ]);
    return credits;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return 0; // already granted
    }
    throw error;
  }
}
