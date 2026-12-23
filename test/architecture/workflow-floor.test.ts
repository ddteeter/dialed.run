import { describe, expect, it } from "vitest";

import actionsLock from "../../.github/workflows/actions.lock?raw";
import issueTracker from "../../docs/agents/issue-tracker.md?raw";
import { reviewOptions } from "../../scripts/dependabot-review/options";

/**
 * The CI security floor (design 196, #546 and #483), pinned.
 *
 * Nothing else reads a workflow for what it leaves out. `actionlint` and
 * `zizmor` check what a job says; neither notices a new job that has no
 * `harden-runner`, and GitHub accepts an issue form whose label does not
 * exist by dropping the label without a word. So these are default-deny: a
 * new job or a new form is covered the day it is added.
 *
 * The files are read as text, inlined by Vite via `?raw`, because the
 * workers pool sandboxes the real filesystem.
 */

const workflows: Record<string, string> = import.meta.glob(
  "../../.github/workflows/*.yml",
  { query: "?raw", import: "default", eager: true },
);

const issueTemplates: Record<string, string> = import.meta.glob(
  "../../.github/ISSUE_TEMPLATE/*.yml",
  { query: "?raw", import: "default", eager: true },
);

const HARDEN_RUNNER = "step-security/harden-runner@";

interface Job {
  readonly workflow: string;
  readonly name: string;
  /**
  The job's first step, as its `- ` line; "" when it has none.
  */
  readonly firstStep: string;
}

const jobHeader = /^ {2}([\w-]+):\s*$/;

function isStep(line: string): boolean {
  return line.startsWith("      - ");
}

/**
The first `- ` line after a job's `steps:`, comments and blanks skipped.
*/
function firstStepOf(body: readonly string[]): string {
  const steps = body.indexOf("    steps:");
  return steps === -1
    ? ""
    : (body.slice(steps + 1).find((line) => isStep(line)) ?? "");
}

function jobsOf(path: string, source: string): Job[] {
  const afterJobs = source.slice(source.indexOf("\njobs:\n") + 1);
  // One section per job: split where the next line is a job's header.
  const sections = afterJobs.split(/\n(?= {2}[\w-]+:\s*\n)/).slice(1);
  return sections.map((section) => {
    const [header = "", ...body] = section.split("\n");
    return {
      workflow: path.slice(path.lastIndexOf("/") + 1),
      name: jobHeader.exec(header)?.[1] ?? "",
      firstStep: firstStepOf(body),
    };
  });
}

const jobs = Object.entries(workflows).flatMap(([path, source]) =>
  jobsOf(path, source),
);

describe("every workflow job", () => {
  it("is found by this scan, so an empty result cannot pass for a clean one", () => {
    expect(Object.keys(workflows).length).toBeGreaterThanOrEqual(9);
    expect(jobs.length).toBeGreaterThanOrEqual(Object.keys(workflows).length);
    expect(jobs.map((job) => `${job.workflow}:${job.name}`)).toEqual(
      expect.arrayContaining([
        "ci.yml:test",
        "ci.yml:deploy",
        "mutation.yml:gate",
        "supply-chain.yml:zizmor",
      ]),
    );
  });

  it("starts with harden-runner, before any step that could reach the network", () => {
    const unfenced = jobs
      .filter((job) => !job.firstStep.includes(HARDEN_RUNNER))
      .map((job) => `${job.workflow}:${job.name}`);
    expect(unfenced).toEqual([]);
  });

  it("uses one harden-runner pin, so a bump moves every job together", () => {
    const pins = new Set(
      Object.values(workflows).flatMap((source) =>
        source
          .split("\n")
          .filter((line) => line.includes(HARDEN_RUNNER))
          .map((line) => line.slice(line.indexOf(HARDEN_RUNNER)).trim()),
      ),
    );
    expect([...pins]).toHaveLength(1);
    expect([...pins][0]).toMatch(/@v\d+\.\d+\.\d+$/);
  });
});

/**
The action a `uses:` line names, as the lockfile keys it: the repository
and the tag, without a path inside the repository (`actions/cache/save`
is locked as `actions/cache`).
*/
function lockKeyOf(line: string): string {
  const reference = line.slice(line.indexOf("uses:") + "uses:".length).trim();
  const [action = "", tag = ""] = reference.split("@", 2);
  return `${action.split("/", 2).join("/")}@${tag}`;
}

const byName = (left: string, right: string): number =>
  left.localeCompare(right);

/**
`actions.lock`'s `workflows:` section, read as text: each workflow path with
the references listed under it, sorted.
*/
function lockedWorkflows(lock: string): Record<string, string[]> {
  const section = lock.slice(
    lock.indexOf("\nworkflows:\n"),
    lock.indexOf("\ndependencies:\n"),
  );
  const locked: Record<string, string[]> = {};
  let current: string[] = [];
  for (const line of section.split("\n")) {
    const workflow = /^ {4}'(?<path>[^']+)':$/u.exec(line)?.groups?.path;
    const reference = /^ {8}- '(?<ref>[^']+)'$/u.exec(line)?.groups?.ref;
    if (workflow !== undefined) {
      current = [];
      locked[workflow] = current;
    } else if (reference !== undefined) {
      current.push(reference);
    }
  }
  return Object.fromEntries(
    Object.entries(locked).map(([path, refs]) => [path, refs.toSorted(byName)]),
  );
}

/**
The references `actions.lock`'s `dependencies:` section records a full
commit for.
*/
function recordedCommits(lock: string): Set<string> {
  const entries = lock
    .slice(lock.indexOf("\ndependencies:\n"))
    .split(/\n(?= {4}')/u);
  return new Set(
    entries
      .filter((entry) => /\n {8}commit: 'sha1-[0-9a-f]{40}'/u.test(entry))
      .map((entry) => /^ {4}'(?<ref>[^']+)':/u.exec(entry)?.groups?.ref ?? ""),
  );
}

const usesLines = (source: string): string[] =>
  source.split("\n").filter((line) => /^\s*(- )?uses:/u.test(line));

describe("the workflow lockfile (D-182)", () => {
  it("is read, so an empty result cannot pass for a clean one", () => {
    expect(lockedWorkflows(actionsLock)[".github/workflows/ci.yml"]).toEqual(
      expect.arrayContaining(["actions/checkout@v7.0.1"]),
    );
    expect(recordedCommits(actionsLock)).toContain("actions/checkout@v7.0.1");
  });

  it("names a full version tag on every uses: line, never a commit or a moving major", () => {
    const loose = Object.values(workflows)
      .flatMap((source) => usesLines(source))
      .filter((line) => !/@v\d+\.\d+\.\d+$/u.test(line.trim()));
    expect(loose).toEqual([]);
  });

  it("lists exactly the actions each workflow uses, so no workflow runs unlocked", () => {
    const used = Object.entries(workflows)
      .map(([path, source]): [string, string[]] => [
        `.github/workflows/${path.slice(path.lastIndexOf("/") + 1)}`,
        [...new Set(usesLines(source).map((line) => lockKeyOf(line)))].toSorted(
          byName,
        ),
      ])
      .filter(([, actions]) => actions.length > 0);
    expect(Object.fromEntries(used)).toEqual(lockedWorkflows(actionsLock));
  });

  it("records a commit for every action it lists", () => {
    const recorded = recordedCommits(actionsLock);
    const unrecorded = Object.values(lockedWorkflows(actionsLock))
      .flat()
      .filter((reference) => !recorded.has(reference));
    expect(unrecorded).toEqual([]);
  });
});

describe("zizmor's ignores", () => {
  it("are the five reviewed lines and no more, each naming its rule", () => {
    // An ignore is a finding someone decided to keep. A sixth needs the
    // owner's say-so and a reason beside it, as these have.
    const ignores = Object.entries(workflows).flatMap(([path, source]) =>
      Array.from(source.matchAll(/ # zizmor: ignore\[([\w-]+)\]$/gm), (match) =>
        [path.slice(path.lastIndexOf("/") + 1), match[1]].join(" "),
      ),
    );
    expect(new Set(ignores)).toEqual(
      new Set([
        "dependabot-pr.yml bot-conditions",
        "dependabot-pr.yml dangerous-triggers",
        "oss-list-commit.yml artipacked",
        "oss-list-commit.yml dangerous-triggers",
        "protected-paths.yml dangerous-triggers",
      ]),
    );
    expect(ignores).toHaveLength(5);
    const mentions = Object.values(workflows)
      .join("\n")
      .split("zizmor: ignore[").length;
    expect(mentions - 1).toBe(ignores.length);
  });
});

/**
The `kind:` labels the tracker doc lists, read from its table row.
*/
function documentedKinds(): string[] {
  const row = issueTracker
    .split("\n")
    .find((line) => line.startsWith("| kind "));
  const list = /label `kind:\*`: ([^|]+)\|/.exec(row ?? "")?.[1] ?? "";
  return list.split(",").map((kind) => `kind:${kind.trim()}`);
}

const forms = Object.entries(issueTemplates).filter(
  ([path]) => !path.endsWith("/config.yml"),
);

const config =
  Object.entries(issueTemplates).find(([path]) =>
    path.endsWith("/config.yml"),
  )?.[1] ?? "";

describe("the issue forms", () => {
  it("are the three the tracker doc names", () => {
    expect(
      forms.map(([path]) => path.slice(path.lastIndexOf("/") + 1)),
    ).toEqual(["build.yml", "design-ask.yml", "owner-question.yml"]);
  });

  it.each(forms)(
    "%s presets one kind label the tracker doc lists",
    (_path, source) => {
      const labels = /^labels: \["([^"]+)"\]$/m.exec(source)?.[1];
      expect(documentedKinds()).toContain(labels);
    },
  );

  it.each(forms)("%s joins the Project", (_path, source) => {
    expect(source).toMatch(/^projects: \["ddteeter\/2"\]$/m);
    expect(issueTracker).toContain("github.com/users/ddteeter/projects/2");
  });

  it.each(forms)("%s asks for the tracker's body fields", (_path, source) => {
    const fieldLabels = Array.from(
      source.matchAll(/^ {6}label: (.+)$/gm),
      (match) => match[1],
    );
    expect(fieldLabels).toEqual(
      expect.arrayContaining(["Trigger", "What", "Where", "Links"]),
    );
  });
});

describe("the issue chooser", () => {
  it("offers no blank issue", () => {
    expect(config).toMatch(/^blank_issues_enabled: false$/m);
  });

  it("sends a security report to private reporting, as SECURITY.md does", () => {
    expect(config).toMatch(
      /^ {4}url: https:\/\/github\.com\/ddteeter\/dialed\.run\/security\/advisories\/new$/m,
    );
  });
});

const sdkReview = reviewOptions({
  claudeCode: "/bin/claude",
  apiKey: "k",
  home: "/h",
  path: "/bin",
});

/**
The `--allowedTools` and `--disallowedTools` lists of every
claude-code-action step.
*/
function claudeToolLists(flag: "--allowedTools" | "--disallowedTools") {
  const pattern = new RegExp(`${flag} "([^"]+)"`, "g");
  return Object.entries(workflows).flatMap(([path, source]) =>
    Array.from(source.matchAll(pattern), (match) => ({
      workflow: path.slice(path.lastIndexOf("/") + 1),
      tools: (match[1] ?? "").split(","),
    })),
  );
}

describe("the Claude review jobs (SA-M19)", () => {
  const dependabot = "dependabot-pr.yml";
  const allowed = [
    ...claudeToolLists("--allowedTools"),
    { workflow: dependabot, tools: [...sdkReview.allowedTools] },
  ];
  const disallowed = [
    ...claudeToolLists("--disallowedTools"),
    { workflow: dependabot, tools: [...sdkReview.disallowedTools] },
  ];

  it("are found, so an empty result cannot pass for a clean one", () => {
    expect(allowed.map(({ workflow }) => workflow).toSorted(byName)).toEqual([
      "a11y-review.yml",
      "dependabot-pr.yml",
    ]);
    expect(disallowed).toHaveLength(allowed.length);
  });

  it("grant no Bash command", () => {
    const shells = allowed
      .filter(({ tools }) => tools.some((tool) => /^Bash\b/u.test(tool)))
      .map(({ workflow }) => workflow);
    expect(shells).toEqual([]);
  });

  it("deny Bash outright", () => {
    const open = disallowed
      .filter(({ tools }) => !tools.includes("Bash"))
      .map(({ workflow }) => workflow);
    expect(open).toEqual([]);
  });
});

describe("the Dependabot self-merge decision (SA-M38, SA-L10)", () => {
  const source =
    Object.entries(workflows).find(([path]) =>
      path.endsWith("/dependabot-pr.yml"),
    )?.[1] ?? "";
  const classify = source.slice(
    source.indexOf("\n  classify:"),
    source.indexOf("\n  auto-merge:"),
  );
  const lines = classify
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"));

  it("is the classify job, found", () => {
    expect(classify).toContain("- id: decide");
  });

  it("is the tested script's, run from main with nothing installed", () => {
    expect(lines).toContain("          node scripts/dependabot-classify.ts");
    expect(classify).not.toMatch(/\bnpm (?:ci|install|run|exec)\b|\bnpx\b/u);
    expect(classify).not.toContain("ref:");
  });

  it("does not take the PR body's word on who published a version", () => {
    expect(lines.join("\n")).not.toContain("maintainerChanges");
  });
});

/**
A workflow's source by file name; "" when there is none.
*/
function workflowNamed(name: string): string {
  return (
    Object.entries(workflows).find(([path]) =>
      path.endsWith(`/${name}`),
    )?.[1] ?? ""
  );
}

/**
One job's section of a workflow, from its header to the next job's.
*/
function jobIn(source: string, name: string): string {
  const start = source.indexOf(`\n  ${name}:\n`);
  if (start === -1) return "";
  const next = source.slice(start + 1).search(/\n {2}[\w-]+:\n/u);
  return next === -1
    ? source.slice(start)
    : source.slice(start, start + 1 + next);
}

/**
A job's lines with comment lines dropped, so prose cannot satisfy a pin.
*/
function codeOf(section: string): string {
  return section
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
}

describe("a Dependabot push that classify does not answer yes to", () => {
  const disarm = codeOf(jobIn(workflowNamed("dependabot-pr.yml"), "disarm"));

  it("has a job, found", () => {
    expect(disarm).toContain("needs: classify");
  });

  it("runs on a hold or a failed classify, on every push, and never on a skipped one", () => {
    const condition = /\n {4}if: (.*)\n/u.exec(disarm)?.[1] ?? "";
    expect(condition).toContain("always()");
    expect(condition).toContain("needs.classify.outputs.merge != 'true'");
    expect(condition).toContain("needs.classify.result != 'skipped'");
    expect(condition).not.toContain("synchronize");
  });

  it("turns auto-merge off with the App's token, and says why on a later push", () => {
    expect(disarm).toContain("environment: dependabot-merge");
    expect(disarm).toContain('gh pr merge --disable-auto "$PR_URL"');
    expect(disarm).toContain("GH_TOKEN: ${{ steps.app.outputs.token }}");
    expect(disarm).toContain("if: github.event.action == 'synchronize'");
    expect(disarm).toContain('gh pr comment "$PR_URL" --body-file');
  });
});

describe.each(["a11y-review.yml", "dependabot-pr.yml"])(
  "the Claude review in %s",
  (name) => {
    const source = workflowNamed(name);
    const review = codeOf(jobIn(source, "review"));
    const post = codeOf(jobIn(source, "post"));

    it("is found, so an empty result cannot pass for a clean one", () => {
      expect(review).toContain("- id: claude");
      expect(review).toContain("- name: Screen the review");
      expect(post).toContain("- name: Post the review");
    });

    it("checks the Claude Code it runs against its own sum", () => {
      expect(review).toMatch(/\n {10}CLAUDE_CODE_SHA256: [\da-f]{64}\n/u);
      expect(review).toContain(
        'echo "$CLAUDE_CODE_SHA256  $bin/claude" | sha256sum -c',
      );
    });

    it("leaves the installers' hosts off its egress list", () => {
      const lines = review.split("\n").map((line) => line.trim());
      expect(lines).not.toContain("claude.ai:443");
      expect(lines).not.toContain("bun.sh:443");
      expect(lines).toContain("downloads.claude.ai:443");
    });

    it("screens the review in its own job, from the run's file, and passes on only the screened comment", () => {
      expect(source).not.toContain("actions/upload-artifact@");
      expect(source).not.toContain("actions/download-artifact@");
      expect(source).not.toContain("structured_output }}");
      expect(review).toContain(
        "EXECUTION_FILE: ${{ steps.claude.outputs.execution_file }}",
      );
      expect(review).toContain("comment: ${{ steps.screen.outputs.comment }}");
      expect(post).toContain("COMMENT: ${{ needs.review.outputs.comment }}");
      expect(post).not.toMatch(/jq|grep/u);
    });

    it("screens in a step that holds no key", () => {
      const screen = review.slice(review.indexOf("- name: Screen the review"));
      expect(screen).not.toContain("secrets.");
      expect(screen).not.toContain("uses:");
    });

    it("escapes the summary as it escapes the table cells", () => {
      expect(review).toContain("\\(.summary | cell)");
      expect(review).not.toContain("\\(.summary)");
    });
  },
);

describe("the action in a11y-review.yml", () => {
  const review = codeOf(jobIn(workflowNamed("a11y-review.yml"), "review"));

  it("starts Claude with only the settings the workflow writes", () => {
    expect(review).toMatch(/\n {12}--setting-sources user\n/u);
  });

  it("hands the action a Bun and a Claude Code it checked", () => {
    expect(review).toContain(
      "path_to_bun_executable: ${{ steps.bin.outputs.dir }}/bun",
    );
    expect(review).toContain(
      "path_to_claude_code_executable: ${{ steps.bin.outputs.dir }}/claude",
    );
    expect(review).toMatch(/\n {10}BUN_SHA256: [\da-f]{64}\n/u);
    expect(review).toContain('echo "$BUN_SHA256  $bin/bun.zip" | sha256sum -c');
  });
});

describe("the Agent SDK in dependabot-pr.yml", () => {
  const source = workflowNamed("dependabot-pr.yml");
  const review = codeOf(jobIn(source, "review"));
  const steps = review.split(/\n(?= {6}- )/u);
  const at = (text: string) => steps.findIndex((step) => step.includes(text));

  it("is installed as locked, with no script and no key, before the last look at the fence", () => {
    const install = at("- name: Install the Agent SDK");
    expect(steps[install]).toContain(
      "        working-directory: scripts/dependabot-review\n        run: npm ci --ignore-scripts --omit=optional ",
    );
    expect(install).toBeGreaterThan(at("- name: The fence is up"));
    expect(at("- name: The fence is still up")).toBeGreaterThan(install);
    expect(at("- id: claude")).toBe(at("- name: The fence is still up") + 1);
  });

  it("alone gets the key, and takes classify's text through the environment", () => {
    expect(source.match(/secrets\.ANTHROPIC_API_KEY/gu)).toHaveLength(1);
    expect(steps[at("- id: claude")]).toBe(`      - id: claude
        env:
          ANTHROPIC_API_KEY: \${{ secrets.ANTHROPIC_API_KEY }}
          CLAUDE_CODE: \${{ steps.bin.outputs.claude }}
          UPDATES: \${{ needs.classify.outputs.updates }}
          HELD: \${{ needs.classify.outputs.held }}
        run: node scripts/dependabot-review/review.ts
`);
  });

  it("runs from main's checkout", () => {
    expect(review).not.toContain("ref:");
  });
});

describe("the Claude Code pins check", () => {
  const pins = codeOf(
    jobIn(workflowNamed("supply-chain.yml"), "claude-code-pins"),
  );

  it("runs when a workflow or the review's package changes, and loads the SDK", () => {
    expect(pins).toContain("    name: Claude Code pins\n");
    expect(pins).toContain(
      String.raw`grep -qE '^(\.github/workflows|scripts/dependabot-review)/'`,
    );
    expect(pins).toContain("npm run --silent pins:claude-code:check");
    expect(pins).toContain('import("./review.ts")).loadQuery()');
  });
});

describe("the Mutation matrix", () => {
  const scopes = codeOf(jobIn(workflowNamed("mutation.yml"), "scopes"));
  const mutate = codeOf(jobIn(workflowNamed("mutation.yml"), "mutate"));

  it("is the selector's, which a push to main asks for in full", () => {
    expect(scopes).toContain(
      '          if [ "$GITHUB_EVENT_NAME" != "pull_request" ]; then\n            list=$(npx tsx scripts/mutation-shards.ts)\n',
    );
    expect(scopes).not.toContain("nameOf");
  });

  it("is chosen on a PR from the diff against the PR's own base, every shard when the selector fails", () => {
    expect(scopes).toContain(
      "          BASE: ${{ github.event.pull_request.base.ref }}\n",
    );
    expect(scopes).toContain(
      'git diff -z --name-status --no-renames "origin/$BASE...HEAD" >"$changes"',
    );
    expect(scopes).toContain(
      '              if ! list=$(npx tsx scripts/mutation-shards.ts "$changes" "$reports"); then\n                echo "::warning::could not choose the shards from the diff; running every shard"\n                list=$(npx tsx scripts/mutation-shards.ts)\n',
    );
  });

  it("runs no shard on a PR whose own diff is docs nothing reads, asked before main's reports (design 360)", () => {
    const own =
      'git diff -z --name-status --no-renames "origin/$BASE...HEAD" >"$changes"\n';
    const ask =
      '            if docs=$(npx tsx scripts/mutation-shards.ts --docs-only "$changes") &&\n              [ "$docs" = true ]; then\n              echo "::notice::this PR changes only docs nothing reads; no shard runs"\n              list="[]"\n            else\n';
    expect(scopes).toContain(own);
    expect(scopes).toContain(ask);
    expect(scopes.indexOf(ask)).toBeGreaterThan(scopes.indexOf(own));
    expect(scopes.indexOf(ask)).toBeLessThan(
      scopes.indexOf("scripts/main-mutation-reports.sh"),
    );
  });

  it("reads main's reports for the shards, as the seed finds them, and runs every shard without one", () => {
    expect(scopes).toContain(
      "    permissions:\n      contents: read\n      actions: read\n    outputs:\n",
    );
    expect(scopes).toContain(
      "          DEPS: ${{ steps.deps.outputs.digest }}\n",
    );
    expect(scopes).toContain(
      '              if ! found=$(sh scripts/main-mutation-reports.sh "$DEPS" "$reports"); then\n                echo "::notice::could not list main\'s runs; every shard runs"\n',
    );
  });

  it("chooses from the PR's own diff, not main's changes since its reports (design 360)", () => {
    expect(scopes).not.toContain("measured");
    expect(scopes).not.toContain("git merge-base");
    expect(scopes.match(/git diff -z/gu)).toHaveLength(1);
  });

  it("skips the shards only when it is empty", () => {
    expect(scopes).toContain(
      "      relevant: ${{ steps.read.outputs.relevant }}\n",
    );
    expect(scopes).toContain(
      '          if [ "$list" = "[]" ]; then\n            echo "relevant=false" >> "$GITHUB_OUTPUT"\n          else\n            echo "relevant=true" >> "$GITHUB_OUTPUT"\n',
    );
    expect(mutate).toContain(
      "    if: needs.scopes.outputs.relevant == 'true'\n",
    );
    expect(mutate).toContain(
      "        include: ${{ fromJSON(needs.scopes.outputs.list) }}\n",
    );
  });

  it("runs at most 24 shards at once on main, 8 on a Dependabot PR, and another PR's uncapped (design 360, #1888)", () => {
    expect(mutate).toContain(
      "      max-parallel: ${{ github.event_name == 'push' && 24 || github.event.pull_request.user.login == 'dependabot[bot]' && 8 || 256 }}\n",
    );
  });

  it.each(["scopes", "mutate"])(
    "caps %s's setup steps at ten minutes and looks up no newer Node (#2045)",
    (job) => {
      const code = codeOf(jobIn(workflowNamed("mutation.yml"), job));
      expect(code).toContain(
        "      - uses: actions/setup-node@v7.1.0\n        timeout-minutes: 10\n",
      );
      expect(code).toContain(
        "      - name: Install dependencies\n        timeout-minutes: 10\n        run: npm ci\n",
      );
      expect(code).not.toContain("check-latest");
    },
  );

  it("passes the gate when skipped, and fails it when a kept shard fails", () => {
    const gate = codeOf(jobIn(workflowNamed("mutation.yml"), "gate"));
    expect(gate).toContain("    needs: [scopes, mutate]\n    if: always()\n");
    expect(gate).toContain(
      'if [ "$shards" != "success" ] && [ "$shards" != "skipped" ]; then',
    );
  });
});

describe("a PR's mutation shard", () => {
  const mutate = codeOf(jobIn(workflowNamed("mutation.yml"), "mutate"));

  it("is found, so an empty result cannot pass for a clean one", () => {
    expect(mutate).toContain("npx stryker run --incremental");
  });

  it("is held to its static-mutant budget, read from the report even when the score is red (#1341)", () => {
    expect(mutate).toContain(
      `        if: "!cancelled() && hashFiles('reports/stryker-incremental.json') != ''"
        env:
          SHARD: \${{ matrix.name }}
        run: npx tsx scripts/mutation-shards.ts --static-budget reports/stryker-incremental.json "$SHARD" | tee -a "$GITHUB_STEP_SUMMARY"
`,
    );
  });

  it("keeps its report in no Actions cache", () => {
    expect(mutate).not.toContain("actions/cache");
  });

  it("is seeded from a push run on main, measured under its dependencies, keeping only its kills", () => {
    expect(mutate).toContain("      actions: read");
    expect(mutate).toContain(
      "          DEPS: ${{ github.event.pull_request.user.login == 'dependabot[bot]' && needs.scopes.outputs.toolchain || needs.scopes.outputs.deps }}\n          DIGEST_FILE: ${{ github.event.pull_request.user.login == 'dependabot[bot]' && 'stryker-toolchain.txt' || 'stryker-deps.txt' }}\n",
    );
    expect(mutate).toContain(
      'if ! found=$(sh scripts/main-mutation-reports.sh "$DEPS" "$seed" "$SLUG"); then',
    );
    expect(mutate).not.toContain('.conclusion == "success"');
    expect(mutate).toContain(
      'select(.status != "Survived" and .status != "NoCoverage")',
    );
  });

  it("uploads main's report with its digest, kept seven days", () => {
    expect(mutate).toContain(
      `printf '%s\\n' "$DEPS" >reports/stryker-deps.txt`,
    );
    expect(mutate).toContain(
      `printf '%s\\n' "$TOOLCHAIN" >reports/stryker-toolchain.txt`,
    );
    expect(mutate).toContain("            reports/stryker-deps.txt\n");
    expect(mutate).toContain("            reports/stryker-toolchain.txt\n");
    expect(mutate).toContain("          retention-days: 7\n");
  });
});

describe("the Mutation gate", () => {
  const gate = codeOf(jobIn(workflowNamed("mutation.yml"), "gate"));

  it("holds a self-merging Dependabot PR to the answer for its head, reading only", () => {
    expect(gate).toContain(
      "      - name: Check a self-merging Dependabot PR was cleared for its head\n        if: github.event_name == 'pull_request'\n",
    );
    expect(gate).toContain(
      "    permissions:\n      contents: read\n      pull-requests: read\n      actions: read\n",
    );
    expect(gate).not.toContain("actions/checkout@");
  });
});

describe("the protected-paths check", () => {
  const source = workflowNamed("protected-paths.yml");
  const job = codeOf(jobIn(source, "protected-paths"));

  it("is the job the ruleset requires, found", () => {
    expect(job).toContain("    name: Protected paths\n");
  });

  it("runs from main on every change to the PR or its labels, reading only", () => {
    expect(source).toContain(
      "types: [opened, reopened, synchronize, edited, labeled, unlabeled]",
    );
    expect(source).toContain("pull_request_target:");
    expect(source).not.toContain("actions/checkout@");
    expect(job).toContain(
      "    permissions:\n      contents: read\n      pull-requests: read\n      issues: read\n      actions: read\n    steps:",
    );
  });

  it("matches each changed path against its list, one whole-path pattern a line", () => {
    expect(job).toContain(
      "          PROTECTED: |\n            guardrails\\.config\\.json\n",
    );
    expect(job).toContain('grep -Ex -f "$RUNNER_TEMP/protected"');
  });

  it("compares the guardrails-core pin at the merge-base and the head", () => {
    expect(job).toContain(`jq -ce '.devDependencies["guardrails-core"]'`);
    expect(job).toContain(
      `jq -ce '.packages["node_modules/guardrails-core"] | [.resolved, .integrity]'`,
    );
    expect(job).toContain(".merge_base_commit.sha");
    expect(job).toContain(
      "jq -cSe 'del(.dependencies, .devDependencies, .optionalDependencies)'",
    );
  });

  it("passes a protected change only with the owner's label", () => {
    expect(job).toContain("LABEL: owner-approved");
    expect(job).toContain('grep -qxF "$LABEL"');
  });

  it("dates the head by CI's pull_request runs, which every push starts and no label does", () => {
    expect(job).toContain(
      "repos/$REPO/actions/workflows/ci.yml/runs?head_sha=$HEAD_SHA&event=pull_request",
    );
    const ci = workflowNamed("ci.yml");
    const on = ci.slice(ci.indexOf("\non:\n"), ci.indexOf("\npermissions:"));
    expect(codeOf(on)).toBe(
      "\non:\n  pull_request:\n  push:\n    branches: [main]\n",
    );
  });
});

/**
The `- ` step lines of a job's steps, in order, comments and blanks skipped.
*/
function stepLinesOf(section: string): string[] {
  return section.split("\n").filter((line) => isStep(line));
}

describe("a job that blocks egress (SA-L20)", () => {
  const blocking = Object.entries(workflows).flatMap(([path, source]) =>
    source
      .slice(source.indexOf("\njobs:\n") + 1)
      .split(/\n(?= {2}[\w-]+:\s*\n)/u)
      .slice(1)
      .filter((section) => section.includes("egress-policy: block"))
      .map((section) => ({
        job: `${path.slice(path.lastIndexOf("/") + 1)}:${/^ {2}([\w-]+):/u.exec(section)?.[1] ?? ""}`,
        steps: stepLinesOf(section),
      })),
  );

  it("is found, so an empty result cannot pass for a clean one", () => {
    expect(blocking.map(({ job }) => job).toSorted(byName)).toEqual([
      "a11y-review.yml:review",
      "dependabot-pr.yml:review",
    ]);
  });

  it("proves the fence straight after harden-runner", () => {
    const unproven = blocking
      .filter(({ steps }) => steps[1] !== "      - name: The fence is up")
      .map(({ job }) => job);
    expect(unproven).toEqual([]);
  });

  it("proves it again on the step before Claude", () => {
    const unproven = blocking
      .filter(({ steps }) => {
        const claude = steps.findIndex((line) => line.includes("- id: claude"));
        return (
          claude < 1 ||
          steps[claude - 1] !== "      - name: The fence is still up"
        );
      })
      .map(({ job }) => job);
    expect(unproven).toEqual([]);
  });
});

/**
The `run:` values of a job, in order (a block scalar reads as `|`).
*/
function runsOf(section: string): string[] {
  return section
    .split("\n")
    .filter((line) => /^\s+(?:- )?run: /u.test(line))
    .map((line) => line.slice(line.indexOf("run: ") + 5));
}

/**
 * The step named `name` in a job, up to the next step, without blank or
 * comment lines: those belong to the step after it.
 */
function stepText(section: string, name: string): string {
  const lines = section.split("\n");
  const start = lines.indexOf(`      - name: ${name}`);
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => isStep(line));
  return [lines[start], ...(end === -1 ? rest : rest.slice(0, end))]
    .filter((line) => line !== undefined)
    .filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"))
    .join("\n");
}

/**
The secrets a section names, sorted and once each.
*/
function secretsOf(section: string): string[] {
  return [
    ...new Set(
      Array.from(
        section.matchAll(/secrets\.(\w+)/gu),
        (match) => match[1] ?? "",
      ),
    ),
  ].toSorted(byName);
}

describe("the deploy (SA-L10)", () => {
  const ci =
    Object.entries(workflows).find(([path]) => path.endsWith("/ci.yml"))?.[1] ??
    "";
  const job = (name: string): string => {
    const start = ci.indexOf(`\n  ${name}:\n`);
    if (start === -1) return "";
    const next = ci.slice(start + 1).search(/\n {2}[\w-]+:\n/u);
    return next === -1 ? ci.slice(start) : ci.slice(start, start + 1 + next);
  };
  const TOKEN = ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"];

  it("builds in a job that holds no secret", () => {
    const bundle = job("bundle");
    expect(runsOf(bundle)).toStrictEqual([
      "npm ci",
      "npm run build",
      // #1244: the debug ids Sentry matches a frame by. No secret.
      "npx sentry-cli sourcemaps inject dist/server",
    ]);
    expect(bundle).not.toMatch(/environment:|secrets\./u);
  });

  const jobNames = (): string[] =>
    Array.from(ci.matchAll(/\n {2}([\w-]+):\n/gu), (match) => match[1] ?? "");

  it("names the Cloudflare token in `data-needs`, `deploy` and `promote` only", () => {
    // data-needs (design 343): the same Wrangler-only code as deploy,
    // asking whether the cities table is empty (owner, 2026-12-07).
    const holders = jobNames().filter((name) =>
      job(name).includes("secrets.CLOUDFLARE_API_TOKEN"),
    );
    expect(holders).toStrictEqual(["data-needs", "deploy", "promote"]);
  });

  it("asks whether the cities are loaded with Wrangler alone, in deploy's group", () => {
    const decide = job("data-needs");
    expect(decide).toContain("needs: [bundle]");
    expect(runsOf(decide)).toStrictEqual(["npm ci --ignore-scripts", "|"]);
    expect(decide).toContain("environment: production");
    expect(decide).toContain("group: deploy-production");
    expect(secretsOf(decide)).toStrictEqual(TOKEN);
    // Only a missing table reads as empty; any other failure stops the run.
    const ask = stepText(decide, "Is a whole cities load there");
    expect(ask).toContain("grep -q 'no such table: cities'");
    expect(ask).toContain("exit 1");
  });

  it.each(["cities-build", "card-assets-build"])(
    "builds data in `%s`, a job that holds no secret",
    (name) => {
      const section = job(name);
      expect(section).not.toBe("");
      expect(section).not.toMatch(/environment:|secrets\./u);
    },
  );

  it("builds the cities only when the table is empty", () => {
    expect(job("cities-build")).toContain(
      "if: needs.data-needs.outputs.cities == 'true'",
    );
  });

  it("rebuilds the card assets' table as committed, at pinned fontTools and uv", () => {
    const build = stepText(
      job("card-assets-build"),
      "Build the faces and emoji",
    );
    expect(build).toContain(
      "git diff --exit-code -- src/modules/ops/public-web/og/card-faces.json",
    );
    const uv = stepText(job("card-assets-build"), "Install uv");
    // #1720: the runner's image sends pipx's apps to /opt/pipx_bin, which
    // the script does not search.
    expect(uv).toMatch(
      /PIPX_BIN_DIR="\$HOME\/\.local\/bin" pipx install uv==\d+\.\d+\.\d+/u,
    );
    expect(uv).toContain('"$HOME/.local/bin/uvx" --version');
    expect(uv).not.toContain("sudo");
  });

  // A job's `if:`, its continuation lines joined, comments dropped.
  const conditionOf = (name: string): string => {
    const lines = codeOf(job(name)).split("\n");
    const start = lines.findIndex((line) => line.startsWith("    if:"));
    const continued = lines
      .slice(start + 1)
      .findIndex((line) => !line.startsWith(" ".repeat(6)));
    return lines
      .slice(start, start + 1 + Math.max(continued, 0))
      .map((line) => line.trim())
      .join(" ");
  };
  const needsOf = (name: string): string[] =>
    (
      codeOf(job(name))
        .split("\n")
        .find((line) => line.startsWith("    needs:")) ?? ""
    )
      .replace("    needs:", "")
      .replaceAll(/[[\]\s]/gu, "")
      .split(",")
      .filter((need) => need !== "");
  const upstreamOf = (name: string): string[] => {
    const seen = new Set<string>();
    const queue = needsOf(name);
    for (let need = queue.shift(); need !== undefined; need = queue.shift()) {
      if (seen.has(need)) continue;
      seen.add(need);
      queue.push(...needsOf(need));
    }
    return [...seen];
  };

  it("lets nothing after the deploy wait on the card assets' success (#1720)", () => {
    // A job's default success() reads every job upstream of it. Only the
    // upload may skip when the assets' build fails; every other job past
    // it says what it waits for, or a failed build rolls a deploy back.
    const downstream = jobNames().filter(
      (name) =>
        name !== "card-assets-upload" &&
        upstreamOf(name).includes("card-assets-build"),
    );
    expect(downstream.toSorted(byName)).toStrictEqual([
      "deploy",
      "promote",
      "smoke",
    ]);
    for (const name of downstream) {
      expect(conditionOf(name)).toContain("!cancelled()");
    }
    expect(conditionOf("smoke")).toContain("needs.deploy.result == 'success'");
  });

  it("gives dialed-static's token to one step, which runs only the aws CLI, after the check", () => {
    const upload = job("card-assets-upload");
    expect(upload).toContain("environment: production");
    expect(secretsOf(upload)).toStrictEqual([
      "CLOUDFLARE_ACCOUNT_ID",
      "R2_STATIC_ACCESS_KEY_ID",
      "R2_STATIC_SECRET_ACCESS_KEY",
    ]);
    const steps = upload.split(/\n(?= {6}- )/u);
    const holders = steps.filter((step) => step.includes("secrets.R2_STATIC"));
    expect(holders).toHaveLength(1);
    expect(holders[0]).toContain("- name: Upload to dialed-static");
    expect(steps.findIndex((step) => step.includes("secrets."))).toBe(
      steps.findIndex((step) =>
        step.includes("- name: Check the download holds only faces and emoji"),
      ) + 1,
    );
    // No package code: neither npm nor npx runs in this job.
    expect(codeOf(upload)).not.toMatch(/\bnpm\b|\bnpx\b/u);
    expect(
      jobNames().filter((name) => job(name).includes("R2_STATIC")),
    ).toStrictEqual(["card-assets-upload"]);
  });

  it("asks deploy's question about the cities in both jobs, with the locked Wrangler", () => {
    const loaded = (name: string) =>
      /LOADED: "(.+)"/u.exec(job(name))?.[1] ?? "";
    expect(loaded("data-needs")).toContain("count(DISTINCT city_id)");
    expect(loaded("deploy")).toBe(loaded("data-needs"));
    const load = stepText(job("deploy"), "Load the cities");
    expect(load).not.toMatch(/\bcd\b/u);
    expect(load.match(/npx --no-install wrangler/gu)).toHaveLength(2);
  });

  it("checks the cities load before the step that loads it", () => {
    const steps = job("deploy").split(/\n(?= {6}- )/u);
    const check = steps.findIndex((step) =>
      step.includes("- name: Check the cities load holds only its files"),
    );
    expect(check).toBeGreaterThan(-1);
    expect(steps[check + 1]).toContain("- name: Load the cities");
  });

  it("deploys at 0% from that build, running no install script and no build", () => {
    const deploy = job("deploy");
    expect(deploy).toContain(
      "needs: [bundle, data-needs, cities-build, card-assets-upload]",
    );
    expect(deploy).toContain("name: worker-bundle");
    expect(runsOf(deploy)).toStrictEqual([
      "|",
      "|",
      "npm ci --ignore-scripts",
      "|",
      // The cities load (design 343): its check, then the load.
      "|",
      "|",
      `npx sentry-cli sourcemaps upload --org dialedrun --project dialed-run --release "$GITHUB_SHA" dist/server`,
      "|",
      "|",
      ">",
    ]);
    expect(deploy).toContain("environment: production");
    expect(secretsOf(deploy)).toStrictEqual([...TOKEN, "SENTRY_AUTH_TOKEN"]);
  });

  it("hands sentry-cli Sentry's token and nothing else, before the version upload (#1244)", () => {
    const deploy = job("deploy");
    const upload = stepText(deploy, "Upload source maps to Sentry");
    expect(upload).toContain(
      "SENTRY_AUTH_TOKEN: ${{ secrets.SENTRY_AUTH_TOKEN }}",
    );
    expect(upload.match(/secrets\./gu)).toHaveLength(1);
    // Degrade, don't fail: unreadable traces never hold a deploy back.
    expect(upload).toContain("continue-on-error: true");
    const steps = stepLinesOf(deploy);
    expect(steps.indexOf("      - name: Upload source maps to Sentry")).toBe(
      steps.indexOf("      - name: Upload the new version (serves nothing)") -
        1,
    );
  });

  it("smoke-tests on a runner given the smoke account and no Cloudflare secret", () => {
    const smoke = job("smoke");
    expect(smoke).toContain("needs: [deploy]");
    expect(runsOf(smoke)).toStrictEqual([
      "npm ci --ignore-scripts",
      "sudo rm -f /etc/apt/sources.list.d/microsoft-prod.list",
      "npx playwright install --with-deps chromium",
      "sleep 10 && npx playwright test --config playwright.smoke.config.ts",
    ]);
    expect(secretsOf(smoke)).toStrictEqual(["SMOKE_EMAIL", "SMOKE_PASSWORD"]);
  });

  it("promotes or rolls back from the same build, running only Wrangler", () => {
    const promote = job("promote");
    expect(promote).toContain("needs: [deploy, smoke]");
    expect(promote).toContain("!cancelled()");
    expect(runsOf(promote)).toStrictEqual([
      "|",
      "|",
      "npm ci --ignore-scripts",
      ">",
      ">",
      "npx wrangler triggers deploy",
    ]);
    expect(secretsOf(promote)).toStrictEqual(TOKEN);
  });

  it.each(["deploy", "promote"])(
    "checks the download in `%s` before any step that holds the token",
    (name) => {
      const section = job(name);
      const steps = stepLinesOf(section);
      const tree = steps.indexOf(
        "      - name: Check the download holds only the build",
      );
      const check = steps.indexOf("      - name: Check the deploy config");
      const download = steps.findIndex((line) =>
        line.includes("actions/download-artifact@"),
      );
      const holdsToken = section
        .split(/\n(?= {6}- )/u)
        .findIndex((step) => step.includes("secrets.CLOUDFLARE_API_TOKEN"));
      expect(download).toBeGreaterThan(-1);
      expect(tree).toBe(download + 1);
      expect(check).toBe(tree + 1);
      // `split` puts the job's header before the first step, hence the +1.
      expect(holdsToken).toBeGreaterThan(check + 1);
      expect(section).toContain(
        `jq -e '. == {"configPath": "../../dist/server/wrangler.json", "auxiliaryWorkers": []}'`,
      );
      expect(section).toContain(
        `jq -e 'type == "object" and (has("build") | not)' dist/server/wrangler.json`,
      );
    },
  );

  it.each([
    "Check the download holds only the build",
    "Check the deploy config",
  ])("runs one `%s` in both jobs, so the copies cannot drift", (name) => {
    const inDeploy = stepText(job("deploy"), name);
    expect(inDeploy).toContain("set -euo pipefail");
    expect(stepText(job("promote"), name)).toBe(inDeploy);
  });
});
