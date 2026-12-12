/**
 * Top-level game state machine.
 *
 * Phase 1 only uses SAILING; the other states and the transition table are
 * defined now so later phases plug in without changing the contract.
 */
export const GameStates = ['SAILING', 'DOCKING', 'ON_FOOT', 'UI_OPEN'] as const;
export type GameState = (typeof GameStates)[number];

/** Which transitions are legal. Anything not listed is a bug and is rejected. */
const TRANSITIONS: Readonly<Record<GameState, readonly GameState[]>> = {
  SAILING: ['DOCKING', 'UI_OPEN'],
  DOCKING: ['ON_FOOT', 'SAILING'],
  ON_FOOT: ['DOCKING', 'UI_OPEN'],
  UI_OPEN: ['SAILING', 'ON_FOOT'],
};

export interface StateHooks {
  enter?(from: GameState | null): void;
  exit?(to: GameState): void;
  update?(dt: number): void;
}

export class StateMachine {
  private current: GameState | null = null;
  private readonly hooks = new Map<GameState, StateHooks>();
  /** For UI_OPEN: the state to return to when the UI closes. */
  private previous: GameState | null = null;

  constructor(private readonly onChange?: (from: GameState | null, to: GameState) => void) {}

  register(state: GameState, hooks: StateHooks): void {
    this.hooks.set(state, hooks);
  }

  get state(): GameState | null {
    return this.current;
  }

  get previousState(): GameState | null {
    return this.previous;
  }

  canTransition(to: GameState): boolean {
    if (this.current === null) return true;
    return TRANSITIONS[this.current].includes(to);
  }

  /** Returns false (and logs) instead of throwing on an illegal transition. */
  transition(to: GameState): boolean {
    const from = this.current;
    if (from === to) return true;
    if (!this.canTransition(to)) {
      console.warn(`[state] illegal transition ${from} → ${to}`);
      return false;
    }
    if (from) this.hooks.get(from)?.exit?.(to);
    this.previous = from;
    this.current = to;
    this.hooks.get(to)?.enter?.(from);
    this.onChange?.(from, to);
    return true;
  }

  update(dt: number): void {
    if (this.current) this.hooks.get(this.current)?.update?.(dt);
  }
}
