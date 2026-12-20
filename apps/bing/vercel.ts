import type { VercelConfig } from "@vercel/config/v1";

export const config: VercelConfig = {
  regions: ["sin1"],
  // Skip commits by semantic-release-bot, such as its release commit (exit 0 = skip).
  ignoreCommand:
    'test "$VERCEL_GIT_COMMIT_AUTHOR_LOGIN" = semantic-release-bot || test "$VERCEL_GIT_COMMIT_AUTHOR_NAME" = semantic-release-bot',
};
