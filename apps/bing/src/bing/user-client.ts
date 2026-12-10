import { isAPIError } from "better-auth/api";
import type { auth as appAuth } from "../lib/auth.ts";
import { CredentialsError } from "../utils/errors.ts";
import { logger } from "../utils/logger.ts";
import { type BingClient, createBingOAuthClient } from "./client.ts";

/** The Better Auth instance; a type only, so importing this file never opens the database. */
export type BingAuth = typeof appAuth;

/** A Bing Webmaster client acting as the given Better Auth user. */
export async function getUserBingClient(
  userId: string,
  auth: BingAuth,
  connectUrl: string,
): Promise<BingClient> {
  const { internalAdapter } = await auth.$context;
  const account = (await internalAdapter.findAccounts(userId))
    .filter((candidate) => candidate.providerId === "bing")
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )[0];
  if (!account) {
    throw new CredentialsError(
      `No Bing account is connected. Connect Bing at ${connectUrl}, then retry.`,
    );
  }

  let accessToken: string | undefined;
  try {
    // Refreshes the token first when it has expired.
    ({ accessToken } = await auth.api.getAccessToken({
      body: { accountId: account.id, userId },
    }));
  } catch (error) {
    if (isAPIError(error)) {
      logger.warn(
        { statusCode: error.statusCode, code: error.body?.code },
        "Bing access token unavailable",
      );
      throw new CredentialsError(
        `Bing access could not be renewed: the connection may have expired or been revoked. Reconnect Bing at ${connectUrl}.`,
      );
    }
    throw error;
  }
  if (!accessToken) {
    throw new CredentialsError("No Bing access token is stored.");
  }
  return createBingOAuthClient(accessToken);
}
