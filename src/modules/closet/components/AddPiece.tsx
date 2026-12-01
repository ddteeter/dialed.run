import { useState } from "react";
import type { JSX, ReactNode } from "react";

import {
  FormStatus,
  PhoneBell,
  SECONDARY_PILL,
  SubmitButton,
  TextField,
  useFormSubmit,
} from "../../../ui";
import type { LinkRead } from "../../enrichment/link-reads";
import { pasteLinkSchema, type GarmentFormValues } from "../form-schema";
import { DENIED_LINK } from "../link-copy";
import {
  GarmentForm,
  PRIMARY_COLUMN,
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
  Everything F takes besides what the first step decides.
  */
  form: Omit<GarmentFormProps, "initial" | "link">;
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
  several,
}: Readonly<AddPieceProps>) {
  const [opened, setOpened] = useState<Opened | undefined>();
  if (opened === undefined) {
    return (
      <LinkFirstStep
        heading={form.heading}
        back={form.back}
        read={read}
        several={several}
        onOpen={(url, answer) => {
          setOpened(openedFrom(url, answer, poll));
        }}
        onByHand={() => {
          setOpened({});
        }}
      />
    );
  }
  return <GarmentForm {...form} initial={opened.initial} link={opened.link} />;
}

/**
 * F from a read: the link kept either way. A read that will not run (over
 * the day's count, a failure) opens F with the miss band; one that ran
 * opens with what it filled, and the poll while it runs. A denied link
 * never gets here: the first step keeps it, with its sentence.
 */
function openedFrom(
  url: string,
  answer: LinkRead,
  poll: NonNullable<GarmentLink["poll"]>,
): Opened {
  return {
    initial: { productUrl: url },
    link:
      answer.state === "unread"
        ? { state: "unread", values: {} }
        : {
            readId: answer.readId,
            state: answer.state,
            values: answer.values,
            poll,
          },
  };
}

/**
 * The paste's read, or a miss when it could not be asked: a page with
 * nothing to read, so F opens with the link kept and the miss band (law 5).
 */
async function readOrMiss(read: ReadLink, url: string): Promise<LinkRead> {
  try {
    return await read({ data: { url } });
  } catch {
    return { state: "unread", reason: "failed" };
  }
}

interface Pasted {
  url: string;
  answer: LinkRead;
}

function isDenied(pasted: Pasted): boolean {
  return pasted.answer.state === "unread" && pasted.answer.reason === "denied";
}

/**
 * 390.1's first step: "Paste a product link", Continue, and under them
 * the two other ways on. The link is checked as the save checks it before
 * it is read; a denied one is told on the field in the save's own words,
 * and anything else goes on to F, a page with nothing to read included.
 */
function LinkFirstStep({
  heading,
  back,
  read,
  several,
  onOpen,
  onByHand,
}: Readonly<{
  heading: string;
  back: ReactNode;
  read: ReadLink;
  several: ReactNode;
  onOpen: (url: string, answer: LinkRead) => void;
  onByHand: () => void;
}>): JSX.Element {
  const [productUrl, setProductUrl] = useState("");
  const form = useFormSubmit({
    schema: pasteLinkSchema,
    action: async (values): Promise<Pasted> => ({
      url: values.productUrl,
      answer: await readOrMiss(read, values.productUrl),
    }),
    refusal: {
      matches: isDenied,
      answer: () => {
        form.markField("productUrl", DENIED_LINK);
        form.focusField("productUrl");
      },
      said: () => DENIED_LINK,
    },
    // F replaces this step and its status region, and says what it opens
    // with in its own.
    successMessage: "",
    onSuccess: (pasted) => {
      onOpen(pasted.url, pasted.answer);
    },
  });
  return (
    <div data-part="primary" className={PRIMARY_COLUMN}>
      <FormStatus>{form.status}</FormStatus>
      <div className="flex items-center justify-between">
        {back}
        <PhoneBell />
      </div>
      <h1 className="m-0 font-display text-title">{heading}</h1>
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
          hint="We fill what the shop's page says. You set size and colour."
          value={productUrl}
          onChange={setProductUrl}
          field={form.field}
          error={form.fieldErrors.productUrl}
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
