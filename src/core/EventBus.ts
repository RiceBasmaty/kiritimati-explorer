/**
 * Minimal, fully typed publish/subscribe bus.
 *
 * Systems talk to each other through events instead of holding references to
 * one another, which keeps modules swappable and makes it trivial to log every
 * event while debugging (see `debug` option).
 */
export type EventMap = Record<string, unknown>;
type Handler<T> = (payload: T) => void;

export class EventBus<E extends EventMap> {
  private readonly handlers = new Map<keyof E, Set<Handler<never>>>();

  constructor(private readonly options: { debug?: boolean } = {}) {}

  /** Subscribe. Returns an unsubscribe function. */
  on<K extends keyof E>(type: K, handler: Handler<E[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler as Handler<never>);
    return () => this.off(type, handler);
  }

  once<K extends keyof E>(type: K, handler: Handler<E[K]>): () => void {
    const off = this.on(type, (payload) => {
      off();
      handler(payload);
    });
    return off;
  }

  off<K extends keyof E>(type: K, handler: Handler<E[K]>): void {
    this.handlers.get(type)?.delete(handler as Handler<never>);
  }

  emit<K extends keyof E>(type: K, payload: E[K]): void {
    if (this.options.debug) console.debug(`[event] ${String(type)}`, payload);
    const set = this.handlers.get(type);
    if (!set) return;
    // Copy so handlers may unsubscribe while we iterate.
    for (const handler of [...set]) {
      try {
        (handler as Handler<E[K]>)(payload);
      } catch (err) {
        // One faulty listener must never take the whole game down.
        console.error(`[event] handler for "${String(type)}" threw`, err);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}
