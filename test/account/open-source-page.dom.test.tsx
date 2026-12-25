import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { OpenSourcePage } from "../../src/modules/account/terms/components/OpenSourcePage";
import { parseLegalDoc } from "../../src/modules/account/terms/legal-markdown";
import type { LicenceGroup } from "../../src/modules/account/terms/open-source-search";

/**
 * `/open-source` (plan C9; round 29 #9): the thank-you, the groups with the
 * type first, each licence's text once, three rows then Show all, the
 * search, and the third-party notices.
 */
async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/open-source"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

const TYPE: LicenceGroup = {
  id: "sil-open-font-license-11",
  name: "SIL Open Font License 1.1",
  heading: "Projects under the SIL Open Font License 1.1",
  kind: "type",
  text: "SIL OPEN FONT LICENSE Version 1.1",
  pieces: [
    {
      name: "Archivo, Archivo Black",
      copyright: "2020 The Archivo Project Authors",
      project: "https://github.com/Omnibus-Type/Archivo",
    },
    { name: "IBM Plex Mono", copyright: "2017 IBM Corp." },
  ],
};

const MIT: LicenceGroup = {
  id: "mit",
  name: "MIT",
  heading: "Projects under the MIT License",
  kind: "licence",
  text: "Permission is hereby granted, free of charge",
  pieces: [
    {
      name: "react",
      version: "19.2.0",
      licence: "MIT",
      copyright: "Meta Platforms, Inc. and affiliates",
      project: "https://react.dev/",
    },
    { name: "zod", version: "4.5.4", copyright: "Colin McDonnell" },
    { name: "clsx", version: "2.1.1" },
    { name: "react-dom", version: "19.2.0" },
    {
      name: "seroval",
      version: "1.0.0",
      text: "MIT, with a clause of its own",
    },
  ],
};

const APACHE: LicenceGroup = {
  id: "apache-20",
  name: "Apache 2.0",
  heading: "Projects under the Apache License 2.0",
  kind: "licence",
  text: undefined,
  pieces: [
    { name: "photon", version: "0.4.0", notice: "This product includes…" },
    { name: "detect-libc", version: "2.0.0" },
    { name: "typescript", version: "6.0.0" },
  ],
};

const TOOLS: LicenceGroup = {
  id: "tools-we-build-with",
  name: "Tools we build with",
  heading: "Tools we build with",
  kind: "tools",
  text: undefined,
  pieces: [
    {
      name: "vitest",
      version: "4.1.0",
      licence: "MIT",
      project: "https://vitest.dev",
    },
    { name: "drizzle-kit", version: "0.31.0", licence: "MIT" },
  ],
};

/**
 * Parsed when a test renders it, not while the file is collected (#1844).
 */
function notices() {
  return parseLegalDoc(
    [
      "# Third-party notices",
      "",
      "Material this repository vendors.",
      "",
      "## Weather data",
      "",
      "- **Source:** Visual Crossing Corporation.",
      "",
      "## Climate zones",
      "",
      "Köppen-Geiger maps.",
    ].join("\n"),
  );
}

function bell({
  unreadCount,
  verdictsWaiting,
}: Readonly<{ unreadCount: number; verdictsWaiting: number }>) {
  return (
    <span data-testid="bell">{`${String(unreadCount)}/${String(verdictsWaiting)}`}</span>
  );
}

function renderPage({
  groups = [TYPE, MIT, APACHE],
  tools = TOOLS,
}: {
  groups?: readonly LicenceGroup[];
  tools?: LicenceGroup;
} = {}) {
  return renderWithRouter(
    <OpenSourcePage
      groups={groups}
      tools={tools}
      notices={notices()}
      bellState={undefined}
      bell={bell}
    />,
  );
}

/**
The licence groups' headings, by the short name the tests ask with.
*/
const HEADINGS: Readonly<Record<string, string>> = {
  [TYPE.name]: TYPE.heading,
  [MIT.name]: MIT.heading,
  [APACHE.name]: APACHE.heading,
};

/**
 * A section by its group's short name, or by its heading where it has no
 * group. A licence group's h2 is "Projects under the …" (R61·331).
 */
function section(name: string) {
  const heading = screen.getByRole("heading", {
    level: 2,
    name: HEADINGS[name] ?? name,
  });
  const found = heading.closest("section");
  if (found === null) throw new Error(`no section for ${name}`);
  return found;
}

function rowNames(name: string) {
  return within(section(name))
    .getAllByRole("listitem")
    .map((row) => row.querySelector(".font-semibold")?.textContent);
}

const search = () => screen.getByRole("searchbox", { name: "Find a package" });

describe("OpenSourcePage", () => {
  it("reads in the signed-out shell for a signed-out reader and the signed-in one, with the bell, otherwise", async () => {
    const { unmount } = await renderPage();
    expect(document.querySelector("[data-slot='landing-bar']")).not.toBeNull();
    expect(screen.queryByTestId("bell")).toBeNull();
    unmount();
    await renderWithRouter(
      <OpenSourcePage
        groups={[MIT]}
        tools={TOOLS}
        notices={notices()}
        bellState={{ unreadCount: 4, verdictsWaiting: 1 }}
        bell={bell}
      />,
    );
    expect(document.querySelector("[data-slot='tab-bar']")).not.toBeNull();
    expect(screen.getAllByTestId("bell")[0]).toHaveTextContent(/^4\/1$/u);
    // Below 720 the bell ends the kicker's row, the page's first
    // (R57·256); the title has a row of its own, with no bell.
    const kickerRow = within(screen.getByRole("main"))
      .getByText("Open source")
      .closest("[data-part='reading-first-row']");
    expect(kickerRow).not.toBeNull();
    expect(
      within(kickerRow as HTMLElement).getByTestId("bell"),
    ).toBeInTheDocument();
    expect(
      screen
        .getByRole("heading", { level: 1 })
        .closest("[data-part='reading-first-row']"),
    ).toBeNull();
  });

  it("thanks people: the kicker, the heading, and a lead that counts every piece", async () => {
    await renderPage();
    const kicker = within(screen.getByRole("main")).getByText("Open source");
    expect(kicker).toHaveClass("text-mono-xs", "uppercase", "text-muted");
    expect(
      screen.getByRole("heading", { level: 1, name: "Built with thanks" }),
    ).toHaveClass("font-display", "text-display", "uppercase");
    expect(
      screen.getByText(
        "dialed.run runs on code and type that people chose to give away. Here are all 10 pieces, grouped by license, with a link to each project.",
      ).tagName,
    ).toBe("P");
  });

  it("counts one piece in the singular (#1348)", async () => {
    await renderPage({
      groups: [{ ...TYPE, pieces: TYPE.pieces.slice(0, 1) }],
    });
    expect(
      screen.getByText(/Here are all 1 piece, grouped by license/u),
    ).toBeVisible();
    // And its tallies are heard in the singular too: "1 package" in the
    // contents and under the heading (#1124).
    const contents = screen.getByRole("navigation", { name: "Contents" });
    expect(
      contents.querySelector(":scope .text-mono-md .sr-only")?.textContent,
    ).toBe("1 package");
    expect(
      within(section("SIL Open Font License 1.1")).getByText("1 · Type")
        .nextElementSibling,
    ).toHaveTextContent(/^1 package$/u);
  });

  it("lists every group with its count in the contents, then the notices", async () => {
    await renderPage();
    const contents = screen.getByRole("navigation", { name: "Contents" });
    const entries = within(contents).getAllByRole("listitem");
    expect(
      entries.map((entry) => [
        within(entry).getByRole("link").textContent,
        within(entry).getByRole("link").getAttribute("href"),
        entry.querySelector(":scope .text-mono-md [aria-hidden]")?.textContent,
        entry.querySelector(":scope .text-mono-md .sr-only")?.textContent,
      ]),
    ).toEqual([
      [
        "SIL Open Font License 1.1",
        "#sil-open-font-license-11",
        "2",
        "2 packages",
      ],
      ["MIT", "#mit", "5", "5 packages"],
      ["Apache 2.0", "#apache-20", "3", "3 packages"],
      ["Third-party notices", "#third-party-notices", undefined, undefined],
      ["Tools we build with", "#tools-we-build-with", "2", "2 packages"],
    ]);
  });

  it("puts the type first, with its line, and counts it as type", async () => {
    await renderPage();
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    // R61·331: each licence group's h2 says what its rows are. No
    // separate "Projects" heading, so the outline stays one level.
    expect(headings).toEqual([
      "Contents",
      "Projects under the SIL Open Font License 1.1",
      "Projects under the MIT License",
      "Projects under the Apache License 2.0",
      "Third-party notices",
      "Tools we build with",
    ]);
    expect(screen.queryByRole("heading", { name: "Projects" })).toBeNull();
    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual(
      within(section("Third-party notices")).queryAllByRole("heading", {
        level: 3,
      }),
    );
    const type = section("SIL Open Font License 1.1");
    // Drawn "2 · TYPE", said "2 packages": the dot is not read, and the
    // line under the heading says what kind they are (#1124, #1126).
    const typeCount = within(type).getByText("2 · Type");
    expect(typeCount).toHaveAttribute("aria-hidden", "true");
    expect(typeCount.parentElement).toHaveClass("text-mono-sm");
    expect(typeCount.nextElementSibling).toHaveTextContent(/^2 packages$/u);
    expect(typeCount.nextElementSibling).toHaveClass("sr-only");
    expect(
      within(type).getByText("The typefaces you read everything in."),
    ).toBeInTheDocument();
    const mit = section("MIT");
    expect(within(mit).getByText("5").parentElement).toHaveClass(
      "text-mono-sm",
    );
    expect(
      within(mit).queryByText("The typefaces you read everything in."),
    ).toBeNull();
    // A licence group has no line of its own, not even an empty one.
    expect(mit.querySelector(":scope > p")).toBeNull();
  });

  it("prints each group's licence once, closed until asked for, and offers none where there is no text", async () => {
    await renderPage();
    const mit = section("MIT");
    const read = within(mit).getByText("Read the MIT license");
    expect(read.tagName).toBe("SUMMARY");
    expect(read).toHaveClass("target-line", "underline", "list-none");
    // Its own words already say whose licence it is.
    expect(read).not.toHaveAttribute("aria-label");
    expect(read).toHaveAccessibleName("Read the MIT license");
    const details = read.closest("details");
    expect(details).not.toHaveAttribute("open");
    expect(details?.querySelector("p")).toHaveTextContent(
      "Permission is hereby granted, free of charge",
    );
    // Above the rows.
    // The licence text, then the rows, with no heading between (R61·331).
    expect(details?.nextElementSibling?.tagName).toBe("UL");
    const ofl = within(section("SIL Open Font License 1.1")).getByText(
      "Read the license text",
    );
    // Told apart from the other "Read the license text"s by its group's
    // heading, which it is described by (#1639 A19).
    const oflHeading = section("SIL Open Font License 1.1").querySelector("h2");
    expect(ofl).toHaveAccessibleDescription(
      oflHeading?.textContent ?? "missing",
    );
    expect(ofl).toHaveAttribute("aria-describedby", oflHeading?.id);
    expect(read).toHaveAccessibleDescription(
      mit.querySelector("h2")?.textContent ?? "missing",
    );
    expect(within(section("Apache 2.0")).queryByText(/^Read the/u)).toBeNull();
  });

  it("draws a row as its name, the link to its project, version and copyright line", async () => {
    await renderPage();
    const [react, , clsx] = within(section("MIT")).getAllByRole("listitem");
    if (react === undefined || clsx === undefined) throw new Error("no rows");
    // R59·318: the name is the link, named by the package alone.
    const name = within(react).getByRole("link", { name: "react" });
    expect(name).toHaveAttribute("href", "https://react.dev/");
    expect(name).toHaveClass(
      "target-line",
      "inline-block",
      "font-semibold",
      "text-cold-text",
      "underline",
    );
    expect(name).not.toHaveAttribute("aria-label");
    // The name and its version, a space apart.
    expect(name.parentElement?.textContent).toBe("react 19.2.0");
    // R58·292: MONO.md, which keeps the version's own case.
    const version = within(react).getByText("19.2.0");
    expect(version).toHaveClass("text-mono-md");
    expect(version).not.toHaveClass("uppercase");
    // Its group's heading names the licence; the row does not repeat it.
    expect(within(react).queryByText("MIT")).toBeNull();
    // The right-hand "Project" is gone.
    expect(within(react).queryByText("Project")).toBeNull();
    expect(
      within(react).getByText("© Meta Platforms, Inc. and affiliates"),
    ).toHaveClass("text-small", "text-muted");
    // Nothing on record, nothing drawn: no project, no link.
    // An anchor with no href is not a link to the tree, so ask for any <a>.
    expect(clsx.querySelector("a")).toBeNull();
    expect(within(clsx).getByText("clsx")).toHaveClass("font-semibold");
    expect(within(clsx).queryByText(/^©/u)).toBeNull();
    expect(clsx.querySelector("details")).toBeNull();
    const plex = within(section("SIL Open Font License 1.1")).getAllByRole(
      "listitem",
    )[1];
    expect(plex?.querySelector(".text-mono-md")).toBeNull();
  });

  it("shows a group's first three rows, and all of them after Show all", async () => {
    const user = userEvent.setup();
    await renderPage();
    expect(rowNames("MIT")).toEqual(["react", "zod", "clsx"]);
    const showAll = within(section("MIT")).getByRole("button", {
      name: "Show all 5",
    });
    // Three of them on the page, each described by its group's heading
    // (#1125): heard alone, "Show all 5" does not say of what.
    expect(showAll).toHaveAccessibleDescription(MIT.heading);
    expect(showAll).toHaveClass(
      "target",
      "w-full",
      "rounded-pill",
      // The hairline pill, as every secondary is (R58·308).
      "border-hairline",
      "dark:border-hairline-2",
    );
    expect(showAll).not.toHaveClass("border-ink");
    // Every row keyed by its own name and version: React says nothing.
    const errors = vi.spyOn(console, "error");
    await user.click(showAll);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    expect(rowNames("MIT")).toEqual([
      "react",
      "zod",
      "clsx",
      "react-dom",
      "seroval",
    ]);
    // The button went with the press, so focus went to the first row it
    // showed rather than falling to the page.
    const rows = within(section("MIT")).getAllByRole("listitem");
    expect(rows[3]).toHaveFocus();
    expect(rows[3]).toHaveAttribute("tabindex", "-1");
    // Only that row is a focus target.
    expect(rows[2]).not.toHaveAttribute("tabindex");
    expect(rows[4]).not.toHaveAttribute("tabindex");
    expect(within(section("MIT")).queryByRole("button")).toBeNull();
    // Three is all of Apache's, so there is nothing to show.
    expect(within(section("Apache 2.0")).queryByRole("button")).toBeNull();
  });

  it("gives a row its NOTICE and its own licence text, each closed until asked for", async () => {
    const user = userEvent.setup();
    await renderPage();
    const photon = within(section("Apache 2.0")).getAllByRole("listitem")[0];
    const notice = within(photon ?? document.body).getByText("Notice");
    expect(notice.tagName).toBe("SUMMARY");
    // Drawn "Notice", heard with the package's name.
    expect(notice).toHaveAccessibleName("Notice: photon");
    expect(notice.closest("details")?.querySelector("p")).toHaveTextContent(
      "This product includes…",
    );
    await user.click(
      within(section("MIT")).getByRole("button", { name: "Show all 5" }),
    );
    const seroval = within(section("MIT")).getAllByRole("listitem")[4];
    const own = within(seroval ?? document.body).getByText("License");
    expect(own).toHaveAccessibleName("License: seroval");
    expect(own.closest("details")?.querySelector("p")).toHaveTextContent(
      "MIT, with a clause of its own",
    );
  });

  it("credits the tools last, under Tools we build with, after the notices: its line, and each row's licence, with no licence text or copyright", async () => {
    await renderPage();
    const tools = section("Tools we build with");
    const toolsCount = within(tools).getByText("2 · Not shipped");
    expect(toolsCount).toHaveAttribute("aria-hidden", "true");
    expect(toolsCount.parentElement).toHaveClass("text-mono-sm", "text-muted");
    expect(toolsCount.nextElementSibling).toHaveTextContent(/^2 packages$/u);
    expect(section("Third-party notices").nextElementSibling).toBe(tools);
    expect(
      within(tools).getByText(
        "We build and test dialed.run with these. None of them ships in the app, so each is credited by name and license.",
      ),
    ).toHaveClass("m-0", "text-small", "text-quiet");
    const [vitest, drizzleKit] = within(tools).getAllByRole("listitem");
    if (vitest === undefined || drizzleKit === undefined) {
      throw new Error("no rows");
    }
    // The licence id sits where a copyright line would: under the name line.
    const licence = within(vitest).getByText("MIT");
    expect(licence).toHaveClass("text-mono-xs", "text-muted");
    expect(licence.parentElement).toBe(vitest);
    expect(
      within(vitest).getByRole("link", { name: "vitest" }),
    ).toHaveAttribute("href", "https://vitest.dev");
    expect(within(drizzleKit).getByText("MIT")).toBeInTheDocument();
    expect(within(tools).queryByText(/^Read the/u)).toBeNull();
    expect(within(tools).queryByText(/^©/u)).toBeNull();
    expect(
      within(section("MIT")).queryByText(/^We build and test/u),
    ).toBeNull();
  });

  it("finds a tool by name, and leaves out a row whose licence is unknown", async () => {
    const user = userEvent.setup();
    await renderPage({
      groups: [TYPE, MIT, APACHE],
      tools: {
        ...TOOLS,
        pieces: [...TOOLS.pieces, { name: "vite-unlicensed" }],
      },
    });
    await user.type(search(), "vit");
    expect(rowNames("Tools we build with")).toEqual([
      "vitest",
      "vite-unlicensed",
    ]);
    expect(screen.queryByRole("heading", { name: MIT.heading })).toBeNull();
    const [, bare] = within(section("Tools we build with")).getAllByRole(
      "listitem",
    );
    expect(bare?.querySelector(".text-mono-xs")).toBeNull();
  });

  it("filters every group by package name as you type, hiding the groups it empties", async () => {
    const user = userEvent.setup();
    await renderPage();
    const field = search();
    expect(field).toHaveAttribute("placeholder", "Name, e.g. date-fns");
    expect(field).toHaveAttribute("type", "search");
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
    await user.type(field, "Re");
    expect(rowNames("MIT")).toEqual(["react", "react-dom"]);
    // Rows changing is silent; the count is not.
    expect(screen.getByRole("status")).toHaveTextContent(
      /^2 packages match\.$/u,
    );
    expect(screen.queryByRole("heading", { name: APACHE.heading })).toBeNull();
    expect(screen.queryByRole("heading", { name: TYPE.heading })).toBeNull();
    // No notice says "re", so the notices go too, and the contents with
    // them (R55·225).
    expect(
      screen.queryByRole("heading", { level: 2, name: "Third-party notices" }),
    ).toBeNull();
    expect(contentsLinks()).toEqual(["MIT"]);
    await user.type(field, "act-dom");
    expect(screen.getByRole("status")).toHaveTextContent(
      /^1 package matches\.$/u,
    );
    await user.clear(field);
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
    await user.type(field, "  ");
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
    await user.clear(field);
    expect(rowNames("MIT")).toEqual(["react", "zod", "clsx"]);
    expect(
      screen.getByRole("heading", { level: 2, name: APACHE.heading }),
    ).toBeInTheDocument();
  });

  it("keeps an opened group open while searching", async () => {
    const user = userEvent.setup();
    await renderPage({
      groups: [
        {
          ...MIT,
          pieces: ["a1", "a2", "a3", "a4", "a5"].map((name) => ({ name })),
        },
      ],
    });
    await user.type(search(), "a");
    expect(rowNames("MIT")).toEqual(["a1", "a2", "a3"]);
    await user.click(screen.getByRole("button", { name: "Show all 5" }));
    expect(within(section("MIT")).getAllByRole("listitem")[3]).toHaveFocus();
    await user.type(search(), "{Backspace}a");
    expect(rowNames("MIT")).toEqual(["a1", "a2", "a3", "a4", "a5"]);
    // The press moved focus once: a re-render, or the row coming back
    // after a search hid it, leaves it in the search box.
    expect(search()).toHaveFocus();
    await user.type(search(), "5");
    await user.type(search(), "{Backspace}");
    expect(rowNames("MIT")).toEqual(["a1", "a2", "a3", "a4", "a5"]);
    expect(search()).toHaveFocus();
  });

  it("leaves focus in the search box when an opened group comes back from a search that hid it", async () => {
    const user = userEvent.setup();
    await renderPage({
      groups: [
        {
          ...MIT,
          pieces: ["a1", "a2", "a3", "a4", "a5"].map((name) => ({ name })),
        },
      ],
    });
    await user.click(screen.getByRole("button", { name: "Show all 5" }));
    await user.type(search(), "zzz");
    expect(
      screen.queryByRole("heading", { level: 2, name: MIT.heading }),
    ).toBeNull();

    // The group mounts afresh, open: nobody pressed its Show all.
    await user.clear(search());
    expect(rowNames("MIT")).toEqual(["a1", "a2", "a3", "a4", "a5"]);
    expect(search()).toHaveFocus();
  });

  it("says so when nothing matches, and only then", async () => {
    const user = userEvent.setup();
    await renderPage();
    expect(screen.queryByText(/^Nothing we ship/u)).toBeNull();
    expect(
      screen.getByRole("navigation", { name: "Contents" }),
    ).toBeInTheDocument();
    await user.type(search(), " xyz ");
    // Said once, by the status region; the drawn line is hidden from it.
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Nothing we ship or build with is called “xyz”\.$/u,
    );
    const drawn = screen.getByText(
      "Nothing we ship or build with is called “xyz”.",
      { selector: "p" },
    );
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("heading", { name: MIT.heading })).toBeNull();
    // No "Contents" over an empty list, and no empty landmark (R2-LEGAL-02).
    expect(screen.queryByRole("navigation", { name: "Contents" })).toBeNull();
    expect(screen.queryByText("Contents")).toBeNull();
  });

  it("renders the third-party notices' sections, one level down, without the file's preamble", async () => {
    await renderPage();
    const notices = section("Third-party notices");
    expect(notices).toHaveAttribute("aria-labelledby", "third-party-notices");
    expect(
      within(notices)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => [heading.textContent, heading.id]),
    ).toEqual([
      ["Weather data", "weather-data"],
      ["Climate zones", "climate-zones"],
    ]);
    expect(within(notices).getByText("Source:").tagName).toBe("STRONG");
    expect(within(notices).getByText("Köppen-Geiger maps.")).toBeVisible();
    expect(screen.queryByText("Material this repository vendors.")).toBeNull();
    expect(
      within(notices).getByRole("link", { name: "Back to contents" }),
    ).toHaveAttribute("href", "#contents");
    // R39's rows: each a bold heading on a hairline.
    const weather = within(notices).getByRole("heading", {
      level: 3,
      name: "Weather data",
    });
    expect(weather).toHaveClass("text-body", "font-bold");
    expect(weather.parentElement?.tagName).toBe("LI");
    // R58·288: a notice's text is TYPE.body, a row of this page, not the
    // article's reading step.
    expect(weather.parentElement).toHaveClass(
      "border-t",
      "border-hairline",
      "text-body",
    );
    expect(weather.parentElement?.parentElement?.children).toHaveLength(2);
  });

  it("counts packages when a package and a notice both match", async () => {
    const user = userEvent.setup();
    await renderPage({
      groups: [{ ...MIT, pieces: [{ name: "weather-lib", version: "1.0.0" }] }],
    });
    await user.type(search(), "weather");
    expect(rowNames("MIT")).toEqual(["weather-lib"]);
    expect(screen.getByRole("status")).toHaveTextContent(
      /^1 package matches\.$/u,
    );
    expect(screen.queryByText(/^Nothing we ship/u)).toBeNull();
    expect(contentsLinks()).toEqual(["MIT", "Third-party notices"]);
  });

  it("finds a notice by its words, and the contents follow (R55·225)", async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.type(search(), " CROSSING ");
    const notices = section("Third-party notices");
    expect(
      within(notices)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Weather data"]);
    expect(screen.queryByRole("heading", { name: MIT.heading })).toBeNull();
    expect(contentsLinks()).toEqual(["Third-party notices"]);
    // Something matched, so the no-match line is not drawn.
    expect(screen.queryByText(/^Nothing we ship/u)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      /^0 packages match\.$/u,
    );
    await user.clear(search());
    await user.type(search(), "climate");
    expect(
      within(section("Third-party notices"))
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Climate zones"]);
  });

  it("counts what a search leaves in the contents, as a tally of plain rows", async () => {
    const user = userEvent.setup();
    await renderPage();
    const contents = screen.getByRole("navigation", { name: "Contents" });
    for (const link of within(contents).getAllByRole("link")) {
      expect(link).toHaveClass("target-line", "no-underline");
      expect(link).not.toHaveClass("underline");
    }
    await user.type(search(), "re");
    const [mit] = within(
      screen.getByRole("navigation", { name: "Contents" }),
    ).getAllByRole("listitem");
    expect(
      mit?.querySelector(":scope .text-mono-md [aria-hidden]"),
    ).toHaveTextContent(/^2$/u);
    expect(
      mit?.querySelector(":scope .text-mono-md .sr-only"),
    ).toHaveTextContent(/^2 packages$/u);
  });

  it("sets a group's count at the end of its heading's line", async () => {
    await renderPage();
    const heading = screen.getByRole("heading", {
      level: 2,
      name: MIT.heading,
    });
    expect(heading).toHaveClass("font-display", "text-title");
    const count = within(section("MIT")).getByText("5");
    expect(count.parentElement?.parentElement).toBe(heading.parentElement);
    expect(heading.parentElement).toHaveClass("justify-between");
    // Not a legal text's section: no hairline above it.
    expect(section("MIT")).not.toHaveClass("border-t");
    expect(section("MIT")).toHaveClass("flex", "flex-col", "gap-4", "pt-4");
  });

  it("says Projects in each licence group's own h2, with no heading under it (R61·331)", async () => {
    await renderPage();
    for (const group of [TYPE, MIT, APACHE]) {
      const heading = screen.getByRole("heading", {
        level: 2,
        name: group.heading,
      });
      expect(heading).toHaveTextContent(/^Projects under the /u);
      // TYPE.title, as every reading section's h2 is.
      expect(heading).toHaveClass("font-display", "text-title");
      // Nothing between the group's heading and its rows is a heading.
      expect(within(section(group.name)).getAllByRole("heading")).toEqual([
        heading,
      ]);
    }
    // The tools keep their own heading: each of their rows names its licence.
    expect(
      within(section("Tools we build with")).getAllByRole("heading"),
    ).toHaveLength(1);
  });

  it("clears the search with the pack's ✕, shown only while there is text (R55·226)", async () => {
    const user = userEvent.setup();
    await renderPage();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    // The field is not focused for the runner before they ask for it.
    expect(search()).not.toHaveFocus();
    await user.type(search(), "zod");
    const clear = screen.getByRole("button", { name: "Clear" });
    expect(clear).toHaveClass("target", "text-ink");
    expect(clear.querySelector(":scope svg path")).toHaveAttribute(
      "d",
      "M5 5l14 14M19 5L5 19",
    );
    await user.click(clear);
    expect(search()).toHaveValue("");
    expect(search()).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(rowNames("MIT")).toEqual(["react", "zod", "clsx"]);
  });

  it("opens a text by a link with the pack's chevron, and wraps its words as paragraphs (R55·226, A-12)", async () => {
    await renderPage({
      groups: [
        {
          ...MIT,
          text: "Permission is hereby granted,\nfree of charge.\n\nTHE SOFTWARE IS PROVIDED.",
        },
      ],
    });
    const read = within(section("MIT")).getByText("Read the MIT license");
    expect(read.closest("details")).toHaveClass("group");
    expect(read.querySelector("svg")).toHaveClass("group-open:rotate-90");
    expect(read.querySelector(":scope svg path")).toHaveAttribute(
      "d",
      "M9 5l7 7-7 7",
    );
    expect(read).toHaveClass("[&::-webkit-details-marker]:hidden");
    const paragraphs = read.closest("details")?.querySelectorAll("p") ?? [];
    expect([...paragraphs].map((paragraph) => paragraph.textContent)).toEqual([
      "Permission is hereby granted, free of charge.",
      "THE SOFTWARE IS PROVIDED.",
    ]);
  });
});

function contentsLinks() {
  return within(screen.getByRole("navigation", { name: "Contents" }))
    .getAllByRole("link")
    .map((link) => link.textContent);
}
