import {
  Link,
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";

import {
  AccountUnlessBehindOnTerms,
  AccountWhileBehind,
} from "../../modules/account/terms/components/AccountWhileBehind";
import { ChangeEmail } from "../../modules/account/verification/components/ChangeEmail";
import { DeleteAccount } from "../../modules/account/data/components/DeleteAccount";
import { ConfirmEmailBand } from "../../modules/account/verification/components/ConfirmEmailBand";
import { ExportRow } from "../../modules/account/data/components/ExportRow";
import {
  accountPageQuery,
  requestDeletionFn,
  requestEmailChangeFn,
  requestExportFn,
  resendConfirmationFn,
} from "../../modules/account/functions";
import {
  ACCOUNT_SECTION_BACKS,
  ACCOUNT_SECTION_TITLES,
  DELETE_REAUTH_RETURN,
  accountSectionOrNotFound,
  accountSectionSearch,
  doesReadTokens,
  tokenLinkOn,
} from "../../modules/account/client";
import { ApiTokens } from "../../modules/auth/api-tokens/components/ApiTokens";
import { liveTokenCount } from "../../modules/auth/api-tokens/components/token-words";
import { TokensStillWorking } from "../../modules/auth/api-tokens/components/TokensStillWorking";
import { signOutEverywhere } from "../../modules/auth/client";
import { ChangePassword } from "../../modules/auth/components/ChangePassword";
import { SignOutButton } from "../../modules/auth/components/SignOutButton";
import {
  apiTokensQuery,
  changeCredentialFn,
  createApiTokenFn,
  requireSession,
  revokeApiTokenFn,
  sendTokenLinkFn,
  tokenLinkQuery,
} from "../../modules/auth/functions";
import {
  GoogleButton,
  useGoogleReauth,
} from "../../modules/auth/components/google-button";
import { saveNotificationSettingsFn } from "../../modules/email/functions";
import { BelledLayout } from "../../modules/notifications/components/BelledLayout";
import { bellStateFn } from "../../modules/notifications/functions";
import {
  AccountIndex,
  NotificationSettings,
} from "../../modules/onboarding/components/Settings";
import { PickedSubPage } from "../../modules/onboarding/components/SettingsSubPage";
import { nowSeconds } from "../../lib/now";

/**
 * The account's settings pages, one route as Settings' own sections are
 * (ACC-7, ACC-8, ACC-11): U1 Account at `sign-in`, its Email, Password and
 * API tokens (design 346), and Notifications — where every email footer's "Email settings" lands.
 * An unknown section is X1. Behind on the terms, U1 is read only, with
 * Sign out everywhere, Get a copy and Delete account live (round 30 #4a;
 * D-95); the root's gate keeps the other sections closed.
 */
export const Route = createFileRoute("/account/$section")({
  validateSearch: accountSectionSearch,
  loaderDeps: ({ search }) => ({ link: search.link }),
  loader: async ({ params, location, deps }) => {
    // Signed in first: a signed-out visitor to a bad section is sent to
    // log in, not told the page does not exist.
    await requireSession(location);
    const section = accountSectionOrNotFound(params.section);
    const link = tokenLinkOn(section, deps.link);
    return {
      section,
      page: await accountPageQuery(),
      bell: await bellStateFn(),
      // Read only where they show: the Account row's count and the list
      // beside Sign out everywhere, API tokens, and the list Change
      // password shows once done (design 346).
      tokens: doesReadTokens(section) ? await apiTokensQuery() : [],
      // Whether API tokens' emailed link can still make a token: read on
      // that page alone, and with no link, no read.
      tokenLink:
        link === undefined
          ? ("none" as const)
          : await tokenLinkQuery({ data: { link } }),
    };
  },
  component: AccountSectionRoute,
});

function AccountSectionRoute() {
  const { section, page, bell, tokens, tokenLink } = Route.useLoaderData();
  const search = Route.useSearch();
  const router = useRouter();
  const navigate = useNavigate();
  // ACC-9's re-authentication for an account made with Google: a fresh
  // sign-in, back to this page with the delete sheet open again.
  const google = useGoogleReauth({
    callbackURL: DELETE_REAUTH_RETURN,
    errorCallbackURL: DELETE_REAUTH_RETURN,
    returnedError: undefined,
    leave: (url) => {
      globalThis.location.assign(url);
    },
  });

  // The tokens that still work, read with the page: Sign out everywhere
  // signs the runner out at once, so its list is read before the press.
  const now = nowSeconds();
  const stillWorking = (level: "h2" | "h3") => (
    <TokensStillWorking
      tokens={tokens}
      zone={page.account.viewer.homeZone}
      now={now}
      level={level}
    />
  );
  // The three U1 keeps live while the runner is behind on the terms, so
  // both pages get the same ones.
  const signOutEverywhereButton = (
    <>
      <SignOutButton
        isEverywhere
        signOut={async () => {
          await signOutEverywhere();
          await router.invalidate();
          await navigate({ to: "/" });
        }}
      />
      {stillWorking("h3")}
    </>
  );
  const exportRow = (
    <ExportRow
      state={page.dataExport}
      isLinkDead={search.export === "expired"}
      request={requestExportFn}
      onRequested={() => router.invalidate()}
      viewer={page.account.viewer}
    />
  );
  const deletion = (
    <DeleteAccount
      hasPassword={page.account.hasPassword}
      request={requestDeletionFn}
      reauth={<GoogleButton google={google} />}
      isReturningFromGoogle={search.deleting === true}
      viewer={page.account.viewer}
      onScheduled={async (purgeAfter) => {
        await router.invalidate();
        await navigate({
          to: "/account/leaving",
          // The home zone rides along: the runner is signed out by the
          // time that page names the day (R-96 (3)).
          search: { on: purgeAfter, zone: page.account.viewer.homeZone },
        });
      }}
    />
  );

  const pages = {
    "sign-in": (
      <AccountUnlessBehindOnTerms
        isBehind={page.isBehindOnTerms}
        behind={
          <AccountWhileBehind
            account={page.account}
            username={page.username}
            isStravaConnected={page.isStravaConnected}
            signOutEverywhere={signOutEverywhereButton}
            dataExport={exportRow}
            deletion={deletion}
          />
        }
      >
        <AccountIndex
          account={page.account}
          username={page.username}
          liveTokens={liveTokenCount(tokens, now)}
          confirmBand={
            <ConfirmEmailBand
              account={page.account}
              resend={resendConfirmationFn}
            />
          }
          signOutEverywhere={signOutEverywhereButton}
          dataExport={exportRow}
          deletion={deletion}
        />
      </AccountUnlessBehindOnTerms>
    ),
    email: (
      <ChangeEmail
        current={page.account.email}
        request={requestEmailChangeFn}
        viewer={page.account.viewer}
      />
    ),
    password: (
      <ChangePassword
        change={changeCredentialFn}
        viewer={page.account.viewer}
        afterChange={stillWorking("h2")}
        reread={() => router.invalidate()}
      />
    ),
    tokens: (
      <ApiTokens
        tokens={tokens}
        viewer={page.account.viewer}
        hasPassword={page.account.hasPassword}
        address={page.account.email}
        link={search.link}
        linkState={tokenLink}
        sendLink={() => sendTokenLinkFn({ data: {} })}
        onLinkSpent={() =>
          navigate({
            to: ".",
            search: (prior) => ({ ...prior, link: undefined }),
            replace: true,
          })
        }
        isBehindOnTerms={page.isBehindOnTerms}
        create={createApiTokenFn}
        revoke={revokeApiTokenFn}
        revokeAsked={search.revoke}
        onChanged={() => router.invalidate()}
      />
    ),
    notifications: (
      <NotificationSettings
        current={page.notifications}
        save={saveNotificationSettingsFn}
        onStale={() => void router.invalidate()}
        changeEmail={
          <Link
            data-target="inline"
            to="/account/$section"
            params={{ section: "email" }}
            className="font-semibold text-ink underline underline-offset-4"
          >
            Change email
          </Link>
        }
      />
    ),
  };

  return (
    <AccountUnlessBehindOnTerms
      isBehind={page.isBehindOnTerms}
      behind={
        // Round 30 #4a: no tab bar, and back goes to the gate.
        <PickedSubPage
          section={section}
          titles={ACCOUNT_SECTION_TITLES}
          pages={pages}
          back="terms"
        />
      }
    >
      <BelledLayout {...bell}>
        <PickedSubPage
          section={section}
          titles={ACCOUNT_SECTION_TITLES}
          pages={pages}
          back={ACCOUNT_SECTION_BACKS[section]}
        />
      </BelledLayout>
    </AccountUnlessBehindOnTerms>
  );
}
