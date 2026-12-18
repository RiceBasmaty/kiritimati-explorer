/**
 * Every vehicle as data: which delivered model, whether the player can drive
 * it, its physics values, seats, colours and parts, and where it is used.
 * The engine owns movement and collisions; the packages supply model and
 * animation only. Adding a vehicle = adding an entry here.
 *
 * Physics values are starting points for the step 4 driving tests (feel first,
 * then the route-time targets). They override the shared CAR values in config.ts.
 */
import type { VehicleType } from '@pkg/vehicles';
import type { CAR } from '../config';
import type { TravelMode } from '../world/data/format';

export type VehicleId = 'jeep' | 'ute' | 'moped' | 'hatch' | 'sedan' | 'van' | 'bus';
/** Which delivered GLB holds the model (only the needed files are downloaded). */
export type ModelFile = 'moped' | 'jeep' | 'fleet';

/** Numbers only (the CAR constants are literal types). */
export type CarTuning = Partial<{ -readonly [K in keyof typeof CAR]: number }>;

export interface VehicleSpec {
  id: VehicleId;
  /** Model name inside the package. */
  type: VehicleType;
  title: string;
  file: ModelFile;
  drivable: boolean;
  /** Handling model: four wheels on suspension, or the leaning two-wheeler. */
  handling: 'car' | 'moped';
  physics: CarTuning & {
    /** Grip multiplier on sand and beach (1 = as on grass). */
    sandGrip?: number;
  };
  /** Seats, driver first. */
  seats: number;
  /** Starting paint; the choices are the package's own `paints` for the model. */
  paint: string;
  /** Parts shown when spawned (the rest of the package's parts start hidden). */
  parts: readonly string[];
  /** Places (world.json ids) where it is offered at the harbour; see also harbourVehicle(). */
  places: readonly string[];
}

export const VEHICLES: Readonly<Record<VehicleId, VehicleSpec>> = {
  jeep: {
    id: 'jeep',
    type: 'Jeep',
    title: '4x4',
    file: 'jeep',
    drivable: true,
    handling: 'car',
    // Our tested driving physics; wheelbase from the model.
    physics: { WHEELBASE: 2.63, sandGrip: 0.85 },
    seats: 4,
    paint: 'sand',
   
    parts: ['Roof_Rack', 'Spare_Wheel', 'Snorkel'],
    places: [],
  },
  ute: {
    id: 'ute',
    type: 'Ute',
    title: 'Ute',
    file: 'fleet',
    drivable: true,
    handling: 'car',
    // Longer and a little slower to turn than the 4x4; road-biased tyres.
    physics: { WHEELBASE: 3.04, MAX_SPEED: 30, ACCEL: 4.2, OFFROAD: 0.62, sandGrip: 0.7 },
    seats: 2,
    paint: 'white',
   
    parts: [],
    // VERIFY with Dmitry: where the ute is offered (no place uses it by mode yet).
    places: [],
  },
  moped: {
    id: 'moped',
    type: 'Moped',
    title: 'Moped',
    file: 'moped',
    drivable: true,
    handling: 'moped',
    // Lighter and slower; slides more on sand; never needs balancing by the player.
    physics: { WHEELBASE: 1.145, MAX_SPEED: 15, MAX_REVERSE: 1.2, ACCEL: 3.4, BRAKE: 9, GRIP: 7, HANDBRAKE_GRIP: 2.2, OFFROAD: 0.75, RADIUS: 0.7, sandGrip: 0.6 },
    seats: 2,
    paint: 'red',
    parts: ['Rider', 'Basket'],
    places: [],
  },
  hatch: { id: 'hatch', type: 'Hatch', title: 'Hatchback', file: 'fleet', drivable: false, handling: 'car', physics: { WHEELBASE: 2.26 }, seats: 4, paint: 'coral', parts: [], places: [] },
  sedan: { id: 'sedan', type: 'Sedan', title: 'Sedan', file: 'fleet', drivable: false, handling: 'car', physics: { WHEELBASE: 2.72 }, seats: 4, paint: 'navy', parts: [], places: [] },
  van: { id: 'van', type: 'Van', title: 'Surf van', file: 'fleet', drivable: false, handling: 'car', physics: { WHEELBASE: 2.76 }, seats: 2, paint: 'sky', parts: [], places: [] },
  bus: { id: 'bus', type: 'Bus', title: 'City bus', file: 'fleet', drivable: false, handling: 'car', physics: { WHEELBASE: 5.7 }, seats: 40, paint: 'blue', parts: [], places: [] },
};

/** The vehicle waiting at a place's harbour, by the place's travel mode (world.json `mode`). */
export function harbourVehicle(mode: TravelMode, placeId?: string): VehicleSpec | null {
  const byPlace = placeId ? Object.values(VEHICLES).find((v) => v.drivable && v.places.includes(placeId)) : undefined;
  if (byPlace) return byPlace;
  switch (mode) {
    case 'car':
      return VEHICLES.jeep;
    case 'moped':
      return VEHICLES.moped;
    // On foot; Antarctica (snow) has no vehicle delivered yet.
    case 'foot':
    case 'snow':
      return null;
  }
}

/**
 * Every vehicle parked at a place's harbour: the 4x4 and the ute side by side at `car`
 * places, the moped at `moped` places, nothing on foot (Antarctica included).
 */
export function harbourFleet(mode: TravelMode, placeId?: string): VehicleSpec[] {
  const first = harbourVehicle(mode, placeId);
  if (!first) return [];
  return mode === 'car' && first.id === 'jeep' ? [VEHICLES.jeep, VEHICLES.ute] : [first];
}
