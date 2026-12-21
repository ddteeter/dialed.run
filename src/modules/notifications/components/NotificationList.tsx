import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import type { JSX, ReactNode } from "react";

import { viewerDayTimeLabel } from "../../../lib/dates";
import type { ViewerZone } from "../../../lib/dates";
import {
  BracketHeadline,
  ControlFailureBand,
  FormStatus,
  Icon,
  inFlight,
  Mono,
  MONO_CLASS,
  PendingLabel,
  PhoneBell,
  useControlAction,
} from "../../../ui";
import type { listNotifications } from "../service";
import { notificationTarget, type NotificationTarget } from "../target";

type NotificationRow = Awaited<ReturnType<typeof listNotifications>>[number];

/**
 * The server function, handed in rather than imported.
 *
 * `../functions` pulls TanStack Start's virtual server entry, and a file
 * that reaches it cannot be imported by any test — in either vitest
 * project, because the constraint is the import graph and not the runtime.
 * So the route wires it and this renders. The prop's shape is the server
 * function's own, so the route passes it with no wrapper.
 */
export interface NotificationListProps {
  notifications: readonly NotificationRow[];
  /**
   * The press, held to the list it was made on (#1408): it marks the rows
   * at or below `through`, the newest it would clear, so a notice that
   * arrived or was raised again since stays unread.
   */
  markAllRead: (input: {
    data: { through: { createdAt: number; id: string } };
  }) => Promise<unknown>;
  /**
   * Whose clock the times read on: the home place's, or marked UTC (R-96).
   */
  viewer: ViewerZone;
}

/**
 * Screen M, redrawn to S2c in round 22 (item 13) and to Round 55's 183
 * and 184.
 *
 * - **One `--panel` list** with hairline dividers: edge to edge on the
 *   phone, a hairline edge and RADIUS.card at desk (184b). **Unread is the
 *   pink dot and ink**, never a fill; read has no dot and is `--quiet`.
 * - **Every row is TYPE.body 400**, never underlined. A row that opens
 *   something is a link the row's width, ending in a `--muted` chevron; a
 *   row that opens nothing has none (183).
 * - **A 44 row above the list** (184a): the unread count in MONO.xs, and
 *   Mark all read at its right, on `useControlAction` (round 23, item 9):
 *   while it works its label breathes `[ Marking ]` and the rows stay as
 *   they are; on success the screen reloads; on failure the band says
 *   `Nothing marked`. Once nothing is unread the row stays and reads ALL
 *   READ, so the list never jumps.
 * - **Empty is S2b**, centred in the ruled panel (184c).
 *
 * `data-part` names are round 22's, so the conformance harness can find
 * the same regions on the board and here.
 */
export function NotificationList({
  notifications,
  markAllRead,
  viewer,
}: Readonly<NotificationListProps>) {
  return (
    <div className="flex flex-col gap-3">
      {/* The phone's bell ends the first row (Design 169.1). A tab root's
          title is TYPE.title in its own case (R58·286); TYPE.display is
          the payoff. At 320 (reflow) the word may still break rather than
          push the bell off the screen. */}
      <div className="flex items-start gap-3">
        <h1 className="m-0 min-w-0 flex-1 font-display text-title wrap-anywhere">
          Notifications
        </h1>
        <PhoneBell />
      </div>
      <div className="flex flex-col">
        <MarkAllRow notifications={notifications} markAllRead={markAllRead} />
        {notifications.length === 0 ? (
          <Quiet />
        ) : (
          <ul
            role="list"
            data-part="notification-list"
            className={`flex list-none flex-col divide-y divide-hairline p-0 ${panelClass()}`}
          >
            {notifications.map((notification) => (
              <NotificationItem
                key={notification.id}
                notification={notification}
                viewer={viewer}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * The list's one surface (184b): `--panel` with a hairline above and
 * below, edge to edge across the phone's 20 gutter; at desk a hairline
 * edge all round and RADIUS.card.
 */
function panelClass() {
  const classes =
    "m-0 -mx-5 border-y border-hairline bg-panel desk:mx-0 desk:overflow-hidden desk:rounded-card desk:border-x";
  return classes;
}

function countClass() {
  const classes = `${MONO_CLASS.xs} text-muted`;
  return classes;
}

/**
 * 184a's row: the count at the left, Mark all read at the right while it
 * would clear something. An unread verdict reminder whose run still owes
 * one is not markable (the server leaves it unread), so it counts but is
 * offered no button that could only do nothing (PR #102 review).
 *
 * **Success is said, and focus stays on the screen** (#1120): the button
 * leaves once nothing is markable, so focus would fall to the page and a
 * reader would hear nothing. The region says "All marked read." (owner,
 * 2026-12-03), and focus goes to the count line, which stays and reads
 * ALL READ after the reload.
 */
function MarkAllRow({
  notifications,
  markAllRead,
}: Readonly<Omit<NotificationListProps, "viewer">>): JSX.Element {
  const navigate = useNavigate();
  const [marked, setMarked] = useState(0);
  // A new ref for each success, so React hands it the line again and it
  // takes focus once per success, never on the first draw. Null is the
  // line leaving (React calls the ref again then).
  const focusOnceMarked = useCallback(
    (line: HTMLSpanElement | null) => {
      if (line !== null && marked > 0) line.focus();
    },
    [marked],
  );
  const marking = useControlAction({
    action: (through: { createdAt: number; id: string }) =>
      markAllRead({ data: { through } }),
    kicker: "Nothing marked",
    succeeded: "All marked read.",
    // Back to the same screen, so the loader re-runs and the rows come
    // back as the server now has them rather than as this guesses.
    onSuccess: async () => {
      await navigate({ to: "/notifications" });
      setMarked((times) => times + 1);
    },
  });
  const unread = notifications.filter(
    (notification) => !notification.read,
  ).length;
  // Newest first, so the first markable row is the newest one it clears.
  const newestMarkable = notifications.find(
    (notification) => notification.markable,
  );
  return (
    <>
      <div
        data-part="mark-all-row"
        className="flex min-h-target items-center justify-between gap-4"
      >
        {/* MONO.xs as `Mono` draws it, on a span that can hold focus:
            `Mono` takes no ref. */}
        <span
          ref={focusOnceMarked}
          tabIndex={-1}
          data-part="unread-count"
          className={countClass()}
        >
          {unread === 0 ? "All read" : `${String(unread)} unread`}
        </span>
        {newestMarkable === undefined ? undefined : (
          <button
            type="button"
            data-part="mark-all"
            data-state={marking.pending ? "pending" : "rest"}
            {...inFlight(marking.pending)}
            onClick={() => {
              void marking.run({
                createdAt: newestMarkable.createdAt,
                id: newestMarkable.id,
              });
            }}
            className="target cursor-pointer border-none bg-transparent p-0 text-body font-bold text-ink underline underline-offset-4"
          >
            <PendingLabel
              label="Mark all read"
              pendingLabel="Marking"
              pending={marking.pending}
            />
          </button>
        )}
      </div>
      <ControlFailureBand
        failure={marking.failure}
        onRetry={marking.retry}
        retryRef={marking.retryRef}
      />
      <FormStatus>{marking.status}</FormStatus>
    </>
  );
}

/**
S2b, confirmed verbatim, centred in the ruled panel (184c).
*/
function Quiet(): JSX.Element {
  return (
    <div
      data-part="notification-list"
      data-state="empty"
      className={`flex flex-col items-center gap-2 px-8 py-12 text-center ${panelClass()}`}
    >
      {/* A heading, as every other title-size line in the app is: a
          paragraph drawn as one is axe's `p-as-heading` (#566). */}
      {/* Drawn, not said (D-150): a reader hears "Quiet". */}
      <BracketHeadline step="title">Quiet</BracketHeadline>
      <p className="m-0 text-lead">
        Log a run and we&rsquo;ll ask you one question about it. That&rsquo;s
        most of what lands here.
      </p>
    </div>
  );
}

/**
 * The row's two tones (183): unread is ink beside the dot, read is
 * `--quiet` with none. The row, link or not, is one shape.
 */
const ROW_CLASS = {
  unread: "flex items-start gap-3 px-6 py-3 text-ink no-underline",
  read: "flex items-start gap-3 px-6 py-3 text-quiet no-underline",
} as const;

function NotificationItem({
  notification,
  viewer,
}: Readonly<{
  notification: NotificationRow;
  viewer: ViewerZone;
}>): JSX.Element {
  const state = notification.read ? "read" : "unread";
  const target = notificationTarget(notification, viewer);
  const content = (
    <>
      {/* The dot's width is kept on a read row as indent, so the text
          column does not jump when a row is read. */}
      <span
        aria-hidden="true"
        className={`mt-2 block size-2 shrink-0 rounded-pill ${
          notification.read ? "" : "bg-action"
        }`}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        {/* The dot is what the eye gets; a screen reader gets the word. */}
        {notification.read ? undefined : (
          <span className="sr-only">Unread</span>
        )}
        {/* A second line, which a Decline's reason is, keeps its break
            (R48·129f). */}
        <span
          data-part="notification-body"
          className="text-body font-normal whitespace-pre-line"
        >
          {notification.body}
        </span>
        <Mono step="xs" className="text-muted">
          {viewerDayTimeLabel(notification.createdAt, viewer)}
        </Mono>
      </span>
      {target === undefined ? undefined : (
        <Icon
          name="forward"
          size={16}
          className="shrink-0 self-center text-muted"
        />
      )}
    </>
  );
  return (
    <li data-part="notification-row" data-state={state}>
      {target === undefined ? (
        <div className={ROW_CLASS[state]}>{content}</div>
      ) : (
        <TargetLink target={target} className={ROW_CLASS[state]}>
          {content}
        </TargetLink>
      )}
    </li>
  );
}

/**
 * Where a row goes (`notificationTarget`): the row's whole width is the
 * link, so its hit area is the row.
 */
function TargetLink({
  target,
  className,
  children,
}: Readonly<{
  target: NotificationTarget;
  className: string;
  children: ReactNode;
}>): JSX.Element {
  switch (target.to) {
    case "garment": {
      return (
        <Link
          to="/closet/$itemId"
          params={{ itemId: target.itemId }}
          className={`target ${className}`}
        >
          {children}
        </Link>
      );
    }
    case "profile": {
      return (
        <Link
          to="/feed/u/$handle"
          params={{ handle: target.handle }}
          className={`target ${className}`}
        >
          {children}
        </Link>
      );
    }
    case "own-profile": {
      return (
        <Link to="/feed/me" className={`target ${className}`}>
          {children}
        </Link>
      );
    }
    case "upload": {
      return (
        <Link
          to="/runs/new"
          search={{ date: target.date }}
          className={`target ${className}`}
        >
          {children}
        </Link>
      );
    }
  }
}
