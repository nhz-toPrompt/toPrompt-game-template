/**
 * Typed event bus between the React shell and the game. LOCKED.
 * No Phaser import: the React shell imports this file.
 */
import type { GameEvents } from './types';

type Handler<T> = (payload: T) => void;
type Args<T> = [T] extends [void] ? [] : [T];

class TypedBus<E extends Record<string, unknown>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private handlers = new Map<keyof E, Set<Handler<any>>>();

  on<K extends keyof E>(event: K, handler: Handler<E[K]>): () => void {
    let set = this.handlers.get(event);
    if (!set) { set = new Set(); this.handlers.set(event, set); }
    set.add(handler);
    return () => this.off(event, handler);
  }

  once<K extends keyof E>(event: K, handler: Handler<E[K]>): () => void {
    const off = this.on(event, (p) => { off(); handler(p); });
    return off;
  }

  off<K extends keyof E>(event: K, handler: Handler<E[K]>): void {
    this.handlers.get(event)?.delete(handler);
  }

  emit<K extends keyof E>(event: K, ...args: Args<E[K]>): void {
    const set = this.handlers.get(event);
    if (!set || set.size === 0) return;
    // Copy so handlers may unsubscribe while being called.
    [...set].forEach((h) => {
      try { h(args[0] as E[K]); } catch (err) { console.error(`[EventBus] "${String(event)}" handler failed`, err); }
    });
  }

  clear(): void { this.handlers.clear(); }
}

export const EventBus = new TypedBus<GameEvents>();
export type { TypedBus };
