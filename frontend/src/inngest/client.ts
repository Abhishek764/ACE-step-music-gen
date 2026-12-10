import { Inngest } from "inngest";

// The SDK reads INNGEST_EVENT_KEY, INNGEST_SIGNING_KEY, INNGEST_DEV and
// INNGEST_BASE_URL from the environment, so no explicit options are needed.
export const inngest = new Inngest({ id: "music-generator" });
