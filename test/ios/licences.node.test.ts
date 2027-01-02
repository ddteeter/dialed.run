/**
 * `/open-source`'s list has the licence of everything the iOS app bundles
 * (#2141, design 414): each font, and each pinned Swift package.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { iosPart } from "../../scripts/open-source/ios";
import committed from "../../src/modules/account/open-source-ios.json";
import { type as webFonts } from "../../src/modules/account/open-source-list.json";

const FONTS = "ios/App/Resources/Fonts";
const DEPENDENCIES = "ios/Packages/Dependencies";
const CRASHES = "ios/Packages/DialedCrashReporting";

const APACHE = "Apache License\nVersion 2.0, January 2004\n\nThe terms.";
const MIT =
  "MIT License\n\nCopyright (c) 2024 A Maker\n\nPermission is hereby granted, free of charge, to any person.";

/**
The made-up app's folder, new for each test.
*/
const app = { root: "" };

/**
A file of the made-up app.
*/
function write(file: string, text: string): void {
  mkdirSync(path.join(app.root, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(app.root, file), text);
}

/**
A `Package.resolved` pinning each of these at 1.2.3.
*/
function pin(...identities: string[]): void {
  pinIn(DEPENDENCIES, identities);
}

function pinIn(folder: string, identities: readonly string[]): void {
  write(
    `${folder}/Package.resolved`,
    JSON.stringify({
      originHash: "0",
      version: 3,
      pins: identities.map((identity) => ({
        identity,
        kind: "remoteSourceControl",
        location: `https://github.com/apple/${identity}.git`,
        state: { revision: "abc", version: "1.2.3" },
      })),
    }),
  );
}

function licence(identity: string, text: string, folder = DEPENDENCIES): void {
  write(`${folder}/Licences/${identity}.txt`, text);
}

beforeEach(() => {
  app.root = mkdtempSync(path.join(tmpdir(), "ios-licences-"));
  cpSync(FONTS, path.join(app.root, FONTS), { recursive: true });
});

afterEach(() => {
  rmSync(app.root, { recursive: true });
});

it("lists what the app bundles now", () => {
  // Different? A font or a Swift package changed: run `npm run build` and
  // commit the list.
  expect(iosPart(".", webFonts)).toEqual(committed);
});

describe("a Swift package", () => {
  it("fails by name when its licence is missing, whatever the others have", () => {
    pin("swift-openapi-runtime", "swift-http-types", "swift-collections");
    licence("swift-openapi-runtime", APACHE);
    licence("swift-collections", " \n");
    expect(() => iosPart(app.root, webFonts)).toThrow(
      /no licence text: swift-http-types 1\.2\.3, swift-collections 1\.2\.3\./u,
    );
  });

  it("is listed with its version, project, holder and notice", () => {
    pin("swift-http-types", "maker");
    licence("swift-http-types", APACHE);
    write(
      `${DEPENDENCIES}/Licences/swift-http-types-NOTICE.txt`,
      "The project's notice\n",
    );
    licence("maker", MIT);
    expect(iosPart(app.root, webFonts).packages).toEqual([
      {
        name: "maker",
        version: "1.2.3",
        licence: "MIT",
        copyright: "2024 A Maker",
        project: "https://github.com/apple/maker",
      },
      {
        name: "swift-http-types",
        version: "1.2.3",
        licence: "Apache-2.0",
        project: "https://github.com/apple/swift-http-types",
        notice: "The project's notice",
      },
    ]);
  });

  it("is listed from the crash reports' package too, by the licence beside it", () => {
    pin("swift-http-types");
    licence("swift-http-types", APACHE);
    pinIn(CRASHES, ["maker"]);
    licence("maker", MIT);
    expect(() => iosPart(app.root, webFonts)).toThrow(
      /no licence text: maker 1\.2\.3\. .*DialedCrashReporting\/Licences/u,
    );
    licence("maker", MIT, CRASHES);
    const { packages } = iosPart(app.root, webFonts);
    expect(packages.map(({ name }) => name)).toEqual([
      "maker",
      "swift-http-types",
    ]);
  });

  it("keeps its own words where they differ from its licence's", () => {
    pin("plain", "with-exception");
    licence("plain", APACHE);
    licence("with-exception", `${APACHE}\n\nRuntime Library Exception.`);
    const { packages } = iosPart(app.root, webFonts);
    expect(packages.map(({ name, text }) => [name, text])).toEqual([
      ["plain", undefined],
      [
        "with-exception",
        expect.stringContaining("Runtime Library Exception."),
      ],
    ]);
  });

  it("brings each licence's text, once", () => {
    pin("maker", "swift-http-types");
    licence("maker", MIT);
    licence("swift-http-types", APACHE);
    const { licences } = iosPart(app.root, webFonts);
    expect(Object.keys(licences)).toHaveLength(3);
    expect(licences.MIT).toBe(
      "Permission is hereby granted, free of charge, to any person.",
    );
    expect(licences["Apache-2.0"]).toContain("The terms.");
    expect(licences["OFL-1.1"]).toMatch(
      /^SIL OPEN FONT LICENSE Version 1\.1/u,
    );
  });

  it("fails under a licence nobody has named", () => {
    pin("odd");
    licence("odd", "Do what you like.");
    expect(() => iosPart(app.root, webFonts)).toThrow(/^odd: a licence /u);
  });

  it("is none where nothing is pinned", () => {
    expect(iosPart(app.root, webFonts).packages).toEqual([]);
  });
});

describe("a package declared where no pin is read", () => {
  it("fails when the manifest declares one and nothing is resolved", () => {
    write(
      `${DEPENDENCIES}/Package.swift`,
      'dependencies: [\n    .package(url: "https://github.com/a/b", exact: "1.0.0")\n]',
    );
    expect(() => iosPart(app.root, webFonts)).toThrow(
      /declares packages with no Package\.resolved/u,
    );
  });

  it.each(["url: https://github.com/a/b", "github: a/b"])(
    "fails when the project declares one by %s",
    (source) => {
      write(
        "ios/project.yml",
        `packages:\n  Mine:\n    path: Packages/Mine\n  B:\n    ${source}\n`,
      );
      expect(() => iosPart(app.root, webFonts)).toThrow(
        /project\.yml declares a package from elsewhere/u,
      );
    },
  );

  it("passes a project of local packages, and a comment that names one", () => {
    write(
      "ios/project.yml",
      "# url: https://github.com/a/b\npackages:\n  Mine:\n    path: Packages/Mine\n",
    );
    expect(iosPart(app.root, webFonts).packages).toEqual([]);
  });
});

describe("a font", () => {
  it("keeps its own words where they differ from the other fonts'", () => {
    write(
      `${FONTS}/IBMPlexMono-OFL.txt`,
      "Copyright 2017 IBM\n\nSIL OPEN FONT LICENSE, reworded.",
    );
    expect(
      iosPart(app.root, webFonts).type.map((font) => font.text),
    ).toEqual([undefined, undefined, "SIL OPEN FONT LICENSE, reworded."]);
  });

  it("fails with no licence beside it", () => {
    rmSync(path.join(app.root, FONTS, "IBMPlexMono-OFL.txt"));
    expect(() => iosPart(app.root, webFonts)).toThrow(/bundles IBMPlexMono with no /u);
  });

  it("fails when its licence names no holder", () => {
    write(`${FONTS}/Archivo-OFL.txt`, "SIL OPEN FONT LICENSE Version 1.1");
    expect(() => iosPart(app.root, webFonts)).toThrow(/names no copyright holder/u);
  });

  it("fails when the web has no row to name it by", () => {
    write(`${FONTS}/Other-Regular.ttf`, "");
    write(
      `${FONTS}/Other-OFL.txt`,
      "Copyright 2020 Other\n\nSIL OPEN FONT LICENSE Version 1.1",
    );
    expect(() => iosPart(app.root, webFonts)).toThrow(/bundles Other, which the web/u);
  });
});
