import { useState } from "react";
import type { JSX, ReactNode } from "react";

import {
  API_TOKEN_SCOPE_WORDS,
  API_TOKENS_HELD_MAX,
  API_TOKENS_MADE_PER_DAY,
  apiTokenForm,
  apiTokenFormWithPassword,
  apiTokenScopes,
} from "../../../../lib/contracts/api-tokens";
import type { ApiTokenScope } from "../../../../lib/contracts/api-tokens";
import { currentPasswordLimited } from "../../../../lib/contracts";
import { ControlRefusal } from "../../../../lib/control-refusal";
import { viewerClockLabel } from "../../../../lib/dates";
import type { ViewerZone } from "../../../../lib/dates";
import {
  ChoiceList,
  FieldMessage,
  FormFailureBand,
  FormStatus,
  Sheet,
  SubmitButton,
  TextField,
  useFormSubmit,
  useIdempotencyKey,
} from "../../../../ui";
import { PasswordField } from "../../../../ui/PasswordField";
import type { ApiTokenCreated } from "../create";

/**
What Create sends, as `createApiTokenFn` takes it.
*/
export interface ApiTokenCreateData {
  name: string;
  scope: ApiTokenScope;
  expiresOn?: string | undefined;
  currentPassword?: string | undefined;
  idempotencyKey: string;
}

/**
A token the server made or found: what the sheet hands on.
*/
export type MadeToken = Extract<
  ApiTokenCreated,
  { status: "created" } | { status: "replayed" }
>;

/**
 * The sheet's words where the boards give them (Round 30 #6c, Round 70
 * #411.1–.3; owner, 2026-12-06), and placeholders (design 346) for the
 * two limits, which Create's own hint usually keeps the runner from
 * meeting.
 */
export const CREATE_WORDS = {
  nameHint: "So you can tell your tokens apart.",
  expiresHint: "Leave it empty and it never expires.",
  expiresRefused: "Pick a day after today.",
  passwordHint: "A token reads your runs, so we check it’s you.",
  passwordWrong: "That password isn’t right.",
  needsGoogle: "Sign in with Google again to make a token.",
  heldMax: `You have ${String(API_TOKENS_HELD_MAX)} tokens, the most there can be. Revoke one to make another.`,
  dayLimit: `You’ve made ${String(API_TOKENS_MADE_PER_DAY)} tokens today. Make another tomorrow.`,
} as const;

/**
 * The "field" a Google-only account proves itself with, as Delete
 * account's: the group that holds "Continue with Google", named so the
 * refusal focuses it.
 */
const REAUTH = "reauth";

const SCOPE_LABELS: Readonly<Record<ApiTokenScope, string>> = {
  everything: API_TOKEN_SCOPE_WORDS.everything.label,
  shared_and_public: API_TOKEN_SCOPE_WORDS.shared_and_public.label,
};

const SCOPE_HINTS: Readonly<Record<ApiTokenScope, string>> = {
  everything: API_TOKEN_SCOPE_WORDS.everything.hint,
  shared_and_public: API_TOKEN_SCOPE_WORDS.shared_and_public.hint,
};

/**
A refusal `useFormSubmit` lands on one field.
*/
function refusedOn(field: string, message: string): Error {
  return Object.assign(new Error(message), {
    issues: [{ path: [field], message }],
  });
}

/**
 * What a refusal from Create says, and where: a proof on its field, a
 * day on the date, and the two limits in the sheet's band. A made or
 * replayed token comes back as it is.
 */
function madeOrRefused(result: ApiTokenCreated, viewer: ViewerZone): MadeToken {
  switch (result.status) {
    case "created":
    case "replayed": {
      return result;
    }
    case "wrong-password": {
      throw refusedOn("currentPassword", CREATE_WORDS.passwordWrong);
    }
    case "password-limited": {
      const clock = viewerClockLabel(result.until, viewer);
      throw refusedOn("currentPassword", currentPasswordLimited(clock));
    }
    case "reauth": {
      throw refusedOn(REAUTH, CREATE_WORDS.needsGoogle);
    }
    case "expiry-not-after-today": {
      throw refusedOn("expiresOn", CREATE_WORDS.expiresRefused);
    }
    case "held-max": {
      throw new ControlRefusal(CREATE_WORDS.heldMax);
    }
    case "day-limit": {
      throw new ControlRefusal(CREATE_WORDS.dayLimit);
    }
  }
}

/**
 * Round 30 #6c, with Round 70 #411's expiry, scope and proof: a name,
 * what it can read (Everything, the default, or Shared and public only),
 * an optional last day, and the password, or, for an account made with
 * Google, a fresh Google sign-in. Its key is minted as it opens, so a
 * retry or a second press makes one token.
 */
export function CreateTokenSheet({
  hasPassword,
  create,
  reauth,
  viewer,
  onMade,
  onClose,
}: Readonly<{
  hasPassword: boolean;
  create: (input: { data: ApiTokenCreateData }) => Promise<ApiTokenCreated>;
  /**
  "Continue with Google", for an account with no password (route-wired).
  */
  reauth: ReactNode;
  viewer: ViewerZone;
  onMade: (made: MadeToken) => void;
  onClose: () => void;
}>): JSX.Element {
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiTokenScope>("everything");
  const [expiresOn, setExpiresOn] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const { idempotencyKey } = useIdempotencyKey();
  const form = useFormSubmit({
    carry: "settings",
    schema: hasPassword ? apiTokenFormWithPassword() : apiTokenForm(),
    action: async (values) =>
      madeOrRefused(
        await create({ data: { ...values, idempotencyKey } }),
        viewer,
      ),
    // The token itself is the answer, on the sheet that follows.
    successMessage: "Token made.",
    onSuccess: onMade,
  });

  return (
    <Sheet open onClose={onClose} label="Create a token">
      <form
        method="post"
        ref={form.formRef}
        noValidate
        data-part="sheet"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.submit({
            name,
            scope,
            expiresOn,
            ...(hasPassword && { currentPassword }),
          });
        }}
      >
        <FormStatus>{form.status}</FormStatus>
        <TextField
          name="name"
          label="Name"
          value={name}
          onChange={setName}
          field={form.field}
          error={form.fieldErrors.name}
          hint={CREATE_WORDS.nameHint}
          autoComplete="off"
        />
        <ChoiceList
          name="scope"
          legend="What it can read"
          options={apiTokenScopes}
          optionLabels={SCOPE_LABELS}
          optionHints={SCOPE_HINTS}
          value={scope}
          onChange={setScope}
          field={form.field}
          error={form.fieldErrors.scope}
        />
        <TextField
          name="expiresOn"
          label="Expires · optional"
          type="date"
          value={expiresOn}
          onChange={setExpiresOn}
          field={form.field}
          error={form.fieldErrors.expiresOn}
          hint={CREATE_WORDS.expiresHint}
        />
        {hasPassword ? (
          <PasswordField
            name="currentPassword"
            label="Your password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={setCurrentPassword}
            field={form.field}
            error={form.fieldErrors.currentPassword}
            hint={CREATE_WORDS.passwordHint}
          />
        ) : undefined}
        <ReauthGroup error={form.fieldErrors[REAUTH]} reauth={reauth} />
        <FormFailureBand
          failure={form.failure}
          onRetry={form.retry}
          retryRef={form.retryRef}
        />
        <SubmitButton
          label="Create token"
          pendingLabel="Creating"
          pending={form.pending}
        />
      </form>
    </Sheet>
  );
}

/**
 * Where a Google-only account is asked to sign in again: drawn only once
 * Create has asked, with the sentence and "Continue with Google". A
 * group, not a control: `tabIndex` lets the refusal's focus land on it.
 */
function ReauthGroup({
  error,
  reauth,
}: Readonly<{ error: string | undefined; reauth: ReactNode }>):
  JSX.Element | undefined {
  if (error === undefined) return undefined;
  return (
    <fieldset
      name={REAUTH}
      tabIndex={-1}
      data-state="reauth"
      aria-describedby={`${REAUTH}-message`}
      className="m-0 flex flex-col gap-3 border-0 p-0"
    >
      <FieldMessage name={REAUTH} error={error} />
      {reauth}
    </fieldset>
  );
}
