import { afterEach } from "vitest";

/**
What every refused call, and every test that made one, says.
*/
export const NETWORK_REFUSED = "No test reaches the network";

/**
The origins the running test asked for, until its end reads them.
*/
const reached: string[] = [];

function originOf(input: RequestInfo | URL): string {
  const url = input instanceof Request ? input.url : String(input);
  return URL.canParse(url) ? new URL(url).origin : url;
}

/**
 * The global fetch every worker test runs with: it refuses every request,
 * whatever the host, as a network that is not there would, and records
 * the origin, so the test fails even where the code under it caught the
 * refusal (a sink that degrades does). There is no host it lets through:
 * a test that means to call out stubs the call in its own file.
 */
export function refusingFetch(input: RequestInfo | URL): Promise<Response> {
  const origin = originOf(input);
  reached.push(origin);
  return Promise.reject(new TypeError(`${NETWORK_REFUSED}: ${origin}`));
}

/**
 * Fail the test that asked for the network, naming each origin once, and
 * start the next test clean.
 */
export function failIfReached(): void {
  const origins = [...new Set(reached.splice(0))];
  if (origins.length > 0) {
    throw new Error(
      `${NETWORK_REFUSED}; this test asked ${origins.join(", ")}`,
    );
  }
}

/**
 * Every worker and acceptance test runs with `refusingFetch` as the
 * global fetch, and fails at its end if it asked for anything. The
 * setup file calls this before each test file, as it calls
 * `refuseLikeR2`. A test that stubs `fetch` with `vi.spyOn` replaces it
 * for as long as the stub stands.
 */
export function refuseNetwork(): void {
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    writable: true,
    value: refusingFetch,
  });
  afterEach(failIfReached);
}
