/**
 * Player preferences, persisted to localStorage (silently in-memory when
 * storage is unavailable, e.g. private mode or a sandboxed iframe).
 * Add a field to `Prefs` and `DEFAULTS` to add a setting.
 */
export interface Prefs {
  /** Reverse horizontal camera drag. Default: drag right = camera orbits right ("grab the world" off). */
  invertLookX: boolean;
  /** Reverse vertical camera drag. */
  invertLookY: boolean;
  /** Small chart in the corner while sailing. */
  minimap: boolean;
  /** Real trade winds (tacking, gusts). Off: a steady breeze from astern, trees and flags still. */
  wind: boolean;
}

export const DEFAULTS: Prefs = { invertLookX: false, invertLookY: false, minimap: false, wind: true };

const STORAGE_KEY = 'pacific-passage:settings:v1';

type Listener = (prefs: Readonly<Prefs>) => void;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export class Settings {
  private prefs: Prefs;
  private readonly listeners = new Set<Listener>();

  constructor(private readonly storage: StorageLike | null = defaultStorage()) {
    this.prefs = { ...DEFAULTS, ...this.load() };
  }

  get<K extends keyof Prefs>(key: K): Prefs[K] {
    return this.prefs[key];
  }

  set<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
    if (this.prefs[key] === value) return;
    this.prefs = { ...this.prefs, [key]: value };
    this.save();
    for (const l of this.listeners) l(this.prefs);
  }

  /** Subscribe to changes; returns an unsubscribe function. */
  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private load(): Partial<Prefs> {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const out: Partial<Prefs> = {};
      // Only accept known keys with the right type, so old or tampered data can't break the game.
      for (const key of Object.keys(DEFAULTS) as Array<keyof Prefs>) {
        if (typeof parsed[key] === typeof DEFAULTS[key]) out[key] = parsed[key] as never;
      }
      return out;
    } catch {
      return {};
    }
  }

  private save(): void {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.prefs));
    } catch {
      /* storage full or blocked: keep the in-memory value */
    }
  }
}

/** The game-wide instance. */
export const settings = new Settings();
