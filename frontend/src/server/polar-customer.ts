import type { Polar } from "@polar-sh/sdk";

type AuthUser = { id: string; email: string; name: string };

/**
 * Link a new user to a Polar customer, best effort.
 *
 * Runs after the user row is written. If Polar is down, sign-up must still
 * succeed: checkout passes the user id as the external customer id, so Polar
 * creates or links the customer at purchase time anyway.
 */
export async function ensurePolarCustomer(polar: Polar, user: AuthUser) {
  try {
    const { result } = await polar.customers.list({ email: user.email });
    const existing = result.items[0];
    if (existing) {
      if (existing.externalId !== user.id) {
        await polar.customers.update({
          id: existing.id,
          customerUpdate: { externalId: user.id },
        });
      }
      return;
    }
    await polar.customers.create({
      email: user.email,
      name: user.name,
      externalId: user.id,
    });
  } catch (error) {
    console.error(
      `Polar customer sync failed for user ${user.id}; it will be linked at checkout.`,
      error,
    );
  }
}
