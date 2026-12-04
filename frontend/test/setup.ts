// Integration tests run against a throwaway Postgres database.
// Point TEST_DATABASE_URL at it and run `npx prisma db push` once before testing.
const testDb = process.env.TEST_DATABASE_URL;
if (!testDb) {
  throw new Error(
    "TEST_DATABASE_URL is not set. Tests need a disposable Postgres database.",
  );
}

const defaults: Record<string, string> = {
  DATABASE_URL: testDb,
  NODE_ENV: "test",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-00",
  BETTER_AUTH_URL: "http://localhost:3000",
  MODAL_KEY: "test-modal-key",
  MODAL_SECRET: "test-modal-secret",
  AWS_ACCESS_KEY_ID: "AKIATESTTESTTESTTEST",
  AWS_SECRET_ACCESS_KEY_ID: "test-aws-secret",
  AWS_REGION: "us-east-1",
  S3_BUCKET_NAME: "test-bucket",
  GENERATE_FROM_DESCRIPTION: "http://127.0.0.1:1/generate_from_description",
  GENERATE_WITH_LYRICS: "http://127.0.0.1:1/generate_with_lyrics",
  GENERATE_FROM_DESCRIBED_LYRICS: "http://127.0.0.1:1/generate_with_described_lyrics",
  POLAR_ACCESS_TOKEN: "polar_test_token",
  POLAR_WEBHOOK_SECRET: "test-webhook-secret",
};

for (const [key, value] of Object.entries(defaults)) {
  process.env[key] = key === "DATABASE_URL" ? value : (process.env[key] ?? value);
}
