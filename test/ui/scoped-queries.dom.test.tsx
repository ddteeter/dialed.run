import { useQuery, useQueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { useEffect } from "react";
import type { JSX } from "react";
import { describe, expect, it } from "vitest";

import { ScopedQueries } from "../../src/ui";

/**
 * One polling fragment's own TanStack Query client (UploadForm, A2).
 */
function Answer({ seen }: Readonly<{ seen: Set<unknown> }>): JSX.Element {
  const client = useQueryClient();
  useEffect(() => {
    seen.add(client);
  }, [client, seen]);
  const { data = "asking" } = useQuery({
    queryKey: ["answer"],
    queryFn: () => Promise.resolve("42"),
  });
  return <p>{data}</p>;
}

describe("ScopedQueries", () => {
  it("gives its fragment a client to ask through", async () => {
    render(
      <ScopedQueries>
        <Answer seen={new Set()} />
      </ScopedQueries>,
    );

    expect(await screen.findByText("42")).toBeVisible();
  });

  it("gives each fragment a client of its own, kept while it is mounted", () => {
    const seen = new Set<unknown>();
    const { rerender } = render(
      <>
        <ScopedQueries>
          <Answer seen={seen} />
        </ScopedQueries>
        <ScopedQueries>
          <Answer seen={seen} />
        </ScopedQueries>
      </>,
    );
    rerender(
      <>
        <ScopedQueries>
          <Answer seen={seen} />
        </ScopedQueries>
        <ScopedQueries>
          <Answer seen={seen} />
        </ScopedQueries>
      </>,
    );

    expect(seen.size).toBe(2);
  });

  it("keeps no cache timer behind it", () => {
    let client: ReturnType<typeof useQueryClient> | undefined;
    function Peek(): JSX.Element {
      client = useQueryClient();
      return <p>peek</p>;
    }
    render(
      <ScopedQueries>
        <Peek />
      </ScopedQueries>,
    );

    expect(client?.getDefaultOptions().queries?.gcTime).toBe(Infinity);
  });
});
