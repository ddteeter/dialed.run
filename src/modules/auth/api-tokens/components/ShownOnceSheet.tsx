import { useEffect, useRef, useState } from "react";
import type { JSX, RefObject } from "react";

import type { ViewerZone } from "../../../../lib/dates";
import { nowSeconds } from "../../../../lib/now";
import {
  Bracketed,
  ControlFailureBand,
  Dotted,
  FormStatus,
  inFlight,
  INK_PILL,
  Mono,
  MONO_CASED_CLASS,
  PendingLabel,
  SECONDARY_PILL,
  Sheet,
  SheetFooter,
  useControlAction,
} from "../../../../ui";
import type { ApiTokenView } from "../view";
import type { MadeToken } from "./CreateTokenSheet";
import { shownOnceFacts, tokenDay } from "./token-words";

/**
 * How long Copy holds `[ Copied ]` (Round 30 #6d, "for 2s"): a hold, not
 * an animation, so a time rather than a motion token.
 */
export const COPIED_HOLD_MS = 2000;

/**
 * What the shown-once sheet says (Round 30 #6d, Round 70 #411.6; owner,
 * 2026-12-06), and what it announces: the copy's two outcomes, in the
 * placeholder words of design 346.
 */
export const SHOWN_ONCE_WORDS = {
  lead: "You won’t see this again. If you lose it, revoke it and create another.",
  replayed:
    "This token was created, but we can’t show it again. We only keep a fingerprint of it. If you didn’t copy it, revoke it and create another.",
  copied: "Token copied.",
  notCopied:
    "The token didn't copy. It's selected, so you can copy it yourself.",
} as const;

type CopyState = "rest" | "copied" | "refused";

interface ShownOnceProps {
  made: MadeToken;
  viewer: ViewerZone;
  /**
  "Revoke and create another", for a replay: revokes it, then opens Create.
  */
  remake: (token: ApiTokenView) => Promise<void>;
  onDone: () => void;
}

/**
 * After Create: Round 30 #6d's "Copy your token" for a token just made,
 * or Round 70 #411.6's ALREADY MADE for a press the server had answered
 * before, whose value it no longer holds. Done is the only way out
 * (`isDoneOnly`): no scrim, no Escape, no ✕. Once it closes the value is
 * gone from the page, and the server never had more than its hash.
 */
export function ShownOnceSheet(props: Readonly<ShownOnceProps>): JSX.Element {
  const { made, onDone } = props;
  const facts = factsOf(made, props.viewer.homeZone, nowSeconds());
  return made.status === "created" ? (
    <Sheet open isDoneOnly onClose={onDone} label="Copy your token">
      <TokenShown value={made.value} facts={facts} onDone={onDone} />
    </Sheet>
  ) : (
    <Sheet
      open
      isDoneOnly
      onClose={onDone}
      kicker="Already created"
      label={made.token.name}
    >
      <ReplayAnswer {...props} facts={facts} />
    </Sheet>
  );
}

/**
 * The line under the token: its name, what it reads and its expiry; and,
 * for a replay whose token has been revoked since, the day it was.
 */
function factsOf(
  made: MadeToken,
  zone: string | undefined,
  now: number,
): readonly string[] {
  const facts = shownOnceFacts(made.token, zone, now);
  return made.revokedAt === undefined
    ? facts
    : [...facts, `Revoked ${tokenDay(made.revokedAt, zone, now)}`];
}

/**
 * The token, whole and selectable, never masked; Copy; what it is; Done.
 */
function TokenShown({
  value,
  facts,
  onDone,
}: Readonly<{
  value: string;
  facts: readonly string[];
  onDone: () => void;
}>): JSX.Element {
  const valueRef = useRef<HTMLElement>(null);
  const [copy, setCopy] = useCopyState();
  const said = SAID_OF[copy];
  return (
    <div data-part="sheet" className="flex flex-col gap-4">
      <FormStatus>{said}</FormStatus>
      <p className="m-0 text-body text-quiet">{SHOWN_ONCE_WORDS.lead}</p>
      <code
        ref={valueRef}
        data-part="token-value"
        className={`select-all break-all rounded-field border border-hairline p-3 text-ink ${MONO_CASED_CLASS.md}`}
      >
        {value}
      </code>
      <button
        type="button"
        data-state={copy}
        onClick={() => {
          void copied(value, valueRef).then(setCopy);
        }}
        className={`target ${SECONDARY_PILL}`}
      >
        <CopyWord state={copy} />
      </button>
      <span className="flex">
        <Mono step="xs" className="text-muted">
          <Dotted parts={facts} />
        </Mono>
      </span>
      <SheetFooter>
        <button type="button" onClick={onDone} className={`target ${INK_PILL}`}>
          Done
        </button>
      </SheetFooter>
    </div>
  );
}

/**
What the status region says after a copy, and nothing at rest.
*/
const SAID_OF: Readonly<Record<CopyState, string>> = {
  rest: "",
  copied: SHOWN_ONCE_WORDS.copied,
  refused: SHOWN_ONCE_WORDS.notCopied,
};

/**
 * Copy's word: `[ Copied ]` for the hold after a copy, "Select it and
 * copy" after a refused one, and Copy otherwise.
 */
function CopyWord({ state }: Readonly<{ state: CopyState }>): JSX.Element {
  if (state === "copied") return <Bracketed isBare>{" Copied "}</Bracketed>;
  return <>{state === "refused" ? "Select it and copy" : "Copy"}</>;
}

/**
 * The copy's state, back to rest `COPIED_HOLD_MS` after a copy. A refused
 * copy stays until the next press: its words say what to do instead.
 */
function useCopyState(): [CopyState, (state: CopyState) => void] {
  const [copy, setCopy] = useState<CopyState>("rest");
  useEffect(() => {
    if (copy !== "copied") return;
    const timer = globalThis.setTimeout(() => {
      // Only from copied: React cancels this timer a moment after a refused
      // copy's words are drawn, and it can fire in between.
      setCopy((now) => (now === "copied" ? "rest" : now));
    }, COPIED_HOLD_MS);
    return () => {
      globalThis.clearTimeout(timer);
    };
  }, [copy]);
  return [copy, setCopy];
}

/**
 * Puts the token on the clipboard. When the browser refuses, the value
 * is selected instead, so the runner's own copy takes it.
 */
async function copied(
  value: string,
  valueRef: RefObject<HTMLElement | null>,
): Promise<CopyState> {
  try {
    await navigator.clipboard.writeText(value);
    return "copied";
  } catch {
    const node = valueRef.current;
    if (node !== null) globalThis.getSelection()?.selectAllChildren(node);
    return "refused";
  }
}

/**
 * Round 70 #411.6: the press was answered before, and the value went with
 * that answer. Revoke and create another, or Done.
 */
function ReplayAnswer({
  made,
  facts,
  remake,
  onDone,
}: Readonly<ShownOnceProps & { facts: readonly string[] }>): JSX.Element {
  const action = useControlAction({
    action: () => remake(made.token),
    kicker: "Not revoked",
  });
  return (
    <div data-part="sheet" className="flex flex-col gap-4">
      <FormStatus>{action.status}</FormStatus>
      <p className="m-0 text-body text-quiet">{SHOWN_ONCE_WORDS.replayed}</p>
      <span className="flex">
        <Mono step="xs" className="text-muted">
          <Dotted parts={facts} />
        </Mono>
      </span>
      <ControlFailureBand
        failure={action.failure}
        onRetry={action.retry}
        retryRef={action.retryRef}
      />
      <SheetFooter>
        <button
          type="button"
          {...inFlight(action.pending)}
          onClick={() => {
            void action.run();
          }}
          className={`target ${INK_PILL}`}
        >
          <PendingLabel
            label="Revoke and create another"
            pendingLabel="Revoking"
            pending={action.pending}
          />
        </button>
        <button
          type="button"
          onClick={onDone}
          className={`target ${SECONDARY_PILL}`}
        >
          Done
        </button>
      </SheetFooter>
    </div>
  );
}
