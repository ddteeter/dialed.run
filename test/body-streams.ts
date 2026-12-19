/**
 * Request bodies for tests of what reads one (SA-L05's ceilings, the API's
 * frame): a streamed body of a given size, and one that counts its pulls.
 */

/**
 * A body the size of `bytes`, sent as a stream so it carries no length.
 */
export function streamOf(bytes: number): ReadableStream<Uint8Array> {
  const chunk = new Uint8Array(64 * 1024);
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= bytes) {
        controller.close();
        return;
      }
      const size = Math.min(chunk.byteLength, bytes - sent);
      controller.enqueue(chunk.subarray(0, size));
      sent += size;
    },
  });
}

/**
 * `text` as a body that counts what is pulled from it, so a test can say
 * a request's body was never read. It has no high-water mark, so nothing
 * is pulled until something reads.
 */
export function watchedBody(text: string): {
  body: ReadableStream<Uint8Array>;
  pulls: () => number;
} {
  let pulled = 0;
  const bytes = new TextEncoder().encode(text);
  let isSent = false;
  return {
    body: new ReadableStream(
      {
        pull(controller) {
          pulled += 1;
          if (isSent) {
            controller.close();
            return;
          }
          controller.enqueue(bytes);
          isSent = true;
        },
      },
      { highWaterMark: 0 },
    ),
    pulls: () => pulled,
  };
}
