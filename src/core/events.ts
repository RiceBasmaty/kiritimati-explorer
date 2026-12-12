import type { GameState } from './StateMachine';
import type { QualityLevel } from './Quality';

/**
 * Every event in the game, in one place. Adding an event means adding a line
 * here, and the compiler then checks every emitter and listener.
 */
// A type alias (not an interface) so it satisfies EventMap without an index
// signature, which would silently allow unknown event names.
export type GameEvents = {
  'state:changed': { from: GameState | null; to: GameState };
  'quality:changed': { level: QualityLevel; reason: 'auto' | 'manual' };
  'boat:collided': { speed: number };
  'place:near': { placeId: string; distance: number };
  'place:left': { placeId: string };
  'trigger:entered': { id: string };
};
