import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/*
 * Password hashing for Better Auth, using the same scrypt parameters and the
 * same "<hex salt>:<hex key>" format as its default hasher, so existing hashes
 * keep verifying.
 *
 * The default runs scrypt in JavaScript on the main thread. Each sign-up or
 * sign-in then blocks every other request for the length of the hash. Node's
 * native scrypt runs on the libuv thread pool instead.
 */
const SCRYPT = { N: 16384, r: 16, p: 1, maxmem: 128 * 16384 * 16 * 2 };
const KEY_LENGTH = 64;

function deriveKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize("NFKC"),
      salt,
      KEY_LENGTH,
      SCRYPT,
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = await deriveKey(password, salt);
  return `${salt}:${key.toString("hex")}`;
}

export async function verifyPassword({
  hash,
  password,
}: {
  hash: string;
  password: string;
}): Promise<boolean> {
  const [salt, key] = hash.split(":");
  if (!salt || !key) return false;
  const expected = Buffer.from(key, "hex");
  const actual = await deriveKey(password, salt);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
