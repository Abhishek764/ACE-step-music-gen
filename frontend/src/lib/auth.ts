import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { db } from "~/server/db";
import { Polar } from "@polar-sh/sdk";
import { env } from "~/env";
import { hashPassword, verifyPassword } from "~/lib/password";
import { grantOrderCredits } from "~/server/credits";
import { ensurePolarCustomer } from "~/server/polar-customer";
import {
  polar,
  checkout,
  portal,
  webhooks,
} from "@polar-sh/better-auth";

const polarClient = new Polar({
  accessToken: env.POLAR_ACCESS_TOKEN,
  server: "sandbox",
});

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: env.BETTER_AUTH_URL ? [env.BETTER_AUTH_URL] : undefined,
  database: prismaAdapter(db, {
    provider: "postgresql",
  }),
  emailAndPassword: {
    enabled: true,
    password: { hash: hashPassword, verify: verifyPassword },
  },
  databaseHooks: {
    user: {
      create: {
        // The Polar plugin's own sign-up hook throws when Polar is unreachable,
        // after the user row is already written, which locks the email out.
        after: (user) => ensurePolarCustomer(polarClient, user),
      },
    },
  },
  plugins: [
    polar({
      client: polarClient,
      createCustomerOnSignUp: false,
      use: [
        checkout({
          products: [
            {
              productId: "a209b547-608c-44e7-9178-4976a73c7135",
              slug: "small",
            },
            {
              productId: "11bce5cb-bfda-4c8f-afcc-4a512e2d7361",
              slug: "medium",
            },
            {
              productId: "7ddf3794-111c-45ba-bd4c-36935d8ed81b",
              slug: "large",
            },
          ],
          successUrl: "/",
          authenticatedUsersOnly: true,
        }),
        portal(),
        webhooks({
          secret: env.POLAR_WEBHOOK_SECRET,
          onOrderPaid: async (order) => {
            const externalCustomerId = order.data.customer.externalId;

            if (!externalCustomerId) {
              console.error("No external customer ID found.");
              throw new Error("No external customer id found.");
            }

            await grantOrderCredits({
              orderId: order.data.id,
              productId: order.data.productId,
              userId: externalCustomerId,
            });
          },
        }),
      ],
    }),
  ],
});
