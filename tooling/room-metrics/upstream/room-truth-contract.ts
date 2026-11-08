/**
 * SIB-F3A research-only annotation contract.
 *
 * Intentionally separate from room-ground-truth-v1 (the live Rooms evaluator).
 * Synthetic observations are labels for designed examples, NOT detector output.
 * No private SKP data, browser state, or geometry-file serialization lives here.
 */
export const F3A_BASE_SHA = '33185ca80ede186f8a7a0298dde07bd5e3cf5d7a';
export const F3A_LIMITS = {
  maxFixtures: 128, maxLevels: 32, maxRooms: 256, maxOpenings: 512,
  maxObservations: 1024, maxRings: 32, maxPoints: 64,
  maxCoordinateM: 100000, maxText: 512
} as const;

export type PlanPoint = { x: number; z: number };
export type SpatialPoint = { x: number; y: number; z: number };
export type EvidenceRef = { sourceIds: string[]; rationale: string };
export type RoomAnnotation = {
  id: string; levelId: string; boundary: PlanPoint[]; holes: PlanPoint[][];
  status: 'confirmed' | 'ambiguous' | 'excluded';
  ambiguityReasons: string[]; evidence: EvidenceRef[];
};
export type OpeningAnnotation = {
  id: string; levelId: string; kind: 'door' | 'window' | 'opening';
  relation: 'interior' | 'exterior' | 'unknown';
  connectsRoomIds: string[]; bounds: { min: SpatialPoint; max: SpatialPoint };
  status: 'confirmed' | 'ambiguous' | 'excluded';
  ambiguityReasons: string[]; evidence: EvidenceRef[];
};
export type Observation = {
  candidateId: string; levelId: string; truthId: string | null;
  label: 'TP' | 'FP' | 'ambiguous' | 'ignored';
  rationale: string;
};
export type ResearchFixture = {
  id: string; modelId: string; artifactSha256: null;
  provenance: 'synthetic-design'; observationOrigin: 'synthetic-simulation';
  relatedFailureIds: string[];
  levels: Array<{ id: string; elevationM: number; floorBoundaries: PlanPoint[][] }>;
  rooms: RoomAnnotation[]; openings: OpeningAnnotation[];
  observations: { rooms: Observation[]; openings: Observation[] };
  expectedMisses: { roomIds: string[]; openingIds: string[] };
};
export type F3AResearchDataset = {
  schema: 'sibambo-rooms-research-truth-v1';
  detectorSourceSha: string; units: 'meters'; verticalAxis: 'y';
  release: 'synthetic-research-only';
  splits: { development: string[]; holdout: string[] };
  fixtures: ResearchFixture[];
};

function fail(message: string): never { throw new Error('F3A contract: ' + message); }
function record(value: unknown, context: string, keys: readonly string[]): Record<string, any> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(context + ' must be an object');
  const data = value as Record<string, any>;
  for (const key of Object.keys(data)) if (!keys.includes(key)) fail(context + ' unexpected property ' + key);
  return data;
}
function items(value: unknown, context: string, maximum: number): any[] {
  if (!Array.isArray(value) || value.length > maximum) fail(context + ' must be an array within limit ' + maximum);
  return value;
}
function id(value: unknown, context: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(value)) fail(context + ' invalid ID');
  return value;
}
function text(value: unknown, context: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > F3A_LIMITS.maxText) fail(context + ' invalid text');
}
function number(value: unknown, context: string) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > F3A_LIMITS.maxCoordinateM)
    fail(context + ' invalid metric coordinate');
}
function unique(values: string[], context: string) {
  if (new Set(values).size !== values.length) fail(context + ' duplicate IDs');
}
function sortedIds(value: unknown, context: string): string[] {
  const result = items(value, context, F3A_LIMITS.maxObservations).map((v) => id(v, context));
  unique(result, context);
  if (result.join('\0') !== [...result].sort().join('\0')) fail(context + ' must be sorted');
  return result;
}
function planarPoint(value: unknown, context: string) {
  const point = record(value, context, ['x', 'z']);
  number(point.x, context + '.x'); number(point.z, context + '.z');
}
function spatialPoint(value: unknown, context: string) {
  const point = record(value, context, ['x', 'y', 'z']);
  number(point.x, context + '.x'); number(point.y, context + '.y'); number(point.z, context + '.z');
}
function area(points: PlanPoint[]): number {
  return Math.abs(points.reduce((sum, current, i) => {
    const next = points[(i + 1) % points.length];
    return sum + current.x * next.z - next.x * current.z;
  }, 0)) / 2;
}
function ring(value: unknown, context: string) {
  const points = items(value, context, F3A_LIMITS.maxPoints);
  if (points.length < 3) fail(context + ' requires at least 3 points');
  points.forEach((v, i) => planarPoint(v, context + '[' + i + ']'));
  const seen = new Set(points.map((p: PlanPoint) => p.x + ':' + p.z));
  if (seen.size !== points.length || area(points) <= 1e-9) fail(context + ' must have distinct points and nonzero area');
  // Reject bow-tie/crossed rings, including non-adjacent collinear overlaps.
  const cross = (a: PlanPoint, b: PlanPoint, c: PlanPoint) =>
    (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  const on = (a: PlanPoint, b: PlanPoint, p: PlanPoint) =>
    Math.abs(cross(a, b, p)) < 1e-9 &&
    p.x >= Math.min(a.x, b.x) - 1e-9 && p.x <= Math.max(a.x, b.x) + 1e-9 &&
    p.z >= Math.min(a.z, b.z) - 1e-9 && p.z <= Math.max(a.z, b.z) + 1e-9;
  const intersects = (a: PlanPoint, b: PlanPoint, c: PlanPoint, d: PlanPoint) => {
    const abC = cross(a, b, c), abD = cross(a, b, d), cdA = cross(c, d, a), cdB = cross(c, d, b);
    if (on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b)) return true;
    return ((abC > 0) !== (abD > 0)) && ((cdA > 0) !== (cdB > 0));
  };
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
    if (intersects(points[i], points[(i + 1) % points.length], points[j], points[(j + 1) % points.length]))
      fail(context + ' self-intersecting ring');
  }
}

function direction(a: PlanPoint, b: PlanPoint, p: PlanPoint) {
  return (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
}
function onEdge(a: PlanPoint, b: PlanPoint, p: PlanPoint) {
  return Math.abs(direction(a, b, p)) < 1e-9 &&
    p.x >= Math.min(a.x, b.x) - 1e-9 && p.x <= Math.max(a.x, b.x) + 1e-9 &&
    p.z >= Math.min(a.z, b.z) - 1e-9 && p.z <= Math.max(a.z, b.z) + 1e-9;
}
function touchingEdges(a: PlanPoint, b: PlanPoint, c: PlanPoint, d: PlanPoint) {
  const abC = direction(a, b, c), abD = direction(a, b, d);
  const cdA = direction(c, d, a), cdB = direction(c, d, b);
  if (onEdge(a, b, c) || onEdge(a, b, d) || onEdge(c, d, a) || onEdge(c, d, b)) return true;
  return ((abC > 0) !== (abD > 0)) && ((cdA > 0) !== (cdB > 0));
}
function insidePolygon(p: PlanPoint, boundary: PlanPoint[]) {
  let inside = false;
  for (let i = 0, j = boundary.length - 1; i < boundary.length; j = i++) {
    const a = boundary[i], b = boundary[j];
    if (onEdge(a, b, p)) return false;
    if ((a.z > p.z) !== (b.z > p.z) &&
        p.x < (b.x - a.x) * (p.z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}
function ringsTouch(left: PlanPoint[], right: PlanPoint[]) {
  for (let i = 0; i < left.length; i++) for (let j = 0; j < right.length; j++) {
    if (touchingEdges(left[i], left[(i + 1) % left.length],
      right[j], right[(j + 1) % right.length])) return true;
  }
  return false;
}
function checkRoomHoles(boundary: PlanPoint[], holes: PlanPoint[][]) {
  for (const [index, hole] of holes.entries()) {
    if (hole.some((point) => !insidePolygon(point, boundary)) || ringsTouch(boundary, hole))
      fail('room hole must lie strictly within room boundary without crossing');
    for (const previous of holes.slice(0, index)) {
      if (ringsTouch(previous, hole) ||
          insidePolygon(hole[0], previous) || insidePolygon(previous[0], hole))
        fail('room holes may not overlap or contain one another');
    }
  }
}

function evidence(value: unknown, context: string) {
  const rows = items(value, context, 16);
  if (!rows.length) fail(context + ' requires evidence');
  rows.forEach((v, i) => {
    const e = record(v, context + '[' + i + ']', ['sourceIds', 'rationale']);
    const ids = items(e.sourceIds, context + '.sourceIds', 64).map((v) => id(v, context + '.sourceIds'));
    if (!ids.length) fail(context + ' requires source identifiers');
    unique(ids, context + '.sourceIds');
    text(e.rationale, context + '.rationale');
  });
}
function annotation(value: unknown, context: string, levelIds: Set<string>) {
  const v = record(value, context, ['id', 'levelId', 'boundary', 'holes', 'status', 'ambiguityReasons', 'evidence',
    'kind', 'relation', 'connectsRoomIds', 'bounds']);
  id(v.id, context + '.id');
  if (!levelIds.has(v.levelId)) fail(context + ' missing level');
  if (!['confirmed', 'ambiguous', 'excluded'].includes(v.status)) fail(context + ' invalid status');
  const reasons = items(v.ambiguityReasons, context + '.ambiguityReasons', 16);
  reasons.forEach((reason) => text(reason, context + '.ambiguityReasons'));
  if (v.status !== 'confirmed' && !reasons.length) fail(context + ' non-confirmed annotation requires reasons');
  evidence(v.evidence, context + '.evidence');
  return v;
}
function observations(value: unknown, context: string, truth: Map<string, { levelId: string; status: string }>, levels: Set<string>) {
  const rows = items(value, context, F3A_LIMITS.maxObservations);
  const candidateIds: string[] = [], matchedIds: string[] = [];
  rows.forEach((value, index) => {
    const v = record(value, context + '[' + index + ']', ['candidateId', 'levelId', 'truthId', 'label', 'rationale']);
    candidateIds.push(id(v.candidateId, context + '.candidateId'));
    if (!levels.has(id(v.levelId, context + '.levelId'))) fail(context + ' unknown level');
    text(v.rationale, context + '.rationale');
    if (!['TP', 'FP', 'ambiguous', 'ignored'].includes(v.label)) fail(context + ' invalid observation label');
    if (v.label === 'TP') {
      const target = truth.get(id(v.truthId, context + '.truthId'));
      if (!target || target.status !== 'confirmed' || target.levelId !== v.levelId) fail(context + ' TP must bind confirmed same-level truth');
      matchedIds.push(v.truthId);
    } else if (v.truthId !== null) fail(context + ' non-TP candidate cannot bind truth');
  });
  unique(candidateIds, context + ' candidates');
  unique(matchedIds, context + ' truth matches');
  return new Set(matchedIds);
}
function validateFixture(value: unknown) {
  const f = record(value, 'fixture', ['id', 'modelId', 'artifactSha256', 'provenance', 'observationOrigin',
    'relatedFailureIds', 'levels', 'rooms', 'openings', 'observations', 'expectedMisses']);
  id(f.id, 'fixture.id'); id(f.modelId, 'fixture.modelId');
  if (!f.modelId.startsWith('synthetic-') || f.artifactSha256 !== null ||
      f.provenance !== 'synthetic-design' || f.observationOrigin !== 'synthetic-simulation')
    fail('fixtures must be explicitly synthetic, with no real artifact identity');
  const failures = sortedIds(f.relatedFailureIds, 'relatedFailureIds');
  if (!failures.length || failures.some((value) => !/^F3A-[0-9]{2}$/.test(value))) fail('fixture requires failure taxonomy references');
  const levels = items(f.levels, 'levels', F3A_LIMITS.maxLevels);
  const levelIds = levels.map((value, i) => {
    const level = record(value, 'level[' + i + ']', ['id', 'elevationM', 'floorBoundaries']);
    number(level.elevationM, 'level.elevationM');
    items(level.floorBoundaries, 'level.floorBoundaries', F3A_LIMITS.maxRings).forEach((b, i) => ring(b, 'level.floorBoundaries[' + i + ']'));
    return id(level.id, 'level.id');
  });
  unique(levelIds, 'levels');
  const levelSet = new Set(levelIds);
  const rooms = items(f.rooms, 'rooms', F3A_LIMITS.maxRooms);
  const roomIds = new Map<string, { levelId: string; status: string }>();
  for (const item of rooms) {
    const r = annotation(item, 'room', levelSet);
    if (roomIds.has(r.id)) fail('duplicate room ID');
    ring(r.boundary, 'room.boundary');
    items(r.holes, 'room.holes', F3A_LIMITS.maxRings).forEach((hole, i) => ring(hole, 'room.holes[' + i + ']'));
    checkRoomHoles(r.boundary, r.holes);
    roomIds.set(r.id, { levelId: r.levelId, status: r.status });
  }
  const openings = items(f.openings, 'openings', F3A_LIMITS.maxOpenings);
  const openingIds = new Map<string, { levelId: string; status: string }>();
  for (const item of openings) {
    const o = annotation(item, 'opening', levelSet);
    if (openingIds.has(o.id) || roomIds.has(o.id)) fail('duplicate truth ID');
    if (!['door', 'window', 'opening'].includes(o.kind) || !['interior', 'exterior', 'unknown'].includes(o.relation))
      fail('opening kind or relation invalid');
    const bounds = record(o.bounds, 'opening.bounds', ['min', 'max']);
    spatialPoint(bounds.min, 'opening.bounds.min'); spatialPoint(bounds.max, 'opening.bounds.max');
    if (bounds.min.y >= bounds.max.y || bounds.min.x > bounds.max.x || bounds.min.z > bounds.max.z ||
        (bounds.min.x === bounds.max.x && bounds.min.z === bounds.max.z)) fail('opening bounds invalid');
    const connected = items(o.connectsRoomIds, 'opening.connectsRoomIds', 2).map((v) => id(v, 'connectedRoom'));
    unique(connected, 'connectedRoom');
    for (const roomId of connected) {
      const room = roomIds.get(roomId);
      if (!room || room.levelId !== o.levelId) fail('opening connection missing or cross-level');
    }
    if (o.status === 'confirmed' &&
        (o.relation === 'unknown' || o.kind === 'opening' ||
         connected.length !== (o.relation === 'interior' ? 2 : 1) ||
         connected.some((r) => roomIds.get(r)?.status !== 'confirmed')))
      fail('confirmed opening requires typed interior/exterior and confirmed room connections');
    openingIds.set(o.id, { levelId: o.levelId, status: o.status });
  }
  const obs = record(f.observations, 'observations', ['rooms', 'openings']);
  const roomMatched = observations(obs.rooms, 'room observations', roomIds, levelSet);
  const openingMatched = observations(obs.openings, 'opening observations', openingIds, levelSet);
  const misses = record(f.expectedMisses, 'expectedMisses', ['roomIds', 'openingIds']);
  const checkMisses = (truth: Map<string, { status: string }>, matched: Set<string>, value: unknown, label: string) => {
    const expected = [...truth].filter(([id, a]) => a.status === 'confirmed' && !matched.has(id)).map(([id]) => id).sort();
    if (JSON.stringify(sortedIds(value, label)) !== JSON.stringify(expected))
      fail(label + ' must exactly equal unmatched confirmed truth; ambiguous/excluded are not FN');
  };
  checkMisses(roomIds, roomMatched, misses.roomIds, 'expectedMisses.roomIds');
  checkMisses(openingIds, openingMatched, misses.openingIds, 'expectedMisses.openingIds');
}
export function validateF3AResearchDataset(value: unknown): F3AResearchDataset {
  const data = record(value, 'dataset', ['schema', 'detectorSourceSha', 'units', 'verticalAxis', 'release', 'splits', 'fixtures']);
  if (data.schema !== 'sibambo-rooms-research-truth-v1' ||
      typeof data.detectorSourceSha !== 'string' || !/^[0-9a-f]{40}$/.test(data.detectorSourceSha) ||
      data.units !== 'meters' || data.verticalAxis !== 'y' || data.release !== 'synthetic-research-only')
    fail('invalid version, source pin or coordinate system');
  if (data.detectorSourceSha !== F3A_BASE_SHA) fail('detector source SHA changed without a new reviewed snapshot');
  const fixtureIds: string[] = [];
  items(data.fixtures, 'fixtures', F3A_LIMITS.maxFixtures).forEach((fixture) => {
    validateFixture(fixture); fixtureIds.push(fixture.id);
  });
  if (!fixtureIds.length) fail('dataset requires fixtures');
  unique(fixtureIds, 'fixtures');
  const splits = record(data.splits, 'splits', ['development', 'holdout']);
  const dev = sortedIds(splits.development, 'development split');
  const hold = sortedIds(splits.holdout, 'holdout split');
  if (!dev.length || !hold.length) fail('both development and holdout splits must be nonempty');
  const all = [...dev, ...hold];
  unique(all, 'split fixture IDs');
  if (JSON.stringify(all.sort()) !== JSON.stringify([...fixtureIds].sort())) fail('splits must cover every fixture exactly once');
  return value as F3AResearchDataset;
}
