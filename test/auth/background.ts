/**
 * The Worker's `waitUntil` as a test hands it to `createAuth`, which
 * requires one (#1589): with it, auth's sends leave the request path.
 */

/**
 * For a test that reads nothing a send does: the work runs on unawaited,
 * and a send that fails still fails the test, as an unhandled rejection.
 */
export function inBackground(work: Promise<unknown>): void {
  void work;
}

/**
 * The background a request hands its sends to, collected so a test can
 * wait for them before it reads what they did.
 */
export function collectedBackground() {
  const work: Promise<unknown>[] = [];
  return {
    handler: (promise: Promise<unknown>) => {
      work.push(promise);
    },
    work,
    settled: async () => {
      await Promise.all(work);
    },
  };
}
