/**
 * Action-based input.
 *
 * Gameplay code never asks "is W down?"; it asks for actions ("sail", "steer",
 * "interact"). Devices are `InputSource`s that report action values, so adding
 * touch or gamepad later is a new source, not a rewrite.
 */

/** Continuous actions in [-1, 1]. */
export const Axes = ['steer', 'sail', 'moveX', 'moveY'] as const;
export type Axis = (typeof Axes)[number];

/** Discrete actions with press edges. */
export const Buttons = ['interact', 'passport', 'map', 'menu', 'debug', 'zoomIn', 'zoomOut', 'handbrake', 'recover', 'run'] as const;
export type Button = (typeof Buttons)[number];

export interface InputSource {
  /** Contribution to an axis, in [-1, 1]. Sources are summed then clamped. */
  axis(axis: Axis): number;
  isDown(button: Button): boolean;
  /** Buttons pressed since the last `endFrame`. */
  pressedThisFrame(button: Button): boolean;
  endFrame(): void;
  dispose(): void;
}

export class Input {
  private readonly sources: InputSource[] = [];
  /** When false (e.g. a text field has focus), gameplay receives no input. */
  enabled = true;

  addSource(source: InputSource): void {
    this.sources.push(source);
  }

  axis(axis: Axis): number {
    if (!this.enabled) return 0;
    let v = 0;
    for (const s of this.sources) v += s.axis(axis);
    return v < -1 ? -1 : v > 1 ? 1 : v;
  }

  isDown(button: Button): boolean {
    return this.enabled && this.sources.some((s) => s.isDown(button));
  }

  pressed(button: Button): boolean {
    return this.enabled && this.sources.some((s) => s.pressedThisFrame(button));
  }

  /** Call once at the end of every rendered frame. */
  endFrame(): void {
    for (const s of this.sources) s.endFrame();
  }

  dispose(): void {
    for (const s of this.sources) s.dispose();
    this.sources.length = 0;
  }
}

/** Default keyboard layout. `KeyboardEvent.code` is layout-independent (AZERTY-safe position). */
export const DEFAULT_KEY_BINDINGS = {
  axes: {
    steer: { negative: ['KeyA', 'ArrowLeft'], positive: ['KeyD', 'ArrowRight'] },
    sail: { negative: ['KeyS', 'ArrowDown'], positive: ['KeyW', 'ArrowUp'] },
    moveX: { negative: ['KeyA', 'ArrowLeft'], positive: ['KeyD', 'ArrowRight'] },
    moveY: { negative: ['KeyS', 'ArrowDown'], positive: ['KeyW', 'ArrowUp'] },
  },
  buttons: {
    interact: ['KeyE'],
    passport: ['KeyP'],
    map: ['KeyM'],
    menu: ['Escape'],
    debug: ['Backquote'],
    zoomIn: ['Equal', 'NumpadAdd'],
    zoomOut: ['Minus', 'NumpadSubtract'],
    handbrake: ['Space'],
    /** Put a stuck, flipped or drowned vehicle back on dry ground. */
    recover: ['KeyR'],
    run: ['ShiftLeft', 'ShiftRight'],
  },
} satisfies {
  axes: Record<Axis, { negative: string[]; positive: string[] }>;
  buttons: Record<Button, string[]>;
};
export type KeyBindings = typeof DEFAULT_KEY_BINDINGS;

export class KeyboardSource implements InputSource {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();

  constructor(
    private readonly target: Window = window,
    private readonly bindings: KeyBindings = DEFAULT_KEY_BINDINGS,
  ) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    // Releasing keys while the tab is unfocused never fires keyup: clear to avoid stuck keys.
    target.addEventListener('blur', this.reset);
    document.addEventListener('visibilitychange', this.reset);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (isTypingTarget(e.target)) return;
    if (!e.repeat) this.pressed.add(e.code);
    this.down.add(e.code);
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private readonly reset = (): void => {
    this.down.clear();
    this.pressed.clear();
  };

  axis(axis: Axis): number {
    const b = this.bindings.axes[axis];
    const neg = b.negative.some((c) => this.down.has(c)) ? 1 : 0;
    const pos = b.positive.some((c) => this.down.has(c)) ? 1 : 0;
    return pos - neg;
  }

  isDown(button: Button): boolean {
    return this.bindings.buttons[button].some((c) => this.down.has(c));
  }

  pressedThisFrame(button: Button): boolean {
    return this.bindings.buttons[button].some((c) => this.pressed.has(c));
  }

  endFrame(): void {
    this.pressed.clear();
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.reset);
    document.removeEventListener('visibilitychange', this.reset);
  }
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
}
