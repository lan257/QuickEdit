interface Entry {
  controller: AbortController;
  ready: Promise<string>;
  references: number;
  url?: string;
  size: number;
  timer?: ReturnType<typeof setTimeout>;
}

// Share a bounded read queue across preview redraws. Only images in or near
// the viewport hold leases. A short grace period bridges an innerHTML swap.
export function imageCache(read: (path: string, signal: AbortSignal) => Promise<Blob>, grace = 1400) {
  const entries = new Map<string, Entry>();
  const waiting: (() => void)[] = [];
  let running = 0;
  let bytes = 0;

  async function load(path: string, signal: AbortSignal) {
    if (running >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      signal.throwIfAborted();
      const blob = await read(path, signal);
      signal.throwIfAborted();
      return blob;
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  }

  function remove(path: string, item: Entry) {
    if (entries.get(path) !== item) return;
    entries.delete(path);
    clearTimeout(item.timer);
    item.controller.abort();
    if (item.url) URL.revokeObjectURL(item.url);
    bytes -= item.size;
  }

  function trim() {
    for (const [path, item] of entries) {
      if (entries.size <= 64 && bytes <= 64 * 1024 * 1024) break;
      if (!item.references) remove(path, item);
    }
  }

  function create(path: string): Entry {
    const controller = new AbortController();
    const item: Entry = {
      controller, references: 0, size: 0,
      ready: load(path, controller.signal).then(blob => {
        controller.signal.throwIfAborted();
        item.url = URL.createObjectURL(blob);
        bytes += item.size = blob.size;
        trim();
        return item.url;
      }).catch(error => { remove(path, item); throw error; }),
    };
    entries.set(path, item);
    return item;
  }

  return (path: string) => {
    const item = entries.get(path) ?? create(path);
    clearTimeout(item.timer);
    item.references++;
    let released = false;
    return {
      ready: item.ready,
      release() {
        if (released) return;
        released = true;
        if (--item.references || entries.get(path) !== item) return;
        item.timer = setTimeout(() => remove(path, item), item.url ? grace : 100);
        trim();
      },
    };
  };
}
