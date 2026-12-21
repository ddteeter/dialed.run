import { Fragment } from "react";
import type { ComponentType, JSX, ReactNode } from "react";

import { Mono } from "../../../../ui";
import type { LegalSlug } from "../../inputs";
import {
  draftBannerOf,
  sectionsOf,
  type BodyBlock,
  type Inline,
  type LegalDoc,
} from "../legal-markdown";
import type { BellState } from "../../../notifications";
import { ReadingFrame, ReadingSection, ReadingShell } from "./ReadingFrame";

/**
 * A legal text as a reading page (task 126, ACC-13; round 26 #14, round
 * 27 #5 and #12, round 28 #16; D-52; Round 55 · 220–224): `/privacy`,
 * `/terms` and `/copyright`, on the frame `./ReadingFrame` describes.
 *
 * **The text is the owner's; how it is drawn is ours.** Nothing here
 * changes a word of `docs/legal/`. The page draws the source's own
 * conventions in the app's language instead: the bracketed name as plain
 * dialed.run, an `[OWNER: …]` note as a hi-viz marker, a bare address as
 * a mailto link, and the draft banner as the app's notice block.
 */
export function LegalPage({
  slug,
  doc,
  bellState,
  bell,
}: Readonly<{
  /**
  Which text: its title is the boards' short name (R55·221).
  */
  slug: LegalSlug;
  doc: LegalDoc;
  /**
  The bell's counts for a signed-in reader; absent for a signed-out one.
  */
  bellState: BellState | undefined;
  /**
  The bell for the signed-in shell, given its counts (the route's to wire).
  */
  bell: ComponentType<BellState>;
}>): JSX.Element {
  const { preamble, sections } = sectionsOf(doc.blocks);
  const { provenance, rest } = draftBannerOf(preamble);
  return (
    <ReadingShell bellState={bellState} bell={bell}>
      <ReadingFrame
        title={legalTitles()[slug]}
        notice={
          provenance === undefined ? undefined : (
            <DraftNotice provenance={provenance} />
          )
        }
        contents={doc.contents.map((entry) => ({
          id: entry.id,
          title: named(entry.title),
        }))}
      >
        <LegalBlocks blocks={rest} />
        {sections.map((section) => (
          <ReadingSection
            key={section.id}
            id={section.id}
            ruled
            heading={<Inlines inlines={section.heading} />}
          >
            <LegalBlocks blocks={section.blocks} />
          </ReadingSection>
        ))}
      </ReadingFrame>
    </ReadingShell>
  );
}

/**
 * Each page's title, the boards' short names (R55·221), rather than the
 * text's own `#` heading ("[dialed.run] copyright and DMCA notice").
 */
export function legalTitles(): Readonly<Record<LegalSlug, string>> {
  return {
    privacy: "Privacy policy",
    terms: "Terms of use",
    copyright: "Copyright",
  };
}

/**
 * R55·223: the app's notice block under the title, above the contents:
 * MONO.xs DRAFT, the ruled line in ink, then the banner's provenance — the
 * source's own words after its bold lead — in TYPE.small --quiet.
 */
function DraftNotice({
  provenance,
}: Readonly<{ provenance: readonly Inline[] }>): JSX.Element {
  return (
    <div className="mt-2 flex flex-col gap-1 rounded-none bg-notice px-4 py-3 inset-ring-1 inset-ring-notice-rule">
      <Mono step="xs" className="text-ink">
        Draft
      </Mono>
      <p className="m-0 text-body text-ink">Not reviewed by a lawyer yet.</p>
      {provenance.length === 0 ? undefined : (
        <p className="m-0 text-small text-quiet">
          <Inlines inlines={provenance} />
        </p>
      )}
    </div>
  );
}

/**
 * The texts write the service's name "[dialed.run]"; in prose, headings
 * and the contents it is plain dialed.run (R55·221).
 */
function named(text: string): string {
  return text.replaceAll("[dialed.run]", "dialed.run");
}

/**
 * Blocks in order, as the text has them: a section's, the preamble's, or
 * a third-party notice's on `/open-source`.
 */
export function LegalBlocks({
  blocks,
}: Readonly<{ blocks: readonly BodyBlock[] }>): JSX.Element {
  return (
    <>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} />
      ))}
    </>
  );
}

function BlockView({ block }: Readonly<{ block: BodyBlock }>): JSX.Element {
  switch (block.kind) {
    case "subheading": {
      // R55·222: a sub-section is TYPE.heading, in the display face.
      return (
        <h3 className="m-0 pt-2 font-display text-heading">
          <Inlines inlines={block.inlines} />
        </h3>
      );
    }
    case "paragraph": {
      return (
        <p className="m-0">
          <Inlines inlines={block.inlines} />
        </p>
      );
    }
    case "quote": {
      return (
        <blockquote className="m-0 border-l-2 border-hairline pl-4 text-muted">
          <Inlines inlines={block.inlines} />
        </blockquote>
      );
    }
    case "list": {
      return (
        <ul className="m-0 flex list-disc flex-col gap-2 pl-6">
          <Items items={block.items} />
        </ul>
      );
    }
    case "numbered": {
      return (
        <ol
          start={block.start}
          className="m-0 flex list-decimal flex-col gap-2 pl-6"
        >
          <Items items={block.items} />
        </ol>
      );
    }
    // The last kind is the default, so a block of no kind at all is drawn
    // as a table and fails loudly, rather than rendering as nothing.
    default: {
      return block.head.length > 2 ? (
        <WideTable head={block.head} rows={block.rows} />
      ) : (
        <TableView head={block.head} rows={block.rows} />
      );
    }
  }
}

function Items({
  items,
}: Readonly<{ items: readonly (readonly Inline[])[] }>): JSX.Element {
  return (
    <>
      {items.map((item, index) => (
        // A bare URL is one word: it breaks rather than scrolling the
        // page sideways at 320px (plan 161's reflow check).
        <li key={index} className="wrap-anywhere">
          <Inlines inlines={item} />
        </li>
      ))}
    </>
  );
}

type Cells = readonly (readonly Inline[])[];

function TableView({
  head,
  rows,
}: Readonly<{ head: Cells; rows: readonly Cells[] }>): JSX.Element {
  // One table language (R58·289): the wide table's --panel, mono headers
  // and TYPE.body, inside the 620. The header row and every row but the
  // last sit on a hairline, as the wide table's cards are drawn.
  return (
    <div
      data-part="legal-table"
      className="overflow-x-auto rounded-card border border-hairline bg-panel px-4 py-1"
    >
      <table className="w-full border-collapse text-body">
        <thead>
          <tr>
            {head.map((cell, index) => (
              <th
                key={index}
                scope="col"
                className="border-b border-hairline py-2 pr-4 text-left align-bottom font-normal"
              >
                <Mono step="xs" className="text-muted">
                  <Inlines inlines={cell} />
                </Mono>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr
              key={rowIndex}
              className="border-b border-hairline last:border-b-0"
            >
              {row.map((cell, index) => (
                <td key={index} className="py-2 pr-4 align-top">
                  <Inlines inlines={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * R55·220, a table wider than two columns: each row a --panel card, its
 * first cell as the heading, then each other cell under its column's
 * header (the label is the header: a guess the PR records).
 *
 * At every width (R57·265, as built): Design ruled the cards until 1440
 * and the seven-column breakout from there, but the contract has no 1440
 * step and the breakout is MEASURE.page's width at 1280 and at 1440 alike,
 * so a row that wraps to eleven lines at one wraps the same at the other.
 * Design 315 (#761) asks again; until then, the cards.
 */
function WideTable({
  head,
  rows,
}: Readonly<{ head: Cells; rows: readonly Cells[] }>): JSX.Element {
  return (
    <ul role="list" className="m-0 flex list-none flex-col gap-3 p-0">
      {rows.map((row, rowIndex) => (
        <li
          key={rowIndex}
          className="flex flex-col gap-2 rounded-card border border-hairline bg-panel px-4 py-3"
        >
          {row.slice(0, 1).map((cell, index) => (
            <p key={index} className="m-0 text-body font-semibold">
              <Inlines inlines={cell} />
            </p>
          ))}
          <dl className="m-0 grid grid-cols-[112px_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2">
            {row.slice(1).map((cell, index) => (
              <div key={index} className="contents">
                {/* A flex box, so a wrapped label sets at MONO.xs's
                      leading, not the article's (R2-LEGAL-09). */}
                <dt className="flex">
                  <Mono step="xs" className="text-muted">
                    {head.slice(index + 1, index + 2).map((label, at) => (
                      <Inlines key={at} inlines={label} />
                    ))}
                  </Mono>
                </dt>
                <dd className="m-0 text-body">
                  <Inlines inlines={cell} />
                </dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}

/**
 * What the page draws for a run of inlines: the text's own, with each
 * run of plain text cut where the page draws something of its own
 * (`proseParts`).
 */
type Drawn = Inline | ProsePart;

function Inlines({
  inlines,
  inLink = false,
}: Readonly<{
  inlines: readonly Inline[];
  /**
  Inside a link, where an address is already part of one.
  */
  inLink?: boolean;
}>): JSX.Element {
  const drawn: readonly Drawn[] = inlines.flatMap<Drawn>((inline) =>
    inline.kind === "text" ? proseParts(inline.text) : [inline],
  );
  return (
    <>
      {drawn.map((inline, index) => {
        const view = (
          <InlineView
            inline={inline.kind === "text" ? untouched(drawn, index) : inline}
            inLink={inLink}
          />
        );
        return inline.kind === "code" ? (
          <span key={index} className="whitespace-nowrap">
            {touchingEnd(drawn, index - 1)}
            {view}
            {touchingStart(drawn, index + 1)}
          </span>
        ) : (
          <Fragment key={index}>{view}</Fragment>
        );
      })}
    </>
  );
}

/**
 * R2-LEGAL-04: a file name's box never breaks, and nor does it part from
 * what touches it. The bracket before it ("the app (") and the
 * punctuation after it (`).`) are drawn inside one unbreakable run with
 * it, so neither is left hanging at a line's end or starts the next. A
 * space is where the line may break, so only what touches it moves.
 *
 * So a name's next part touches it up to that part's first space (`).`,
 * or "" when a space follows), and its part before touches it from that
 * part's last space on.
 */
function lastWord(text: string): string {
  return text.slice(text.lastIndexOf(" ") + 1);
}

/**
What starts a text up to its first space: all of it when there is none.
*/
function firstWord(text: string): string {
  const space = text.indexOf(" ");
  return space === -1 ? text : text.slice(0, space);
}

/**
 * A text's own words, less what touches a name before or after it.
 */
function untouched(drawn: readonly Drawn[], index: number): Drawn {
  return { kind: "text", text: textLeft(drawn, index, true) };
}

/**
 * Text at `index`, less what touches the name before it, and, when
 * `isEndTrimmed`, less what touches the name after it.
 */
function textLeft(
  drawn: readonly Drawn[],
  index: number,
  isEndTrimmed: boolean,
): string {
  const item = drawn[index];
  if (item?.kind !== "text") return "";
  // A name before it took the word touching it.
  const head =
    drawn[index - 1]?.kind === "code"
      ? item.text.slice(firstWord(item.text).length)
      : item.text;
  return isEndTrimmed && drawn[index + 1]?.kind === "code"
    ? head.slice(0, head.length - lastWord(head).length)
    : head;
}

/**
 * What touches a name from before it: the end of the text there, from its
 * last space on.
 */
function touchingEnd(drawn: readonly Drawn[], index: number): string {
  return lastWord(textLeft(drawn, index, false));
}

/**
 * What touches a name from after it: the text there up to its first space.
 */
function touchingStart(drawn: readonly Drawn[], index: number): string {
  const item = drawn[index];
  return item?.kind === "text" ? firstWord(item.text) : "";
}

/**
 * One inline. R55·221 and 224: plain dialed.run; an owner's note as its
 * sentence on a hi-viz highlight, led by a MONO.xs OWNER tag, with no
 * brackets; and each address a mailto link, except inside a link.
 */
function InlineView({
  inline,
  inLink,
}: Readonly<{
  inline: Drawn;
  inLink: boolean;
}>): JSX.Element {
  switch (inline.kind) {
    case "text": {
      return <>{inline.text}</>;
    }
    case "owner": {
      return (
        <mark className="box-decoration-clone bg-hi-viz px-1 text-accent-ink">
          <Mono step="xs">Owner</Mono> {inline.text}
        </mark>
      );
    }
    case "email": {
      return inLink ? (
        <>{inline.text}</>
      ) : (
        <TextLink href={`mailto:${inline.text}`}>{inline.text}</TextLink>
      );
    }
    case "strong": {
      return (
        // A list's bold lead-in is its sentence's size, 600: the
        // display-face headings separate the levels (R58·291, which
        // withdraws R55·222's step down).
        <strong className="font-semibold">
          <Inlines inlines={inline.children} inLink={inLink} />
        </strong>
      );
    }
    case "code": {
      // R55·223: MONO.md, and a file name never breaks. A box of its own
      // takes the next line whole rather than breaking at a hyphen; only a
      // name longer than the line itself breaks, so a 320 screen never
      // scrolls sideways (plan 161's reflow check).
      return (
        <code className="inline-block max-w-full wrap-anywhere whitespace-normal">
          <Mono step="md">{inline.text}</Mono>
        </code>
      );
    }
    case "link": {
      return (
        <TextLink href={inline.href}>
          <Inlines inlines={inline.children} inLink />
        </TextLink>
      );
    }
  }
}

/**
 * Every link in a text — the source's own and a bare address made one —
 * in one style, set in its sentence (WCAG 2.5.8's inline exception).
 */
function TextLink({
  href,
  children,
}: Readonly<{ href: string; children: ReactNode }>): JSX.Element {
  return (
    <a
      data-target="inline"
      href={href}
      className="text-ink underline underline-offset-4"
    >
      {children}
    </a>
  );
}

/**
 * An `[OWNER: …]` note: what it says runs to the first closing bracket.
 */
function ownerNote() {
  return /\[OWNER:([^\]]*)\]/u;
}

/**
 * What can close a sentence or a bracket after an address, and is not
 * part of it.
 */
function trailing() {
  return new Set([".", ",", ";", ":", ")"]);
}

interface ProsePart {
  readonly kind: "text" | "owner" | "email";
  readonly text: string;
}

/**
 * A run of the text cut where the page draws something of its own: an
 * owner's note, or an address. `split` with the note's group puts what
 * each note says at the odd places, between the runs of text.
 */
function proseParts(text: string): readonly ProsePart[] {
  return joinedText(
    named(text)
      .split(ownerNote())
      .flatMap((piece, index) =>
        index % 2 === 0
          ? addressParts(piece)
          : { kind: "owner" as const, text: piece.trim() },
      ),
  );
}

/**
 * Runs of plain text side by side joined into one: drawn as a text node
 * a word, the browser exposed each word as its own piece of text, which a
 * reader stepping through the page said one word at a time (#1639 A65).
 */
function joinedText(parts: readonly ProsePart[]): readonly ProsePart[] {
  const joined: ProsePart[] = [];
  for (const part of parts) {
    const last = joined.at(-1);
    if (part.kind === "text" && last?.kind === "text") {
      joined[joined.length - 1] = { kind: "text", text: last.text + part.text };
    } else {
      joined.push(part);
    }
  }
  return joined;
}

/**
 * Text, word by word, with each email address cut out of its word: the
 * word less what sits round it, when that holds an `@` with a dot after.
 */
function addressParts(text: string): readonly ProsePart[] {
  return text.split(" ").flatMap((word, index): ProsePart[] => {
    const before = index === 0 ? "" : " ";
    const address = withoutSurround(word);
    if (!isAddress(address)) return [{ kind: "text", text: before + word }];
    const start = word.indexOf(address);
    return [
      { kind: "text", text: before + word.slice(0, start) },
      { kind: "email", text: address },
      { kind: "text", text: word.slice(start + address.length) },
    ];
  });
}

/**
 * A word less an opening bracket before it and closing punctuation after.
 */
function withoutSurround(word: string): string {
  return withoutTrailing(word.startsWith("(") ? word.slice(1) : word);
}

function withoutTrailing(word: string): string {
  return trailing().has(word.slice(-1))
    ? withoutTrailing(word.slice(0, -1))
    : word;
}

function isAddress(word: string): boolean {
  const at = word.indexOf("@");
  return at > 0 && word.indexOf(".", at) > at + 1;
}
