/**
 * A read token's own words (design 346 §Tokens): what it may read. Here,
 * not in `modules/auth`, so Settings' form reads the same rules the
 * server parses with.
 */
/**
 * What a token may read, fixed when it is made: `everything` the runner's
 * closet holds, or `shared_and_public`, only what they already show other
 * runners. The first is the default.
 */
export const apiTokenScopes = ["everything", "shared_and_public"] as const;

