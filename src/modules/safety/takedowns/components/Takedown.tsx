import { useState } from "react";
import type { JSX } from "react";

import {
  Mono,
  TextField,
  useFormSubmit,
  DeskForm,
  PickOne,
  useIdempotencyKey,
} from "../../../../ui";
import { takedownInput, takedownPress } from "../../inputs";

type Subject = "entry" | "photo";

type Outcome = "removed" | "already_removed" | "not_found";

type TakeDown = (input: {
  data: {
    subjectType: Subject;
    subjectId: string;
    notice: string;
    idempotencyKey: string;
  };
}) => Promise<{ outcome: Outcome }>;

function subjectLabels(): Readonly<Record<Subject, string>> {
  return {
    photo: "A photo",
    entry: "A whole entry",
  };
}

/**
What the operator is told once the Desk has answered.
*/
export function takedownMessage(outcome: Outcome): string {
  return messages()[outcome];
}

function messages(): Readonly<Record<Outcome, string>> {
  return {
    removed:
      "Taken down. The runner has been told, and the notice is on record.",
    already_removed: "Already taken down. Nothing more was sent or recorded.",
    not_found: "Nothing has that id. Check it against the notice.",
  };
}

/**
 * A copyright takedown (task 128 · SAF-6; §1.2): a named photo or entry,
 * and the notice it answers. The object is hidden for 30 days (D-130:
 * a counter-notice can put it back, see Copyright holds), and the audit
 * row keeps who did it, what came down and the notice — the
 * record a DMCA counter-notice is answered from.
 */
export function Takedown({
  takeDown,
}: Readonly<{ takeDown: TakeDown }>): JSX.Element {
  // Nothing chosen is `undefined`, which the schema refuses with its own
  // message; the select sees it as the "—" option's value.
  const [subjectType, setSubjectType] = useState<Subject | undefined>();
  const [subjectId, setSubjectId] = useState("");
  const [notice, setNotice] = useState("");
  const [said, setSaid] = useState("");
  // One key for every try of a takedown, and a fresh one once the Desk
  // has answered or the form is edited (law 8b): the key names the action
  // the press records, so an edited form sent under the first press's key
  // would be refused as that press. It travels in the submitted values, so
  // Try again resends the press it saved, key and all, whatever the form
  // says by then; only the next press of Take it down takes the new key.
  const { idempotencyKey, rotate } = useIdempotencyKey();
  const edited =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      rotate();
    };
  const form = useFormSubmit({
    carry: "page",
    schema: takedownPress(),
    action: (values) => takeDown({ data: values }),
    onSuccess: ({ outcome }) => {
      setSaid(takedownMessage(outcome));
      rotate();
    },
    successMessage: "Takedown sent.",
    labels: {
      subjectType: "What it is",
      subjectId: "Its id",
      notice: "The notice",
    },
  });

  return (
    <section aria-labelledby="desk-takedown" className="flex flex-col gap-6">
      {/* A kicker, like its siblings under the queue, Copyright holds and
          Quarantine (G-15; round 28 #8's "TAKEDOWN · FROM A NOTICE"). */}
      <h2 id="desk-takedown" className="m-0">
        <Mono step="xs" className="text-muted">
          Takedown
        </Mono>
      </h2>
      <DeskForm
        form={form}
        className="flex flex-col gap-4"
        onSubmit={() => {
          void form.submit({ subjectType, subjectId, notice, idempotencyKey });
        }}
        submit={{ label: "Take it down", pendingLabel: "Taking it down" }}
      >
        <PickOne<Subject>
          name="subjectType"
          label="What it is"
          options={["photo", "entry"]}
          optionLabels={subjectLabels()}
          schema={takedownInput().shape.subjectType}
          value={subjectType}
          onChange={edited(setSubjectType)}
          field={form.field}
          error={form.fieldErrors.subjectType}
        />
        <TextField
          name="subjectId"
          label="Its id"
          value={subjectId}
          onChange={edited(setSubjectId)}
          field={form.field}
          error={form.fieldErrors.subjectId}
          autoComplete="off"
        />
        <TextField
          name="notice"
          label="The notice"
          value={notice}
          onChange={edited(setNotice)}
          field={form.field}
          error={form.fieldErrors.notice}
          hint="Who sent it, and its reference."
          autoComplete="off"
        />
        {said === "" ? undefined : <p className="text-body">{said}</p>}
      </DeskForm>
    </section>
  );
}
