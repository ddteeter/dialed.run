import { Link } from "@tanstack/react-router";
import { useId } from "react";
import type { JSX } from "react";

import {
  RECOVERY_WORDS,
  recoveryRowWords,
} from "../../../../lib/contracts/api-tokens";
import type { ApiTokenView } from "../view";
import { liveTokens, usedDay } from "./token-words";

/**
 * The recovery lists (design 346; Round 70 #411.8): after Change
 * password, and beside Sign out everywhere, the runner's tokens that
 * still work, since neither revokes one. Each row opens that token's
 * revoke confirm on API tokens. With none, nothing.
 */
export function TokensStillWorking({
  tokens,
  zone,
  now,
  level,
}: Readonly<{
  /**
  The runner's unrevoked tokens; an expired one is left out here.
  */
  tokens: readonly ApiTokenView[];
  zone: string | undefined;
  now: number;
  /**
  Its heading's level, under the page's own headings.
  */
  level: "h2" | "h3";
}>): JSX.Element | undefined {
  const headingId = useId();
  const live = liveTokens(tokens, now);
  if (live.length === 0) return undefined;
  const Heading = level;
  return (
    <section
      data-part="tokens-still-working"
      aria-labelledby={headingId}
      className="flex flex-col gap-2"
    >
      <Heading id={headingId} className="m-0 text-body font-semibold">
        {RECOVERY_WORDS.heading}
      </Heading>
      <p className="m-0 text-small text-quiet">{RECOVERY_WORDS.lead}</p>
      <ul role="list" className="m-0 flex list-none flex-col p-0">
        {live.map((token) => (
          <li key={token.id}>
            <Link
              to="/account/$section"
              params={{ section: "tokens" }}
              search={{ revoke: token.id }}
              className="target inline-flex items-center text-small text-ink underline underline-offset-4"
            >
              {recoveryRowWords(
                token.name,
                token.scope,
                usedDay(token, zone, now),
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
