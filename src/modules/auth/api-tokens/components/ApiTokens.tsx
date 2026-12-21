import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { JSX } from "react";

import {
  API_TOKEN_SCOPE_WORDS,
  API_TOKENS_HELD_MAX,
} from "../../../../lib/contracts/api-tokens";
import { ControlRefusal } from "../../../../lib/control-refusal";
import type { ViewerZone } from "../../../../lib/dates";
import { nowSeconds } from "../../../../lib/now";
import {
  Bracketed,
  ConfirmSheet,
  Dotted,
  FormStatus,
  focusOnMount,
  Mono,
  SECONDARY_PILL,
  useControlAction,
} from "../../../../ui";
import type { ApiTokenCreated } from "../create";
import type { RevokeResult } from "../held";
import type { TokenLinkSent, TokenLinkState } from "../link";
import type { ApiTokenView } from "../view";
import { createWords, CreateTokenSheet } from "./CreateTokenSheet";
import type { ApiTokenCreateData, MadeToken } from "./CreateTokenSheet";
import { ShownOnceSheet } from "./ShownOnceSheet";
import { TokenLinkAsk } from "./TokenLinkAsk";
import { hasExpired, rowFacts, tokenDay } from "./token-words";

/**
 * The page's words where Round 30 #6 gives them (#6a, #6e, #4a), and
 * what the status region says after a revoke: "Revoked biglongrun
 * build.", and from the email's link, #6f's "Change your password next."
 */
export const TOKENS_WORDS = {
  lead: "A token lets your own tools read your dialed.run data. For example, a blog can show how a jacket did.",
  revokeBody:
    "Anything using it stops working straight away. This can’t be undone.",
  behindOnTerms: "Accept the Terms to change this.",
  // Placeholder (design 346; Design ask #1655): a revoke the signed-in
  // account holds no such token for, as when another tab signed in as
  // someone else.
  notOnThisAccount: "That token isn’t on the account you’re signed in to.",
} as const;

type Revoke = ApiTokensProps["revoke"];

/**
 * Revoke a token, or refuse in the control's band: "not-found" means the
 * signed-in account holds no such token, so nothing was revoked. A token
 * already revoked by this account answers "revoked".
 */
async function revokeOwn(revoke: Revoke, tokenId: string): Promise<void> {
  const result = await revoke({ data: { tokenId } });
  if (result === "not-found") {
    throw new ControlRefusal(TOKENS_WORDS.notOnThisAccount);
  }
}

/**
What the status region says once a token is revoked.
*/
export function revokedSentence(name: string, isFromEmail: boolean): string {
  return isFromEmail
    ? `Revoked ${name}. Change your password next.`
    : `Revoked ${name}.`;
}

/**
The runner's zone and the moment the page was drawn: what dates are said on.
*/
interface Clock {
  readonly zone: string | undefined;
  readonly now: number;
}

/**
Which sheet is open, if any.
*/
type Open =
  | { readonly sheet: "create" }
  | { readonly sheet: "shown"; readonly made: MadeToken }
  | {
      readonly sheet: "revoke";
      readonly token: ApiTokenView;
      readonly isFromEmail: boolean;
    };

/**
 * The link Create proves with: the page's emailed link, while it is live,
 * for an account with no password. An account with one proves with it.
 */
function linkProof(
  props: Readonly<Pick<ApiTokensProps, "hasPassword" | "link" | "linkState">>,
): string | undefined {
  return props.hasPassword || props.linkState !== "live"
    ? undefined
    : props.link;
}

/**
 * The sheet a page load opens: the revoke confirm for the token the
 * email's "This wasn't me" names, when it is one of the runner's own live
 * tokens; else Create, when the page was opened with a live link (owner,
 * 2026-12-13). Any other id opens nothing and names nothing.
 */
function openOnArrival(
  props: Readonly<
    Pick<
      ApiTokensProps,
      "tokens" | "revokeAsked" | "hasPassword" | "link" | "linkState"
    >
  >,
): Open | undefined {
  const token = props.tokens.find(({ id }) => id === props.revokeAsked);
  if (token !== undefined) return { sheet: "revoke", token, isFromEmail: true };
  return linkProof(props) === undefined ? undefined : { sheet: "create" };
}

export interface ApiTokensProps {
  tokens: readonly ApiTokenView[];
  viewer: ViewerZone;
  /**
   * With none (an account made with Google), Create proves with a link
   * emailed to `address` instead (owner, 2026-12-13).
   */
  hasPassword: boolean;
  /**
  The account's address, where the link goes.
  */
  address: string;
  /**
  The emailed link in the page's search (`?link=`), and what it is now.
  */
  link: string | undefined;
  linkState: TokenLinkState;
  sendLink: () => Promise<TokenLinkSent>;
  /**
  Takes the spent link out of the page's search, which loads the list again.
  */
  onLinkSpent: () => Promise<void>;
  /**
   * Behind on the terms (D-103): the list shows and Revoke works, and
   * Create waits for Accept.
   */
  isBehindOnTerms: boolean;
  create: (input: { data: ApiTokenCreateData }) => Promise<ApiTokenCreated>;
  revoke: (input: { data: { tokenId: string } }) => Promise<RevokeResult>;
  /**
  The token the email's link names (`?revoke=`).
  */
  revokeAsked: string | undefined;
  /**
  Loads the list again, after a token is made or revoked.
  */
  onChanged: () => Promise<void>;
}

/**
 * Settings › Account › API tokens (Round 30 #6, with Round 70 #411's
 * scope, expiry and proof; design 346): what a token is, the runner's
 * live tokens newest first, and Create, or why not. A token's value is
 * shown once, in the sheet that follows Create, and never again.
 */
export function ApiTokens(props: Readonly<ApiTokensProps>): JSX.Element {
  const { tokens, viewer, revoke, onChanged } = props;
  const [open, setOpen] = useState<Open | undefined>(() =>
    openOnArrival(props),
  );
  const [said, setSaid] = useState("");
  const listRef = useRef<HTMLElement>(null);
  const close = (): void => {
    setOpen(undefined);
  };
  const clock: Clock = { zone: viewer.homeZone, now: nowSeconds() };

  return (
    <section
      ref={listRef}
      tabIndex={-1}
      data-part="api-tokens"
      className="flex flex-col gap-6 outline-none"
    >
      <FormStatus>{said}</FormStatus>
      <p className="m-0 text-body text-quiet">{TOKENS_WORDS.lead}</p>
      {tokens.length === 0 ? undefined : (
        <ul role="list" className="m-0 flex list-none flex-col p-0">
          {tokens.map((token) => (
            <TokenRow
              key={token.id}
              token={token}
              clock={clock}
              onRevoke={() => {
                setOpen({ sheet: "revoke", token, isFromEmail: false });
              }}
            />
          ))}
        </ul>
      )}
      <CreateEntry
        held={tokens.length}
        isBehindOnTerms={props.isBehindOnTerms}
        onCreate={() => {
          setOpen({ sheet: "create" });
        }}
        ask={
          props.hasPassword || props.linkState === "live" ? undefined : (
            <TokenLinkAsk
              address={props.address}
              isRunOut={props.linkState === "run-out"}
              viewer={viewer}
              send={props.sendLink}
              onHasPassword={onChanged}
            />
          )
        }
      />
      {open?.sheet === "create" ? (
        <CreateTokenSheet
          create={props.create}
          viewer={viewer}
          link={linkProof(props)}
          onMade={(made) => {
            setOpen({ sheet: "shown", made });
            void (props.link === undefined ? onChanged() : props.onLinkSpent());
          }}
          onClose={close}
        />
      ) : undefined}
      {open?.sheet === "shown" ? (
        <ShownOnceSheet
          made={open.made}
          viewer={viewer}
          remake={async (token) => {
            await revokeOwn(revoke, token.id);
            await onChanged();
            setOpen({ sheet: "create" });
          }}
          onDone={close}
        />
      ) : undefined}
      {open?.sheet === "revoke" ? (
        <RevokeSheet
          token={open.token}
          clock={clock}
          revoke={revoke}
          onRevoked={async () => {
            await onChanged();
            close();
            setSaid(revokedSentence(open.token.name, open.isFromEmail));
            // The row and its Revoke are gone: the list takes the focus.
            // The ref is empty only once the page has gone, and ui's
            // focusOnMount already skips that case.
            focusOnMount(listRef.current);
          }}
          onClose={close}
        />
      ) : undefined}
    </section>
  );
}

/**
 * Round 30 #6b's row: the name and Revoke, then what it reads and its
 * dates. What it reads is `[EVERYTHING]` in ink, bracketed because it is
 * the one to notice, or SHARED ONLY in `--muted`. An expired token says
 * so in `--cold-text` and stays until it is revoked (Round 70 #411.4).
 */
function TokenRow({
  token,
  clock,
  onRevoke,
}: Readonly<{
  token: ApiTokenView;
  clock: Clock;
  onRevoke: () => void;
}>): JSX.Element {
  const { now } = clock;
  const facts = rowFacts(token, clock.zone, now);
  return (
    <li
      data-part="token-row"
      data-state={hasExpired(token, now) ? "expired" : undefined}
      className="flex flex-col gap-1 border-b border-hairline py-3"
    >
      <span className="flex items-center justify-between gap-3">
        <span className="min-w-0 break-words text-body font-semibold">
          {token.name}
        </span>
        <button
          type="button"
          aria-label={`Revoke ${token.name}`}
          onClick={onRevoke}
          className="target shrink-0 cursor-pointer border-none bg-transparent p-0 text-body font-bold text-cold-text"
        >
          Revoke
        </button>
      </span>
      <ScopeWord token={token} />
      <span className="flex flex-wrap gap-x-2">
        <Mono step="xs" className="text-muted">
          <Dotted parts={facts.made} />
        </Mono>
        {facts.expiry === undefined ? undefined : (
          <Mono
            step="xs"
            className={hasExpired(token, now) ? "text-cold-text" : "text-muted"}
          >
            {facts.expiry}
          </Mono>
        )}
      </span>
    </li>
  );
}

/**
What a row says a token reads.
*/
function ScopeWord({ token }: Readonly<{ token: ApiTokenView }>): JSX.Element {
  const word = API_TOKEN_SCOPE_WORDS[token.scope].short;
  return (
    <span className="flex">
      {token.scope === "everything" ? (
        <Bracketed step="xs" className="text-ink">
          {word}
        </Bracketed>
      ) : (
        <Mono step="xs" className="text-muted">
          {word}
        </Mono>
      )}
    </span>
  );
}

/**
 * Create, an outline pill (Round 30 #6a: a secondary action on a
 * settings page), or for an account with no password and no live link,
 * `ask`, which emails one; at the most a runner may hold, the hint that
 * says so; and behind on the terms, #4a's hint with its way to Accept.
 */
function CreateEntry({
  held,
  isBehindOnTerms,
  onCreate,
  ask,
}: Readonly<{
  held: number;
  isBehindOnTerms: boolean;
  onCreate: () => void;
  ask: JSX.Element | undefined;
}>): JSX.Element {
  if (isBehindOnTerms) {
    return (
      <p className="m-0 text-small text-muted">
        {TOKENS_WORDS.behindOnTerms}{" "}
        <Link
          data-target="inline"
          to="/account/terms"
          className="font-semibold text-ink underline underline-offset-4"
        >
          Accept
        </Link>
      </p>
    );
  }
  if (held >= API_TOKENS_HELD_MAX) {
    return <p className="m-0 text-small text-muted">{createWords().heldMax}</p>;
  }
  return (
    ask ?? (
      <button
        type="button"
        onClick={onCreate}
        className={`target self-start px-5 ${SECONDARY_PILL}`}
      >
        Create a token
      </button>
    )
  );
}

interface RevokeSheetProps {
  token: ApiTokenView;
  clock: Clock;
  revoke: ApiTokensProps["revoke"];
  onRevoked: () => Promise<void>;
  onClose: () => void;
}

/**
 * Round 30 #6e: Revoke, in ink (a stop the runner asked for, never
 * pink), or Keep it, where the focus lands. When last used is the cost,
 * so it is said. A failure keeps the sheet open with its band.
 */
function RevokeSheet({
  token,
  clock,
  revoke,
  onRevoked,
  onClose,
}: Readonly<RevokeSheetProps>): JSX.Element {
  const action = useControlAction({
    action: async () => {
      await revokeOwn(revoke, token.id);
      await onRevoked();
    },
    kicker: "Not revoked",
  });
  const used =
    token.lastUsedAt === undefined
      ? "Never used"
      : `Last used ${tokenDay(token.lastUsedAt, clock.zone, clock.now)}`;
  return (
    <>
      <FormStatus>{action.status}</FormStatus>
      <ConfirmSheet
        open
        state="revoke-token"
        heading={`Revoke “${token.name}”?`}
        body={
          <>
            {TOKENS_WORDS.revokeBody}
            <span className="mt-3 flex">
              <Mono step="xs" className="text-muted">
                {used}
              </Mono>
            </span>
          </>
        }
        verb="Revoke"
        pendingVerb="Revoking"
        action={action}
        onClose={onClose}
      />
    </>
  );
}
