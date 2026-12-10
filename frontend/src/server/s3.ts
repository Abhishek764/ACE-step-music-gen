import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "~/env";

/**
 * Sign a one-hour GET URL for any key in the bucket.
 *
 * Server-only: callers must check that the user may read the object. This must
 * never be exported from a "use server" module, or it becomes a public
 * endpoint that signs any key.
 */
export async function getPresignedUrl(key: string) {
  const s3Client = new S3Client({
    region: env.AWS_REGION,
    // Optional: point at any S3-compatible store (e.g. Neon Object Storage)
    ...(env.S3_ENDPOINT_URL
      ? { endpoint: env.S3_ENDPOINT_URL, forcePathStyle: true }
      : {}),
    credentials: {
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY_ID,
    },
  });

  const command = new GetObjectCommand({
    Bucket: env.S3_BUCKET_NAME,
    Key: key,
  });

  return await getSignedUrl(s3Client, command, {
    expiresIn: 3600,
  });
}
