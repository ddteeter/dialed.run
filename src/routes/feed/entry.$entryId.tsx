import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { viewerContext } from "../../modules/auth/client";
import { getSession } from "../../modules/auth/functions";
import { EntryDetail } from "../../modules/feed/entries/components/EntryDetail";
import { RetractEntry } from "../../modules/feed/entries/components/RetractEntry";
import {
  entryReportLabel,
  entrySearch,
  noindexHead,
  orBackToFeed,
  shouldAskForVerdict,
} from "../../modules/feed/client";
import { NoticeBand } from "../../modules/safety/notices/components/NoticeBand";
import { ReportAffordance } from "../../modules/safety/reports/components/ReportAffordance";
import { RunRemovals } from "../../modules/safety/takedowns/components/RunRemovals";
import {
  fileReportAction,
  runRemovalsQuery,
} from "../../modules/safety/functions";
import {
  deleteEntryPhotoAction,
  entryDetailQuery,
  recordVerdictPromptedAction,
  retractEntryAction,
  setUsefulAction,
  shouldPromptForVerdictQuery,
  viewerUnitsQuery,
} from "../../modules/feed/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import { useLeaveChanged } from "../../lib/browser/use-leave-changed";
import { runZoneOf } from "../../lib/dates";
import { nowSeconds } from "../../lib/now";

export const Route = createFileRoute("/feed/entry/$entryId")({
  head: noindexHead,
  // `?saved=true` is back from Change pieces with the kit saved;
  // `?report=true` opens the report sheet.
  validateSearch: entrySearch,
  beforeLoad: ({ location }) => viewerContext(getSession, location),
  loader: async ({ params, context: { viewerId } }) => {
    const [found, units, bell] = await Promise.all([
      entryDetailQuery({ data: { entryId: params.entryId } }),
      viewerUnitsQuery(),
      bellStateFn(),
    ]);
    const entry = orBackToFeed(found);
    const [removals, shouldPromptVerdict] = await Promise.all([
      // R-140: a photo the Desk removed from this run, where it was. Only
      // the author is answered any, and only from when this kit existed:
      // the run may carry another.
      runRemovalsQuery({
        data: { runId: entry.runId, since: entry.createdAt },
      }),
      shouldAskForVerdict(entry, viewerId, () =>
        shouldPromptForVerdictQuery({ data: { entryId: params.entryId } }),
      ),
    ]);
    return {
      entry,
      viewerId,
      units,
      bell,
      removals,
      shouldPromptVerdict,
      // Read once here, so the server and the browser agree on the year.
      now: nowSeconds(),
    };
  },
  component: EntryDetailPage,
});

function EntryDetailPage() {
  const { entryId } = Route.useParams();
  const { entry, shouldPromptVerdict, units, viewerId, bell, removals, now } =
    Route.useLoaderData();
  const navigate = useNavigate();
  const leaveChanged = useLeaveChanged();
  const { saved, report } = Route.useSearch();

  return (
    <BelledLayout {...bell}>
      <RunRemovals removals={removals} />
      <EntryDetail
        entry={entry}
        viewerId={viewerId}
        units={units}
        now={now}
        shouldPromptVerdict={shouldPromptVerdict}
        piecesSaved={saved}
        recordPrompted={recordVerdictPromptedAction}
        setUseful={setUsefulAction}
        noticeBand={NoticeBand}
        deletePhoto={deleteEntryPhotoAction}
        reportAffordance={
          <ReportAffordance
            subject={{
              type: "entry",
              id: entryId,
              ...entryReportLabel(
                entry,
                units,
                runZoneOf(entry.conditions?.timeZone, entry.runnerZone),
              ),
              authorId: entry.userId,
              authorName: entry.authorUsername,
            }}
            viewerId={viewerId}
            fileReport={fileReportAction}
            isAsked={report}
            onAnswered={() => {
              // The plain page takes the ask's place, so Back skips it.
              void navigate({
                to: "/feed/entry/$entryId",
                params: { entryId },
                search: { saved },
                replace: true,
              });
            }}
          />
        }
      />
      <RetractEntry
        entry={entry}
        viewerId={viewerId}
        retract={retractEntryAction}
        onRetracted={async () => {
          // The feed says "Kit deleted." (#1633 A3).
          await leaveChanged({ to: "/feed", search: { deleted: true } });
        }}
      />
    </BelledLayout>
  );
}
