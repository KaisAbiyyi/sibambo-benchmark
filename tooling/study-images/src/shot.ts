/** One study viewpoint in glTF axes (metres, Y up). `fovY` is the vertical field of view in degrees. */
export type Shot = { position: Vec3; target: Vec3; up: Vec3; fovY: number; near: number; far: number };
export type Vec3 = [number, number, number];

export const WIDTH = 1920;
export const HEIGHT = 1080;
/** Canvas pixels per image pixel on each axis. The browser averages them down, so every format gets the same smoothing. */
export const SUPERSAMPLE = 2;
export const BACKGROUND = [0.93, 0.94, 0.95] as const;

/** Light amounts are linear and sum to at most 1, so no surface is brighter than its own colour. */
export const AMBIENT = 0.5;
export const KEY = 0.38;
export const FILL = 0.12;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const length = Math.hypot(...a); if (!(length > 0)) throw new Error('Degenerate shot direction.'); return [a[0] / length, a[1] / length, a[2] / length]; };

/** World directions towards the two lights. They depend only on the viewpoint, never on the format. */
export function lightDirections(shot: Shot): { key: Vec3; fill: Vec3 } {
	const back = unit(sub(shot.position, shot.target));
	const right = unit(cross(shot.up, back));
	const up = cross(back, right);
	const mix = (r: number, u: number, b: number) => unit([0, 1, 2].map((i) => right[i] * r + up[i] * u + back[i] * b) as Vec3);
	return { key: mix(0.55, 0.85, 0.5), fill: mix(-0.8, 0.2, 0.55) };
}

export function parseShot(value: unknown): Shot {
	const shot = value as Shot;
	for (const key of ['position', 'target', 'up'] as const) {
		if (!Array.isArray(shot?.[key]) || shot[key].length !== 3 || !shot[key].every(Number.isFinite)) throw new Error(`Shot needs three finite numbers in "${key}".`);
	}
	if (!(shot.fovY > 1 && shot.fovY < 150)) throw new Error('Shot fovY must be between 1 and 150 degrees.');
	if (!(shot.near > 0 && shot.far > shot.near)) throw new Error('Shot needs 0 < near < far.');
	lightDirections(shot);
	return shot;
}

export const CONDITIONS = ['glb-standard', 'glb-meshopt', 'glb-draco', 'xkt', 'bomc-exact', 'bomc-visual'] as const;
export type Condition = (typeof CONDITIONS)[number];
export type KeyRow = { building: string; code: string; family: string; condition: Condition };

/** Reads the blinding key and refuses one that is not a complete, unambiguous design. */
export function parseKey(csv: string): KeyRow[] {
	const [header, ...lines] = csv.trim().split(/\r?\n/).map((line) => line.split(',').map((cell) => cell.replace(/^"|"$/g, '')));
	const column = (name: string) => { const index = header.indexOf(name); if (index < 0) throw new Error(`Blinding key has no column "${name}".`); return index; };
	const [building, code, family, condition] = ['building', 'shotCode', 'familyId', 'condition'].map(column);
	const rows = lines.map((cells) => ({ building: cells[building], code: cells[code], family: cells[family], condition: cells[condition] as Condition }));
	if (new Set(rows.map((row) => row.code)).size !== rows.length) throw new Error('Blinding key repeats a code.');
	for (const row of rows) if (!/^B\d+-[A-Z]$/.test(row.code) || !row.code.startsWith(`${row.building}-`)) throw new Error('Blinding key has a malformed code.');
	for (const name of new Set(rows.map((row) => row.building))) {
		const group = rows.filter((row) => row.building === name);
		if (new Set(group.map((row) => row.family)).size !== 1) throw new Error(`${name} mixes models.`);
		if ([...group.map((row) => row.condition)].sort().join() !== [...CONDITIONS].sort().join()) throw new Error(`${name} does not hold each condition once.`);
	}
	return rows;
}
