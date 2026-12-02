// Keep failed drafts in order so a refresh or an explicit action can retry them first.
export function createDraftQueue<Value>(save: (operation: () => Promise<Value>) => Promise<boolean>, ready: () => boolean) {
  const pending: (() => Promise<Value>)[] = [];
  let queue: Promise<void> = Promise.resolve();
  function flush(): Promise<void> {
    queue = queue.then(async () => {
      while (pending.length && ready()) {
        if (!await save(pending[0]!)) break;
        pending.shift();
      }
    });
    return queue;
  }
  function keep(operation: () => Promise<Value>): Promise<void> {
    pending.push(operation);
    return flush();
  }
  return { keep, flush, hasPending: () => pending.length > 0 };
}
