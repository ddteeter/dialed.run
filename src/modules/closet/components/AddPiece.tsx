import { useState } from "react";
import type { JSX, ReactNode } from "react";

import {
  FormFailureBand,
  FormStatus,
  SECONDARY_PILL,
  SubmitButton,
  TextField,
  useFormSubmit,
  useIdempotencyKey,
} from "../../../ui";
import { viewerClockDayLabel, type ViewerZone } from "../../../lib/dates";
import { nowSeconds } from "../../../lib/now";
import type { LinkRead } from "../../enrichment/link-reads";
import { pasteLinkSchema, type GarmentFormValues } from "../form-schema";
import { DENIED_FIRST_LINK } from "../link-copy";
import { useFollowedAdd, type FollowedAdd } from "./add-save";
import {
  FormHeading,
  GarmentForm,
  PageTop,
  PRIMARY_COLUMN,
  SHEET_COLUMN,
  type GarmentFormProps,
} from "./GarmentForm";
import type { GarmentLink } from "./link-fill";

/**
What F opens with once the first step is done: the link kept, and its read.
*/
interface Opened {
  initial?: Partial<GarmentFormValues> | undefined;
  link?: GarmentLink | undefined;
}

type ReadLink = (input: { data: { url: string } }) => Promise<LinkRead>;

export interface AddPieceProps {
  /**
  The paste's read, handed in as the server function's own shape.
  */
  read: ReadLink;
  /**
  The read's poll while it runs, likewise.
  */
  poll: NonNullable<GarmentLink["poll"]>;
  /**
   * Everything F takes besides what the first step decides, and the save
   * with the key this add holds (law 8b; #1409, design 325): minted as the
   * add mounts and resent by every save from it. Never rotated: a save
   * leaves for the piece's page, and a second press before it has gone
   * answers the piece the first made (#1254).
   */
  form: Omit<GarmentFormProps, "initial" | "link" | "save"> & {
    save: (
      garment: Parameters<GarmentFormProps["save"]>[0],
      idempotencyKey: string,
    ) => ReturnType<GarmentFormProps["save"]>;
    /**
     * The edit that follows an Add the key had already answered (#2280),
     * as the route wires `updateItemFn`.
     */
    change: FollowedAdd["change"];
  };
  /**
  The runner's clock, for when their reads come back.
  */
  zone: ViewerZone;
  /**
   * "Paste several links", the text link to bulk paste under "Add by
   * hand" (390.1), handed in by the route that can name its page.
   */
  several?: ReactNode;
}

/**
 * Adding a piece, link first (Design 390.1): the paste, then F. The
 * paste's read opens F with what it filled and the poll while it runs;
 * "Add by hand" opens today's F with no link.
 */
export function AddPiece({
  read,
  poll,
  form,
  zone,
  several,
}: Readonly<AddPieceProps>) {
  const [opened, setOpened] = useState<Opened | undefined>();
  // Never rotated: one key a mount, resent by Try again (#1409).
  const { idempotencyKey } = useIdempotencyKey();
  const save = useFollowedAdd({
    add: (garment) => form.save(garment, idempotencyKey),
    change: form.change,
  });
  if (opened === undefined) {
    return (
      <LinkFirstStep
        heading={form.heading}
        back={form.back}
        isInSheet={form.isInSheet === true}
        read={read}
        several={several}
        onOpen={(url, answer) => {
          setOpened(openedFrom(url, answer, poll, zone));
        }}
        onByHand={() => {
          setOpened({});
        }}
      />
    );
  }
  return (
    <GarmentForm
      {...form}
      save={save}
      initial={opened.initial}
      link={opened.link}
    />
  );
}

/**
 * F from a read: the link kept either way. A read that will not run opens
 * F with a band: over the runner's count, when their reads come back; a
 * failure, the miss. One that ran opens with what it filled, and the poll
 * while it runs. A denied link never gets here: the first step keeps it,
 * with its sentence.
 */
function openedFrom(
  url: string,
  answer: LinkRead,
  poll: NonNullable<GarmentLink["poll"]>,
  zone: ViewerZone,
): Opened {
  return {
    initial: { productUrl: url },
    link:
      answer.state === "unread"
        ? {
            state: "unread",
            values: {},
            readsBackAt:
              answer.reason === "over-limit"
                ? viewerClockDayLabel(answer.until, zone, nowSeconds())
                : undefined,
          }
        : {
            readId: answer.readId,
            state: answer.state,
            values: answer.values,
            poll,
          },
  };
}

interface Pasted {
  url: string;
  answer: LinkRead;
}

/**
 * A denied link: the one answer the first step keeps. Read through the
 * reason alone, which only an unread answer carries.
 */
function isDenied(
  pasted: Readonly<{ answer: { state: string; reason?: string } }>,
): boolean {
  return pasted.answer.reason === "denied";
}

interface LinkFirstStepProps {
  heading: string;
  back: ReactNode;
  isInSheet: boolean;
  read: ReadLink;
  several: ReactNode;
  onOpen: (url: string, answer: LinkRead) => void;
  onByHand: () => void;
}

/**
 * 390.1's first step: "Paste a product link", Continue, and under them
 * the two other ways on. The link is checked as the save checks it before
 * it is read; a denied one is told on the field in words of its own
 * (`DENIED_FIRST_LINK`), and anything else goes on to F, a page with
 * nothing to read included.
 * A connection lost on the way is the form's failure band, with Try again.
 */
function LinkFirstStep(props: Readonly<LinkFirstStepProps>): JSX.Element {
  const { heading, back, isInSheet, read, several, onOpen, onByHand } = props;
  const [productUrl, setProductUrl] = useState("");
  const form = useFormSubmit({
    schema: pasteLinkSchema,
    action: async (values): Promise<Pasted> => ({
      url: values.productUrl,
      answer: await read({ data: { url: values.productUrl } }),
    }),
    refusal: {
      matches: isDenied,
      answer: () => {
        form.markField("productUrl", DENIED_FIRST_LINK);
        form.focusField("productUrl");
      },
      said: () => DENIED_FIRST_LINK,
    },
    // F replaces this step and its status region, and says what it opens
    // with in its own.
    successMessage: "",
    onSuccess: (pasted) => {
      onOpen(pasted.url, pasted.answer);
    },
  });
  return (
    <div
      data-part="primary"
      className={isInSheet ? SHEET_COLUMN : PRIMARY_COLUMN}
    >
      <FormStatus>{form.status}</FormStatus>
      <PageTop back={back} isInSheet={isInSheet} />
      <FormHeading heading={heading} isInSheet={isInSheet} />
      <form
        method="post"
        ref={form.formRef}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.submit({ productUrl });
        }}
      >
        <TextField
          name="productUrl"
          label="Paste a product link"
          type="url"
          placeholder="https://"
          hint="We fill in what the store page says. You set the size and color."
          value={productUrl}
          onChange={setProductUrl}
          field={form.field}
          error={form.fieldErrors.productUrl}
        />
        {/* The read never throws (law 5), so this is the connection:
            nothing was read, and Try again asks again. */}
        <FormFailureBand
          failure={form.failure}
          onRetry={form.retry}
          retryRef={form.retryRef}
        />
        <SubmitButton
          label="Continue"
          pendingLabel="Continuing"
          pending={form.pending}
          tone="chalk"
        />
      </form>
      <button
        type="button"
        onClick={onByHand}
        className={`target ${SECONDARY_PILL}`}
      >
        Add by hand
      </button>
      {several}
    </div>
  );
}
