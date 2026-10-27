import type { F3AResearchDataset, PlanPoint } from './room-truth-contract';

/** Designed examples only: never sampled from SKP or scored as real detector accuracy. */
const rect = (x: number, z: number, width: number, height: number): PlanPoint[] => [
  { x, z }, { x: x + width, z }, { x: x + width, z: z + height }, { x, z: z + height }
];
const evidence = (id: string, rationale: string) => [{ sourceIds: [id], rationale }];
const room = (id: string, levelId: string, boundary: PlanPoint[], holes: PlanPoint[][] = []) => ({
  id, levelId, boundary, holes, status: 'confirmed' as const, ambiguityReasons: [],
  evidence: evidence('synthetic-face-' + id, 'Manually designed room footprint')
});
const opening = (id: string, levelId: string, kind: 'door' | 'window',
  relation: 'interior' | 'exterior', connectsRoomIds: string[], x: number, y: number, z: number) => ({
  id, levelId, kind, relation, connectsRoomIds, status: 'confirmed' as const, ambiguityReasons: [],
  bounds: { min: { x, y, z }, max: { x: x + 1, y: y + 2, z } },
  evidence: evidence('synthetic-face-' + id, 'Manually designed opening occurrence')
});
const observation = (candidateId: string, levelId: string, label: 'TP' | 'FP' | 'ambiguous' | 'ignored',
  truthId: string | null, rationale: string) => ({ candidateId, levelId, label, truthId, rationale });

export const F3A_SYNTHETIC_DATASET: F3AResearchDataset = {
  schema: 'sibambo-rooms-research-truth-v1',
  detectorSourceSha: '33185ca80ede186f8a7a0298dde07bd5e3cf5d7a',
  units: 'meters', verticalAxis: 'y', release: 'synthetic-research-only',
  splits: {
    development: ['level-overlap', 'no-room-negative', 'wall-near-closed'],
    holdout: ['courtyard-inner-ring']
  },
  fixtures: [
    {
      id: 'level-overlap', modelId: 'synthetic-level-overlap', artifactSha256: null,
      provenance: 'synthetic-design', observationOrigin: 'synthetic-simulation',
      relatedFailureIds: ['F3A-01', 'F3A-05'],
      levels: [
        { id: 'level-0', elevationM: 0, floorBoundaries: [rect(0, 0, 5, 4)] },
        { id: 'level-1', elevationM: 3, floorBoundaries: [rect(0, 0, 5, 4)] }
      ],
      rooms: [room('lower-room', 'level-0', rect(0, 0, 5, 4)), room('upper-room', 'level-1', rect(0, 0, 5, 4))],
      openings: [
        opening('entry-door', 'level-0', 'door', 'exterior', ['lower-room'], 0, 0, 1),
        opening('upper-window', 'level-1', 'window', 'exterior', ['upper-room'], 2, 4, 0)
      ],
      observations: {
        rooms: [
          observation('lower-candidate', 'level-0', 'TP', 'lower-room', 'Correct floor and level match'),
          observation('phantom-upper-at-lower', 'level-0', 'FP', null, 'Duplicate footprint at wrong storey')
        ],
        openings: [observation('entry-candidate', 'level-0', 'TP', 'entry-door', 'Synthetic typed exterior door')]
      },
      expectedMisses: { roomIds: ['upper-room'], openingIds: ['upper-window'] }
    },
    {
      id: 'courtyard-inner-ring', modelId: 'synthetic-courtyard-inner-ring', artifactSha256: null,
      provenance: 'synthetic-design', observationOrigin: 'synthetic-simulation',
      relatedFailureIds: ['F3A-04', 'F3A-06', 'F3A-08'],
      levels: [{ id: 'level-0', elevationM: 0, floorBoundaries: [rect(0, 0, 10, 10)] }],
      rooms: [
        room('ring-room', 'level-0', rect(0, 0, 10, 10), [rect(3, 3, 4, 4)]),
        { id: 'disputed-alcove', levelId: 'level-0', boundary: rect(10, 3, 2, 2), holes: [],
          status: 'ambiguous', ambiguityReasons: ['insufficient wall evidence'],
          evidence: evidence('synthetic-ambiguous-alcove', 'Boundary intentionally remains disputed') }
      ],
      openings: [{
        id: 'generic-opening', levelId: 'level-0', kind: 'opening', relation: 'unknown',
        connectsRoomIds: [], status: 'ambiguous', ambiguityReasons: ['no source role or adjoining side'],
        bounds: { min: { x: 0, y: 0.3, z: 3 }, max: { x: 1, y: 2, z: 3 } },
        evidence: evidence('synthetic-generic-opening', 'Generic aperture cannot safely become door/window')
      }],
      observations: {
        rooms: [
          observation('void-as-room', 'level-0', 'FP', null, 'Inner ring incorrectly promoted as room'),
          observation('alcove-review', 'level-0', 'ambiguous', null, 'Undecided alcove is neither TP nor FP')
        ],
        openings: [observation('untyped-aperture', 'level-0', 'ambiguous', null, 'No forced semantic role')]
      },
      expectedMisses: { roomIds: ['ring-room'], openingIds: [] }
    },
    {
      id: 'wall-near-closed', modelId: 'synthetic-wall-near-closed', artifactSha256: null,
      provenance: 'synthetic-design', observationOrigin: 'synthetic-simulation',
      relatedFailureIds: ['F3A-02', 'F3A-03', 'F3A-07'],
      levels: [{ id: 'level-0', elevationM: 0, floorBoundaries: [] }],
      rooms: [room('wall-enclosure', 'level-0', rect(0, 0, 4, 3)), room('neighbor-room', 'level-0', rect(4, 0, 4, 3))],
      openings: [opening('interior-door', 'level-0', 'door', 'interior',
        ['wall-enclosure', 'neighbor-room'], 1, 0, 0)],
      observations: {
        rooms: [
          observation('wall-candidate', 'level-0', 'TP', 'wall-enclosure', 'Synthetic correctly closed wall loop'),
          observation('gap-phantom', 'level-0', 'FP', null, 'Nearly closed gap leads to spurious enclosure')
        ],
        openings: [observation('door-candidate', 'level-0', 'TP', 'interior-door', 'Synthetic complete opening occurrence')]
      },
      expectedMisses: { roomIds: ['neighbor-room'], openingIds: [] }
    },
    {
      id: 'no-room-negative', modelId: 'synthetic-no-room-negative', artifactSha256: null,
      provenance: 'synthetic-design', observationOrigin: 'synthetic-simulation',
      relatedFailureIds: ['F3A-02', 'F3A-06'],
      levels: [{ id: 'level-0', elevationM: 0, floorBoundaries: [] }],
      rooms: [], openings: [],
      observations: {
        rooms: [observation('furniture-outline', 'level-0', 'FP', null, 'Non-structural faces grouped as room')],
        openings: [observation('glass-like-face', 'level-0', 'FP', null, 'Generic glass surface mistaken for opening')]
      },
      expectedMisses: { roomIds: [], openingIds: [] }
    }
  ]
};
