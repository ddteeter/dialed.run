/**
Something that costs time to open and must be closed.
*/
interface Opened<Value> {
  readonly value: Value;
  readonly close: () => Promise<void>;
}

interface Held<Value> {
  readonly opened: Promise<Opened<Value>>;
  users: number;
  idle: ReturnType<typeof setTimeout> | undefined;
}

/**
 * Shares one opened thing between the calls that need it, and closes it
 * once none has for `idleMs` (#461, design 399).
 *
 * The close is what lets the process end: what is held here (a local
 * Workers runtime) keeps Node alive, and nothing tells a helper that the
 * last test has run. A call that arrives after the close opens it again,
 * so no caller has to know.
 */
export function keptOpen<Value>(
  open: () => Promise<Opened<Value>>,
  idleMs: number,
): <Result>(use: (value: Value) => Promise<Result>) => Promise<Result> {
  let held: Held<Value> | undefined;

  function take(): Held<Value> {
    held ??= { opened: open(), users: 0, idle: undefined };
    clearTimeout(held.idle);
    held.users += 1;
    return held;
  }

  function release(mine: Held<Value>, isOpen: boolean): void {
    mine.users -= 1;
    if (!isOpen) {
      // It never opened: the next call tries again rather than sharing
      // this failure.
      if (held === mine) held = undefined;
      return;
    }
    if (mine.users > 0) return;
    mine.idle = setTimeout(() => {
      held = undefined;
      void mine.opened.then((opened) => opened.close());
    }, idleMs);
  }

  return async (use) => {
    const mine = take();
    let isOpen = false;
    try {
      const { value } = await mine.opened;
      isOpen = true;
      return await use(value);
    } finally {
      release(mine, isOpen);
    }
  };
}
