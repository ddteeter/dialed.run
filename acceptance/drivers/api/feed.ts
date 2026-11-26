/**
 * The feed port over the feed module's service layer, the way
 * `src/modules/feed/functions.ts`'s handlers call it: H's
 * `profileAtHandleQuery` then its Follow (`followAction`), and E1's
 * `followingFeedQuery`. Through `feed/following`'s door.
 *
 * Deep imports (design 282's debt): `handleInput`, `userIdInput` and
 * `feedInput` (`src/modules/feed/inputs.ts`), clearing at 261's C3 or at
 * P1's `ops.ts`.
 */
import {
  attempt,
  type FeedCard,
  type FeedPort,
  refused,
  type Result,
} from "../../dsl";
import {
  follow,
  followingFeed,
  profileAtHandle,
} from "../../../src/modules/feed/following";
import {
  feedInput,
  handleInput,
  userIdInput,
} from "../../../src/modules/feed/inputs";
import { refusalOf } from "./refusals";
import { verdictOf } from "./verdicts";

async function followAt(userId: string, handle: string): Promise<Result<void>> {
  const at = await profileAtHandle(
    userId,
    handleInput.parse({ handle }).handle,
  );
  if (at.kind !== "runner") return refused("not-found");
  return attempt(async () => {
    const data = userIdInput.parse({ userId: at.profile.userId });
    await follow(userId, data.userId);
  }, refusalOf);
}

export function feedPort(userId: string): FeedPort {
  return {
    follow: (handle) => followAt(userId, handle),
    following: async () => {
      const data = feedInput.parse({});
      const page = await followingFeed(userId, data.cursor);
      return page.items.map((item): FeedCard => ({
        handle: item.authorUsername,
        kitId: item.entryId,
        verdict: verdictOf(item.verdict),
      }));
    },
  };
}
