/**
 * Typed access to `places.json`, with runtime validation.
 *
 * JSON is edited by hand, so we never trust it blindly: `validatePlaces`
 * returns human-readable errors, and the unit tests fail on any of them.
 */
import raw from './places.json';

export const PlaceStatuses = ['sovereign', 'dependency', 'free_association', 'subnational'] as const;
export type PlaceStatus = (typeof PlaceStatuses)[number];
export const PlaceDetails = ['hero', 'harbour'] as const;
export type PlaceDetail = (typeof PlaceDetails)[number];
export const StampShapes = ['circle', 'oval', 'rect'] as const;
export type StampShape = (typeof StampShapes)[number];

export interface Stamp {
  shape: StampShape;
  color: string;
  label: string;
}

export interface Fact {
  text: string;
  /** True when the source string was prefixed with `// VERIFY`. */
  needsVerification: boolean;
}

export interface Place {
  id: string;
  name: string;
  /** Harbour/town name shown when docking. */
  port: string;
  status: PlaceStatus;
  /** Owning state for dependencies/subnational places, else null. */
  sovereign: string | null;
  capital: string | null;
  /** Longitude in 0–360 (east-positive) to avoid antimeridian discontinuities. */
  lon360: number;
  lat: number;
  /** World position [x, z]. -z is north, +x is east. */
  gamePos: readonly [number, number];
  detail: PlaceDetail;
  flag: string;
  landmark: string;
  architecture: readonly string[];
  facts: readonly Fact[];
  stamp: Stamp;
  /**
   * Game units per real metre inside the walkable zone (the island's own
   * scale, independent of the compressed world map). Atolls are scaled up a
   * lot relative to the map; large islands much less, with a lens beyond the
   * walkable zone (see tools/geo).
   */
  islandScale?: number;
  /** [lonMin, latMin, lonMax, latMax] (0–360) of the full-detail area. */
  walkableZone?: readonly [number, number, number, number];
  /** Offline geodata pipeline settings (tools/geo/build.py). Opaque to the game. */
  geo?: Readonly<Record<string, unknown>> & { bbox: readonly [number, number, number, number] };
}

export const VERIFY_PREFIX = '// VERIFY';

/** Validate untrusted JSON. Returns a list of problems; empty means valid. */
export function validatePlaces(data: unknown): string[] {
  const errors: string[] = [];
  const err = (where: string, msg: string): void => {
    errors.push(`${where}: ${msg}`);
  };

  if (!isObject(data)) return ['root: expected an object'];
  if (data['version'] !== 1) err('root', `unsupported version ${String(data['version'])}`);
  const places = data['places'];
  if (!Array.isArray(places) || places.length === 0) return [...errors, 'root.places: expected a non-empty array'];

  const ids = new Set<string>();
  places.forEach((p: unknown, i) => {
    const at = `places[${i}]`;
    if (!isObject(p)) return err(at, 'expected an object');
    const id = p['id'];
    const where = typeof id === 'string' ? `${at} (${id})` : at;

    if (typeof id !== 'string' || !/^[a-z]{2}(-[a-z0-9]+)*$/.test(id)) err(where, 'id must be lowercase ISO-like, e.g. "fj" or "ki-kiritimati"');
    else if (ids.has(id)) err(where, 'duplicate id');
    else ids.add(id);

    for (const key of ['name', 'port', 'flag', 'landmark'] as const) {
      if (typeof p[key] !== 'string' || (p[key] as string).trim() === '') err(where, `${key} must be a non-empty string`);
    }
    if (!PlaceStatuses.includes(p['status'] as PlaceStatus)) err(where, `status must be one of ${PlaceStatuses.join(', ')}`);
    if (!PlaceDetails.includes(p['detail'] as PlaceDetail)) err(where, `detail must be one of ${PlaceDetails.join(', ')}`);

    const sovereign = p['sovereign'];
    if (sovereign !== null && typeof sovereign !== 'string') err(where, 'sovereign must be a string or null');
    if (p['status'] === 'sovereign' && sovereign !== null) err(where, 'a sovereign state must have sovereign: null');
    if ((p['status'] === 'dependency' || p['status'] === 'subnational') && typeof sovereign !== 'string') {
      err(where, `status "${String(p['status'])}" requires the sovereign state's name`);
    }
    if (p['capital'] !== null && typeof p['capital'] !== 'string') err(where, 'capital must be a string or null');

    const lon = p['lon360'];
    if (typeof lon !== 'number' || lon < 0 || lon >= 360) err(where, 'lon360 must be in [0, 360)');
    const lat = p['lat'];
    if (typeof lat !== 'number' || lat < -90 || lat > 90) err(where, 'lat must be in [-90, 90]');

    const pos = p['gamePos'];
    if (!Array.isArray(pos) || pos.length !== 2 || !pos.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      err(where, 'gamePos must be [x, z]');
    }
    if (typeof p['flag'] === 'string' && !/^\/flags\/[a-z0-9-]+\.svg$/.test(p['flag'])) err(where, 'flag must look like /flags/<code>.svg');

    const arch = p['architecture'];
    if (!Array.isArray(arch) || !arch.every((a) => typeof a === 'string')) err(where, 'architecture must be a string array');

    const facts = p['facts'];
    if (!Array.isArray(facts) || facts.length < 3 || facts.length > 5 || !facts.every((f) => typeof f === 'string' && f.trim() !== '')) {
      err(where, 'facts must be 3–5 non-empty strings');
    }

    const bbox4 = (v: unknown): v is number[] => Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) && v[0]! < v[2]! && v[1]! < v[3]!;
    const scale = p['islandScale'];
    const walk = p['walkableZone'];
    const geo = p['geo'];
    if (scale !== undefined && (typeof scale !== 'number' || !(scale > 0) || scale > 1)) err(where, 'islandScale must be a number in (0, 1] (game units per metre)');
    if (walk !== undefined && !bbox4(walk)) err(where, 'walkableZone must be [lonMin, latMin, lonMax, latMax] (0–360)');
    if (geo !== undefined) {
      if (!isObject(geo) || !bbox4(geo['bbox'])) err(where, 'geo.bbox must be [lonMin, latMin, lonMax, latMax] (0–360)');
      else {
        if (scale === undefined || walk === undefined) err(where, 'geo requires islandScale and walkableZone');
        const b = geo['bbox'] as number[];
        if (bbox4(walk) && (walk[0]! < b[0]! || walk[1]! < b[1]! || walk[2]! > b[2]! || walk[3]! > b[3]!)) err(where, 'walkableZone must lie inside geo.bbox');
        if (typeof lon === 'number' && typeof lat === 'number' && (lon < b[0]! || lon > b[2]! || lat < b[1]! || lat > b[3]!)) err(where, 'lon360/lat (the anchor) must lie inside geo.bbox');
      }
    }

    const stamp = p['stamp'];
    if (!isObject(stamp)) err(where, 'stamp must be an object');
    else {
      if (!StampShapes.includes(stamp['shape'] as StampShape)) err(where, `stamp.shape must be one of ${StampShapes.join(', ')}`);
      if (typeof stamp['color'] !== 'string' || !/^#[0-9a-f]{6}$/i.test(stamp['color'])) err(where, 'stamp.color must be #rrggbb');
      if (typeof stamp['label'] !== 'string' || stamp['label'].trim() === '') err(where, 'stamp.label must be a non-empty string');
    }
  });
  return errors;
}

function parseFact(s: string): Fact {
  const needsVerification = s.startsWith(VERIFY_PREFIX);
  return { text: needsVerification ? s.slice(VERIFY_PREFIX.length).trim() : s, needsVerification };
}

/** Validate and normalise. Throws with every problem listed if the data is invalid. */
export function parsePlaces(data: unknown): Place[] {
  const errors = validatePlaces(data);
  if (errors.length) throw new Error(`places.json is invalid:\n  - ${errors.join('\n  - ')}`);
  const places = (data as { places: Array<Omit<Place, 'facts'> & { facts: string[] }> }).places;
  return places.map((p) => Object.freeze({ ...p, facts: p.facts.map(parseFact) }));
}

export const PLACES: readonly Place[] = Object.freeze(parsePlaces(raw));

const byId = new Map(PLACES.map((p) => [p.id, p]));
export function getPlace(id: string): Place {
  const p = byId.get(id);
  if (!p) throw new Error(`Unknown place id "${id}"`);
  return p;
}

/** Facts awaiting human verification, for the dev console. */
export function unverifiedFacts(): Array<{ placeId: string; text: string }> {
  return PLACES.flatMap((p) => p.facts.filter((f) => f.needsVerification).map((f) => ({ placeId: p.id, text: f.text })));
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
