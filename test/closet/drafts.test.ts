import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  closetDrafts,
  domainDenylist,
  idempotencyKeys,
  wardrobeItems,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { chunked } from "../../src/lib/chunked";
import { newUlid } from "../../src/lib/ids";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { createItem, deleteItem } from "../../src/modules/closet/service";
import {
  addDraft,
  addFilledDrafts,
  deleteDraft,
  draftCount,
  listDrafts,
  pasteDrafts,
  readWaitingDrafts,
} from "../../src/modules/closet/drafts/service";
import { OPEN_DRAFTS_CAP } from "../../src/modules/closet/drafts/lines";
import type {
  LinkRead,
  StartingValues,
} from "../../src/modules/enrichment/link-reads";
import { beforeNextWriteBatch } from "../before-write-batch";
import { keyRowsOf } from "../feed/helpers";

const NOW = 1_800_000_000;
const link = (name: string) => `https://shop.example/p/${name}`;
const readOf = (url: string) => `read:${url}`;
/**
A paste's press, with a key of its own.
*/
const pressOf = (text: string) => ({ text, idempotencyKey: newUlid() });

/**
 * Enrichment's reads, answering as each case needs: a link with no
 * answer of its own is read and pending, its read id `read:<url>`.
 */
function reads({
  answers = {},
  fills = {},
}: {
  answers?: Readonly<Record<string, LinkRead>>;
  fills?: Readonly<Record<string, StartingValues>>;
} = {}) {
  const asked: string[] = [];
  const filled: (readonly string[])[] = [];
  return {
    asked,
    filled,
    read: (url: string) => {
      asked.push(url);
      return Promise.resolve(
        answers[url] ?? {
          readId: readOf(url),
          state: "pending" as const,
          values: {},
        },
      );
    },
    fills: (readIds: readonly string[], now: number) => {
      expect(now).toBe(NOW);
      filled.push(readIds);
      const found = readIds.flatMap((id) => {
        const fill = fills[id];
        return fill === undefined ? [] : [[id, fill] as const];
      });
      return Promise.resolve(new Map(found));
    },
  };
}

async function draftsOf(userId: string) {
  return primaryCoreDb()
    .select({ url: closetDrafts.url, readId: closetDrafts.readId })
    .from(closetDrafts)
    .where(eq(closetDrafts.userId, userId))
    .orderBy(closetDrafts.url);
}

/**
The runner's drafts with when their reads come back, by link.
*/
async function waitingOf(userId: string) {
  const rows = await primaryCoreDb()
    .select({
      url: closetDrafts.url,
      readId: closetDrafts.readId,
      readsBackAt: closetDrafts.readsBackAt,
    })
    .from(closetDrafts)
    .where(eq(closetDrafts.userId, userId))
    .orderBy(closetDrafts.url);
  return rows.map((row) => ({
    url: row.url,
    readId: row.readId ?? undefined,
    readsBackAt: row.readsBackAt ?? undefined,
  }));
}

/**
`count` drafts for the runner, inserted in runs D1 will take.
*/
async function seedMany(userId: string, count: number) {
  const rows = Array.from({ length: count }, (_, n) => ({
    id: newUlid(),
    userId,
    url: link(`held-${String(n)}`),
    createdAt: NOW,
  }));
  for (const chunk of chunked(rows, 16)) {
    await primaryCoreDb().insert(closetDrafts).values(chunk);
  }
}

async function seedDraft(
  userId: string,
  url: string,
  readId: string | undefined,
  createdAt = NOW,
  readsBackAt?: number,
) {
  const id = newUlid();
  await primaryCoreDb()
    .insert(closetDrafts)
    .values({ id, userId, url, readId, readsBackAt, createdAt });
  return id;
}

const harrier = {
  category: "top",
  name: "Harrier",
  brand: "Tracksmith",
  type: "longSleeve",
} as const;

/**
A link on a domain of its own, denied for this test alone.
*/
async function deniedLink() {
  const domain = `denied-${newUlid().toLowerCase()}.example`;
  await primaryCoreDb()
    .insert(domainDenylist)
    .values({ domain, addedBy: "test", createdAt: NOW });
  return `https://${domain}/p/harrier`;
}

describe("pasteDrafts", () => {
  it("reads each link once and drafts it with its read", async () => {
    const userId = newUlid();
    const fake = reads();
    const outcome = await pasteDrafts(
      primaryCoreDb(),
      userId,
      pressOf([link("b"), "Harrier", link("a"), link("b")].join("\n")),
      fake,
      NOW,
    );
    expect(outcome).toStrictEqual({
      drafted: 2,
      notLinks: ["Harrier"],
      noRoom: [],
    });
    expect(fake.asked).toStrictEqual([link("b"), link("a")]);
    expect(await draftsOf(userId)).toStrictEqual([
      { url: link("a"), readId: readOf(link("a")) },
      { url: link("b"), readId: readOf(link("b")) },
    ]);
  });

  it("drafts and reads nothing again for a link already drafted", async () => {
    const userId = newUlid();
    await pasteDrafts(
      primaryCoreDb(),
      userId,
      pressOf(link("a")),
      reads(),
      NOW,
    );
    const again = reads();
    const outcome = await pasteDrafts(
      primaryCoreDb(),
      userId,
      pressOf(`${link("a")}\n${link("c")}`),
      again,
      NOW,
    );
    expect(again.asked).toStrictEqual([link("c")]);
    expect(outcome.drafted).toBe(1);
    expect(await draftsOf(userId)).toHaveLength(2);
  });

  it("drafts a link past the runner's reads with no read and when they come back, and reads the rest", async () => {
    const userId = newUlid();
    const fake = reads({
      answers: {
        [link("b")]: { state: "unread", reason: "over-limit", until: NOW + 60 },
        [link("d")]: { state: "unread", reason: "over-limit", until: NOW + 90 },
      },
    });
    const outcome = await pasteDrafts(
      primaryCoreDb(),
      userId,
      pressOf([link("a"), link("b"), link("c"), link("d")].join("\n")),
      fake,
      NOW,
    );
    expect(outcome).toStrictEqual({ drafted: 4, notLinks: [], noRoom: [] });
    expect(fake.asked).toStrictEqual([
      link("a"),
      link("b"),
      link("c"),
      link("d"),
    ]);
    expect(await waitingOf(userId)).toStrictEqual([
      { url: link("a"), readId: readOf(link("a")), readsBackAt: undefined },
      { url: link("b"), readId: undefined, readsBackAt: NOW + 60 },
      { url: link("c"), readId: readOf(link("c")), readsBackAt: undefined },
      { url: link("d"), readId: undefined, readsBackAt: NOW + 90 },
    ]);
  });

  it("drafts a denied or failed read with no read, for the runner", async () => {
    const userId = newUlid();
    await pasteDrafts(
      primaryCoreDb(),
      userId,
      pressOf(`${link("a")}\n${link("b")}`),
      reads({
        answers: {
          [link("a")]: {
            state: "unread",
            reason: "denied",
          },
          [link("b")]: {
            state: "unread",
            reason: "failed",
          },
        },
      }),
      NOW,
    );
    const drafted = await draftsOf(userId);
    expect(drafted.map((row) => row.url)).toStrictEqual([link("a"), link("b")]);
    expect(drafted).toHaveLength(2);
    expect(drafted[0]?.readId).toBeNull();
    expect(drafted[1]?.readId).toBeNull();
  });

  it("drafts only the room left under the open drafts cap", async () => {
    const userId = newUlid();
    expect(OPEN_DRAFTS_CAP).toBe(100);
    await seedMany(userId, OPEN_DRAFTS_CAP - 1);
    const fake = reads();
    const overCap = Array.from({ length: 50 }, (_, n) =>
      link(`new-${String(n)}`),
    );
    const outcome = await pasteDrafts(
      primaryCoreDb(),
      userId,
      pressOf([link("held-0"), ...overCap, link("past-the-paste")].join("\n")),
      fake,
      NOW,
    );
    expect(fake.asked).toStrictEqual([link("new-0")]);
    expect(outcome.drafted).toBe(1);
    expect(outcome.noRoom).toStrictEqual([
      ...overCap.slice(1),
      link("past-the-paste"),
    ]);
    expect(await draftsOf(userId)).toHaveLength(OPEN_DRAFTS_CAP);
  });

  it("drafts nothing past a full closet of drafts, and reads nothing", async () => {
    const userId = newUlid();
    await seedMany(userId, OPEN_DRAFTS_CAP + 1);
    const fake = reads();
    const outcome = await pasteDrafts(
      primaryCoreDb(),
      userId,
      pressOf(link("one-more")),
      fake,
      NOW,
    );
    expect(fake.asked).toStrictEqual([]);
    expect(outcome).toStrictEqual({
      drafted: 0,
      notLinks: [],
      noRoom: [link("one-more")],
    });
  });
});

async function draftIdsOf(userId: string) {
  return primaryCoreDb()
    .select({ id: closetDrafts.id, url: closetDrafts.url })
    .from(closetDrafts)
    .where(eq(closetDrafts.userId, userId));
}

describe("a paste's key (#1407, design 325)", () => {
  it("keeps the press's key, of kind paste, naming how many it drafted", async () => {
    const userId = newUlid();
    const press = pressOf(`${link("a")}\n${link("b")}`);

    await pasteDrafts(primaryCoreDb(), userId, press, reads(), NOW);

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "paste", key: press.idempotencyKey, targetId: "2" },
    ]);
  });

  it("keeps the key of a press that drafted nothing new", async () => {
    const userId = newUlid();
    await pasteDrafts(
      primaryCoreDb(),
      userId,
      pressOf(link("a")),
      reads(),
      NOW,
    );
    const press = pressOf(link("a"));

    await pasteDrafts(primaryCoreDb(), userId, press, reads(), NOW);

    const rows = await keyRowsOf(userId);
    expect(rows.find((row) => row.key === press.idempotencyKey)).toStrictEqual({
      kind: "paste",
      key: press.idempotencyKey,
      targetId: "0",
    });
  });

  it("reads and drafts nothing for a late copy after its drafts were removed, and answers the first's count", async () => {
    const userId = newUlid();
    const press = pressOf(`${link("a")}\nHarrier\n${link("b")}`);
    await pasteDrafts(primaryCoreDb(), userId, press, reads(), NOW);
    const held = await draftIdsOf(userId);
    for (const draft of held) {
      await deleteDraft(primaryCoreDb(), userId, draft.id);
    }
    const again = reads();

    const outcome = await pasteDrafts(
      primaryCoreDb(),
      userId,
      press,
      again,
      NOW,
    );

    expect(again.asked).toStrictEqual([]);
    expect(await draftsOf(userId)).toStrictEqual([]);
    // The links are no drafts now, so they stay in the box.
    expect(outcome).toStrictEqual({
      drafted: 2,
      notLinks: ["Harrier"],
      noRoom: [link("a"), link("b")],
    });
  });

  it("answers a repeat whose drafts still stand with the first's count, and nothing left in the box", async () => {
    const userId = newUlid();
    const press = pressOf(link("a"));
    await pasteDrafts(primaryCoreDb(), userId, press, reads(), NOW);

    const outcome = await pasteDrafts(
      primaryCoreDb(),
      userId,
      press,
      reads(),
      NOW,
    );

    expect(outcome).toStrictEqual({ drafted: 1, notLinks: [], noRoom: [] });
    expect(await draftsOf(userId)).toHaveLength(1);
  });

  it("answers with the twin's count when a copy of the press landed while this one read", async () => {
    const userId = newUlid();
    const press = pressOf(link("a"));
    const window = beforeNextWriteBatch(() =>
      primaryCoreDb().insert(idempotencyKeys).values({
        userId,
        kind: "paste",
        idempotencyKey: press.idempotencyKey,
        targetId: "3",
        createdAt: NOW,
      }),
    );

    const outcome = await pasteDrafts(
      primaryCoreDb(),
      userId,
      press,
      reads(),
      NOW,
    );

    expect(window.fired()).toBe(true);
    expect(outcome.drafted).toBe(3);
    expect(await draftsOf(userId)).toStrictEqual([]);
  });
});

describe("draftCount", () => {
  it("counts the runner's own drafts, read or not, and none of another's", async () => {
    const userId = newUlid();
    expect(await draftCount(primaryCoreDb(), userId)).toBe(0);
    await seedDraft(userId, link("a"), undefined);
    await seedDraft(userId, link("b"), "r1");
    await seedDraft(newUlid(), link("c"), undefined);

    expect(await draftCount(primaryCoreDb(), userId)).toBe(2);
  });
});

describe("listDrafts", () => {
  it("gives each draft its state from its read, oldest first, the runner's own", async () => {
    const userId = newUlid();
    const ids = {
      unread: await seedDraft(userId, link("e-unread"), undefined, NOW - 50),
      reading: await seedDraft(userId, link("d-reading"), "r1", NOW - 40),
      missed: await seedDraft(userId, link("c-missed"), "r2", NOW - 30),
      noType: await seedDraft(userId, link("b-no-type"), "r3", NOW - 20),
      noName: await seedDraft(userId, link("a-no-name"), "r4", NOW - 10),
      filled: await seedDraft(userId, link("0-filled"), "r5", NOW),
      lost: await seedDraft(userId, link("lost"), "r6", NOW + 10),
    };
    await seedDraft(newUlid(), link("someone-else"), "r5");
    const fake = reads({
      fills: {
        r1: { state: "pending", values: { name: "Half" } },
        r2: { state: "missed", values: {} },
        r3: { state: "filled", values: { category: "top", name: "Harrier" } },
        r4: { state: "filled", values: { category: "top", type: "tee" } },
        r5: { state: "filled", values: harrier },
      },
    });
    const rows = await listDrafts(primaryCoreDb(), userId, fake, NOW);
    expect(fake.filled).toStrictEqual([["r1", "r2", "r3", "r4", "r5", "r6"]]);
    expect(rows).toStrictEqual([
      { id: ids.unread, url: link("e-unread"), state: "needs-you", values: {} },
      {
        id: ids.reading,
        read: { id: "r1", state: "pending" },
        url: link("d-reading"),
        state: "reading",
        values: { name: "Half" },
      },
      {
        id: ids.missed,
        read: { id: "r2", state: "missed" },
        url: link("c-missed"),
        state: "needs-you",
        values: {},
      },
      {
        id: ids.noType,
        read: { id: "r3", state: "filled" },
        url: link("b-no-type"),
        state: "needs-you",
        values: { category: "top", name: "Harrier" },
      },
      {
        id: ids.noName,
        read: { id: "r4", state: "filled" },
        url: link("a-no-name"),
        state: "needs-you",
        values: { category: "top", type: "tee" },
      },
      {
        id: ids.filled,
        read: { id: "r5", state: "filled" },
        url: link("0-filled"),
        state: "filled",
        values: harrier,
        garment: { ...harrier, productUrl: link("0-filled") },
      },
      {
        id: ids.lost,
        url: link("lost"),
        state: "needs-you",
        values: {},
      },
    ]);
  });

  it("asks for no fills when no draft has a read", async () => {
    const userId = newUlid();
    await seedDraft(userId, link("a"), undefined);
    const fake = reads();
    const rows = await listDrafts(primaryCoreDb(), userId, fake, NOW);
    expect(fake.filled).toStrictEqual([]);
    expect(rows.map((row) => row.state)).toStrictEqual(["needs-you"]);
  });

  it("lists one paste's drafts in the order pasted", async () => {
    const userId = newUlid();
    const pasted = ["m", "z", "a", "q", "b"].map((name) => link(name));
    await pasteDrafts(
      primaryCoreDb(),
      userId,
      pressOf(pasted.join("\n")),
      reads(),
      NOW,
    );
    const rows = await listDrafts(primaryCoreDb(), userId, reads(), NOW);
    expect(rows.map((row) => row.url)).toStrictEqual(pasted);
  });

  it("breaks a tie in age by id", async () => {
    const userId = newUlid();
    const first = "01M8S0QKNX0000000000000001";
    const second = "01M8S0QKNX0000000000000002";
    await primaryCoreDb()
      .insert(closetDrafts)
      .values([
        { id: second, userId, url: link("a"), createdAt: NOW },
        { id: first, userId, url: link("z"), createdAt: NOW },
      ]);
    const rows = await listDrafts(primaryCoreDb(), userId, reads(), NOW);
    expect(rows.map((row) => row.id)).toStrictEqual([first, second]);
  });

  it("holds a filled draft whose link was denied since its read for the runner", async () => {
    const userId = newUlid();
    const url = await deniedLink();
    const draftId = await seedDraft(userId, url, "r1");
    const fake = reads({ fills: { r1: { state: "filled", values: harrier } } });
    expect(await listDrafts(primaryCoreDb(), userId, fake, NOW)).toStrictEqual([
      {
        id: draftId,
        read: { id: "r1", state: "filled" },
        url,
        state: "needs-you",
        values: harrier,
        isLinkDenied: true,
      },
    ]);
  });

  it("marks an unread draft whose link is not allowed, and no other (#2292)", async () => {
    const userId = newUlid();
    const url = await deniedLink();
    const deniedId = await seedDraft(userId, url, undefined);
    const plainId = await seedDraft(userId, link("plain"), undefined, NOW + 1);
    const rows = await listDrafts(primaryCoreDb(), userId, reads(), NOW);
    expect(rows).toStrictEqual([
      { id: deniedId, url, state: "needs-you", values: {}, isLinkDenied: true },
      { id: plainId, url: link("plain"), state: "needs-you", values: {} },
    ]);
  });

  it("fills a draft from only its category's fields, as F does", async () => {
    const userId = newUlid();
    const draftId = await seedDraft(userId, link("shoe"), "r1");
    const shoe = {
      category: "shoes",
      name: "Endorphin",
      type: "shoes",
      fabric: "synthetic",
    } as const;
    const fake = reads({ fills: { r1: { state: "filled", values: shoe } } });
    expect(await listDrafts(primaryCoreDb(), userId, fake, NOW)).toStrictEqual([
      {
        id: draftId,
        read: { id: "r1", state: "filled" },
        url: link("shoe"),
        state: "filled",
        values: shoe,
        garment: {
          category: "shoes",
          name: "Endorphin",
          type: "shoes",
          productUrl: link("shoe"),
        },
      },
    ]);
  });

  it("gives a filled draft the gender of its name's word, as F's save does (design 369)", async () => {
    const userId = newUlid();
    const draftId = await seedDraft(userId, link("women"), "r1");
    const tee = {
      category: "top",
      name: "Women's Harrier",
      type: "longSleeve",
    } as const;
    const fake = reads({ fills: { r1: { state: "filled", values: tee } } });
    const [draft] = await listDrafts(primaryCoreDb(), userId, fake, NOW);
    expect(draft).toMatchObject({
      id: draftId,
      state: "filled",
      garment: { ...tee, gender: "women", productUrl: link("women") },
    });
  });

  it("lists a draft out of reads as NEEDS YOU, with when its reads come back", async () => {
    const userId = newUlid();
    const draftId = await seedDraft(
      userId,
      link("waiting"),
      undefined,
      NOW,
      NOW + 60,
    );
    const fake = reads();
    expect(await listDrafts(primaryCoreDb(), userId, fake, NOW)).toStrictEqual([
      {
        id: draftId,
        url: link("waiting"),
        state: "needs-you",
        values: {},
        readsBackAt: NOW + 60,
      },
    ]);
    expect(fake.filled).toStrictEqual([]);
  });

  it("holds a filled read with no category for the runner", async () => {
    const userId = newUlid();
    await seedDraft(userId, link("loose"), "r1");
    const fake = reads({
      fills: { r1: { state: "filled", values: { name: "Harrier" } } },
    });
    const [row] = await listDrafts(primaryCoreDb(), userId, fake, NOW);
    expect(row?.state).toBe("needs-you");
  });
});

async function piecesOf(userId: string) {
  return primaryCoreDb()
    .select({
      id: wardrobeItems.id,
      name: wardrobeItems.name,
      key: wardrobeItems.idempotencyKey,
      link: wardrobeItems.productUrl,
      origin: wardrobeItems.origin,
    })
    .from(wardrobeItems)
    .where(eq(wardrobeItems.userId, userId));
}

describe("addDraft", () => {
  it("adds the piece under the draft's key and the draft goes, once under a retry", async () => {
    const userId = newUlid();
    const draftId = await seedDraft(userId, link("a"), "r1");
    const item = await addDraft(primaryCoreDb(), userId, draftId, harrier);
    const again = await addDraft(primaryCoreDb(), userId, draftId, harrier);
    expect(again.id).toBe(item.id);
    const pieces = await piecesOf(userId);
    expect(
      pieces.map(({ id, name, key, origin }) => ({ id, name, key, origin })),
    ).toStrictEqual([
      { id: item.id, name: "Harrier", key: draftId, origin: "manual" },
    ]);
    expect(pieces[0]?.link).toBeNull();
    expect(await draftsOf(userId)).toStrictEqual([]);
  });

  it("refuses another runner's draft and leaves it where it is", async () => {
    const owner = newUlid();
    const stranger = newUlid();
    const draftId = await seedDraft(owner, link("a"), "r1");
    await expect(
      addDraft(primaryCoreDb(), stranger, draftId, harrier),
    ).rejects.toThrow("This draft was removed.");
    expect(await draftsOf(owner)).toHaveLength(1);
    expect(await piecesOf(stranger)).toStrictEqual([]);
  });

  it("lets a draft go whose add landed and whose piece was deleted since, and adds nothing back", async () => {
    // The add's piece and key landed, its draft's delete did not, and the
    // runner then deleted the piece: the draft is done, not owed again.
    const userId = newUlid();
    const draftId = await seedDraft(userId, link("a"), "r1");
    const made = await createItem(
      primaryCoreDb(),
      userId,
      harrier,
      "manual",
      draftId,
    );
    await deleteItem(primaryCoreDb(), userId, made.id);

    await expect(
      addDraft(primaryCoreDb(), userId, draftId, harrier),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await draftsOf(userId)).toStrictEqual([]);
    expect(await piecesOf(userId)).toStrictEqual([]);
  });

  it("refuses a draft removed before its save, and saves nothing", async () => {
    const userId = newUlid();
    const draftId = await seedDraft(userId, link("a"), "r1");
    await deleteDraft(primaryCoreDb(), userId, draftId);
    await expect(
      addDraft(primaryCoreDb(), userId, draftId, harrier),
    ).rejects.toThrow("This draft was removed.");
    expect(await piecesOf(userId)).toStrictEqual([]);
  });
});

describe("addFilledDrafts", () => {
  it("adds the FILLED drafts ten at a time and never one that needs the runner", async () => {
    const userId = newUlid();
    const fills: Record<string, StartingValues> = {
      missed: { state: "missed", values: harrier },
    };
    await seedDraft(userId, link("needs"), "missed", NOW - 1);
    for (let n = 0; n < 12; n += 1) {
      const readId = `r${String(n)}`;
      fills[readId] = {
        state: "filled",
        values: { ...harrier, name: `Piece ${String(n)}` },
      };
      await seedDraft(userId, link(readId), readId, NOW + n);
    }
    const fake = reads({ fills });
    expect(
      await addFilledDrafts(primaryCoreDb(), userId, fake, NOW),
    ).toStrictEqual({ added: 10, remaining: 2 });
    const added = await piecesOf(userId);
    expect(
      added
        .map((p) => `${p.name} ${p.link ?? ""}`)
        .toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual(
      Array.from({ length: 10 }, (_, n) => {
        const readId = `r${String(n)}`;
        return `Piece ${String(n)} ${link(readId)}`;
      }).toSorted((a, b) => a.localeCompare(b)),
    );
    expect(
      await addFilledDrafts(primaryCoreDb(), userId, fake, NOW),
    ).toStrictEqual({ added: 2, remaining: 0 });
    expect(await piecesOf(userId)).toHaveLength(12);
    expect(await draftsOf(userId)).toStrictEqual([
      { url: link("needs"), readId: "missed" },
    ]);
  });
});

describe("addFilledDrafts past a denied link", () => {
  it("adds the next filled draft past an older one whose link was denied", async () => {
    const userId = newUlid();
    const url = await deniedLink();
    await seedDraft(userId, url, "denied", NOW - 1);
    await seedDraft(userId, link("fine"), "fine", NOW);
    const fake = reads({
      fills: {
        denied: { state: "filled", values: harrier },
        fine: { state: "filled", values: harrier },
      },
    });
    expect(
      await addFilledDrafts(primaryCoreDb(), userId, fake, NOW),
    ).toStrictEqual({ added: 1, remaining: 0 });
    const pieces = await piecesOf(userId);
    expect(pieces.map((piece) => piece.link)).toStrictEqual([link("fine")]);
    expect(await draftsOf(userId)).toStrictEqual([{ url, readId: "denied" }]);
  });
});

describe("readWaitingDrafts", () => {
  it("reads the drafts whose reads came back, the runner's own, oldest first", async () => {
    const userId = newUlid();
    await seedDraft(userId, link("b-back"), undefined, NOW - 10, NOW);
    await seedDraft(userId, link("a-back"), undefined, NOW - 5, NOW - 1);
    await seedDraft(userId, link("not-yet"), undefined, NOW, NOW + 1);
    await seedDraft(userId, link("read"), "r1", NOW);
    const stranger = newUlid();
    await seedDraft(stranger, link("theirs"), undefined, NOW, NOW - 1);
    const fake = reads();
    expect(
      await readWaitingDrafts(primaryCoreDb(), userId, fake, NOW),
    ).toStrictEqual({ read: 2 });
    expect(fake.asked).toStrictEqual([link("b-back"), link("a-back")]);
    expect(await waitingOf(userId)).toStrictEqual([
      {
        url: link("a-back"),
        readId: readOf(link("a-back")),
        readsBackAt: undefined,
      },
      {
        url: link("b-back"),
        readId: readOf(link("b-back")),
        readsBackAt: undefined,
      },
      { url: link("not-yet"), readId: undefined, readsBackAt: NOW + 1 },
      { url: link("read"), readId: "r1", readsBackAt: undefined },
    ]);
    expect(await waitingOf(stranger)).toStrictEqual([
      { url: link("theirs"), readId: undefined, readsBackAt: NOW - 1 },
    ]);
  });

  it("keeps a draft the reads still cannot cover out of reads, with the new time", async () => {
    const userId = newUlid();
    await seedDraft(userId, link("a"), undefined, NOW, NOW - 1);
    const fake = reads({
      answers: {
        [link("a")]: { state: "unread", reason: "over-limit", until: NOW + 99 },
      },
    });
    expect(
      await readWaitingDrafts(primaryCoreDb(), userId, fake, NOW),
    ).toStrictEqual({ read: 0 });
    expect(await waitingOf(userId)).toStrictEqual([
      { url: link("a"), readId: undefined, readsBackAt: NOW + 99 },
    ]);
  });

  it("reads nothing twice when pressed again, and nothing with none waiting", async () => {
    const userId = newUlid();
    await seedDraft(userId, link("a"), undefined, NOW, NOW);
    const fake = reads();
    await readWaitingDrafts(primaryCoreDb(), userId, fake, NOW);
    expect(
      await readWaitingDrafts(primaryCoreDb(), userId, fake, NOW),
    ).toStrictEqual({ read: 0 });
    expect(fake.asked).toStrictEqual([link("a")]);
  });

  it("lands a failed read with no read and out of NO READS LEFT, for the runner", async () => {
    const userId = newUlid();
    await seedDraft(userId, link("a"), undefined, NOW, NOW);
    const fake = reads({
      answers: { [link("a")]: { state: "unread", reason: "failed" } },
    });
    expect(
      await readWaitingDrafts(primaryCoreDb(), userId, fake, NOW),
    ).toStrictEqual({ read: 0 });
    expect(await waitingOf(userId)).toStrictEqual([
      { url: link("a"), readId: undefined, readsBackAt: undefined },
    ]);
  });
});

describe("deleteDraft", () => {
  it("deletes the runner's own draft and nobody else's, twice as once", async () => {
    const owner = newUlid();
    const kept = await seedDraft(owner, link("kept"), undefined);
    const gone = await seedDraft(owner, link("gone"), undefined);
    await deleteDraft(primaryCoreDb(), newUlid(), kept);
    await deleteDraft(primaryCoreDb(), owner, gone);
    await deleteDraft(primaryCoreDb(), owner, gone);
    const left = await draftsOf(owner);
    expect(left.map((row) => row.url)).toStrictEqual([link("kept")]);
  });
});
