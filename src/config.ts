/**
 * Every gameplay tunable in one place. Tweak feel here, not inside systems.
 * Units: world units ≈ metres, seconds, radians unless the name says _DEG.
 */
import { DEG } from './core/math';

export const SIM = {
  /** Physics rate. 60 Hz is plenty for arcade sailing; rendering interpolates. */
  STEP_SECONDS: 1 / 60,
} as const;

export const WIND = {
  /**
   * Trade winds blow east → west, angled toward the equator: from the south-east
   * in the southern hemisphere, from the north-east in the northern. Bearings are
   * meteorological "from" directions (90° = from the east).
   */
  SOUTH_FROM_DEG: 115,
  NORTH_FROM_DEG: 68,
  /** Game-world z of the equator (between Tuvalu and Tarawa) and blend half-width. */
  EQUATOR_Z: -2760,
  EQUATOR_BLEND: 350,
  /** Slow drift of the wind direction around the base, ± degrees. */
  VARIATION_DEG: 18,
  /** Seconds for one cycle of direction drift (roughly). */
  VARIATION_PERIOD_S: 75,
  /** Normalised wind strength: 1 is a steady trade wind. */
  BASE_STRENGTH: 1,
  /** Gust amplitude added to strength. */
  GUST_AMPLITUDE: 0.18,
  GUST_PERIOD_S: 9,
  /** Distance over which the wind direction varies spatially (world units). */
  SPATIAL_SCALE: 1800,
} as const;

export const BOAT = {
  /** Forward speed at full sail, optimal angle, wind strength 1 (u/s). */
  MAX_SPEED: 16,
  /** What we call "cruise": the reference speed for route-length checks. */
  CRUISE_SPEED: 12,
  /** How quickly forward speed approaches its target, per second. Lower = more inertia. */
  ACCEL_RATE: 0.42,
  DECEL_RATE: 0.22,
  /** Sideways velocity decay (the keel). High = grips like a car, low = drifts. */
  LATERAL_DAMPING: 3.2,
  /** Sideways push from the wind (leeway), as a fraction of sail force. */
  LEEWAY: 0.06,
  /** Max yaw rate at speed (rad/s) and the fraction still available at rest. */
  MAX_TURN_RATE: 0.9,
  TURN_AT_REST: 0.4,
  /** Speed at which rudder reaches full authority. */
  TURN_FULL_AUTHORITY_SPEED: 6,
  /** How fast the yaw rate follows the rudder (1/s): the boat's rotational inertia. */
  YAW_RESPONSE: 3.2,
  /** Forward speed lost per second per rad/s of yaw: turning costs momentum. */
  TURN_DRAG: 0.22,
  /** Sail raise/lower rate when holding W/S (fraction per second). */
  SAIL_RATE: 0.7,
  /** Hull collision radius (matches the 1.35× visual scale of the model). */
  RADIUS: 3.1,
  /** Fraction of normal velocity kept after hitting land (0 = dead stop). */
  RESTITUTION: 0.15,
  /**
   * Sail efficiency polar: [true-wind angle in degrees, efficiency 0–1].
   * 0° = bow straight into the wind (in irons), 180° = running downwind.
   */
  POLAR: [
    [0, 0],
    [28, 0.04],
    [40, 0.45],
    [55, 0.8],
    [75, 0.97],
    [100, 1],
    [130, 0.95],
    [160, 0.8],
    [180, 0.72],
  ] as ReadonlyArray<readonly [number, number]>,
  /** Visual tuning (no gameplay effect). */
  HEEL_MAX: 14 * DEG,
  /** Display: u/s → knots. A cartoon scale so speeds read like a small boat. */
  KNOTS_PER_UNIT: 0.55,
} as const;

/** The 4x4: arcade handling at real size (metres, seconds). */
export const CAR = {
  /** Top speed on a road (m/s): 33 ≈ 120 km/h. Off the road it is capped by OFFROAD. */
  MAX_SPEED: 33,
  MAX_REVERSE: 7,
  OFFROAD: 0.7,
  /** Engine pull (m/s²) at rest; it fades (quadratically) to zero at top speed. */
  ACCEL: 4.6,
  BRAKE: 14,
  /** Coasting: rolling resistance (m/s²) plus air drag (× speed²). */
  ROLL: 0.9,
  DRAG: 0.0015,
  /** Front wheel lock (radians) at walking pace and at top speed. */
  MAX_STEER: 34 * DEG,
  MIN_STEER: 7 * DEG,
  /** How fast the wheels turn toward the input (1/s). */
  STEER_RESPONSE: 7,
  WHEELBASE: 2.7,
  /** Sideways velocity decay (tyre grip, 1/s); the handbrake drops it for drifts. */
  GRIP: 9,
  HANDBRAKE_GRIP: 1.6,
  /** Collision circle (m) and the bounce kept off walls. */
  RADIUS: 1.5,
  RESTITUTION: 0.2,
  /** Ground counts as land above this height (m); below is water (when no water depth is known). */
  SHORE: 0.25,
  /** Water depth (m): fordable with a splash below FORD; slow and risky to WADE; deeper stalls. */
  FORD: 0.5,
  WADE: 0.9,
  /** In the risky band, faster than this floods the engine (m/s). */
  WADE_SPEED: 3,
  /** Never deeper than this (m): the water pushes the vehicle back. */
  DEEP: 1.4,
  GRAVITY: 9.8,
  /** Display: m/s → km/h. */
  KMH_PER_UNIT: 3.6,
} as const;

export const CAMERA = {
  FOV: 50,
  DISTANCE: 24,
  MIN_DISTANCE: 12,
  MAX_DISTANCE: 60,
  HEIGHT_RATIO: 0.38,
  /** How quickly the camera swings behind the boat (1/s). */
  YAW_FOLLOW: 2.2,
  POSITION_FOLLOW: 6,
  /** Look ahead along velocity (seconds of travel). */
  LOOK_AHEAD_S: 0.5,
  /** Seconds after a mouse drag before the camera recentres behind the boat. */
  RECENTER_DELAY_S: 2.5,
  /** Extra distance per u/s of boat speed: the camera eases out as you pick up pace. */
  SPEED_ZOOM: 0.55,
  /** Fraction of the boat's roll the camera shares (a touch of motion, not seasickness). */
  ROLL_SHARE: 0.22,
} as const;

export const WORLD = {
  /** The ocean mesh must extend past the time-of-day fog far distance (metres). */
  OCEAN_SIZE: 30000,
  /** Top-down depth map around the camera focus (shallows, reefs, foam line), metres per side. */
  SEABED_SIZE: 4000,
  /** Places load inside this distance of their coast and unload beyond UNLOAD (metres). */
  ISLAND_LOAD_RADIUS: 16000,
  ISLAND_UNLOAD_RADIUS: 21000,
  /** A place is "sighted" (named on the chart) within this distance of its coast (metres). */
  SIGHTING_RANGE: 9000,
  /** Floating origin: the render origin re-centres on the boat beyond this distance (metres), snapped to this grid. */
  ORIGIN_RECENTRE: 2000,
  ORIGIN_SNAP: 1000,
  /** Swell is damped in sheltered water near land (multiplier). */
  SHELTERED_SWELL: 0.35,
} as const;
