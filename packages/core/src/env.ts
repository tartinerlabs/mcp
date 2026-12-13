/** Environment variables, such as `process.env`. */
export type Env = Record<string, string | undefined>;

/** `process.env` where it exists, else empty. */
export function processEnv(): Env {
  return (globalThis as { process?: { env: Env } }).process?.env ?? {};
}
