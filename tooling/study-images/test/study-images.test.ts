import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { patchSdk } from '../src/sdk-patch';
import { AMBIENT, CONDITIONS, FILL, KEY, lightDirections, parseKey, parseShot, type Shot } from '../src/shot';

const shot: Shot = { position: [10, 5, 10], target: [0, 0, 0], up: [0, 1, 0], fovY: 35, near: 0.1, far: 100 };
const header = 'building,shotCode,familyId,condition';
const building = (name: string, family: string) => CONDITIONS.map((condition, index) => `${name},${name}-${'ABCDEF'[index]},${family},${condition}`);

test('light comes from the viewer side, follows the viewpoint and cannot overexpose', () => {
	const { key, fill } = lightDirections(shot);
	for (const light of [key, fill]) {
		expect(Math.hypot(...light)).toBeCloseTo(1, 10);
		expect(light[0] * 10 + light[1] * 5 + light[2] * 10).toBeGreaterThan(0);
	}
	expect(key[1]).toBeGreaterThan(0);
	expect(AMBIENT + KEY + FILL).toBeLessThanOrEqual(1);
	expect(lightDirections({ ...shot, position: [-10, 5, 10] }).key).not.toEqual(key);
});

test('a broken viewpoint is refused', () => {
	expect(parseShot(shot)).toBe(shot);
	expect(() => parseShot({ ...shot, position: [1, NaN, 0] })).toThrow();
	expect(() => parseShot({ ...shot, target: shot.position })).toThrow();
	expect(() => parseShot({ ...shot, far: 0.01 })).toThrow();
});

test('the key must hold every condition once per building', () => {
	const good = [header, ...building('B1', 'X1'), ...building('B2', 'X2')];
	expect(parseKey(good.join('\r\n'))).toHaveLength(12);
	expect(() => parseKey(good.slice(0, -1).join('\n'))).toThrow('each condition once');
	expect(() => parseKey([...good.slice(0, -1), good[1]].join('\n'))).toThrow('repeats a code');
	expect(() => parseKey(good.join('\n').replace('B1-A,X1', 'B1-A,X9'))).toThrow('mixes models');
});

test('the SDK patch fits the installed xeokit and refuses another one', () => {
	const require = createRequire(join(import.meta.dir, '../../xkt-baselines/package.json'));
	const sdk = readFileSync(join(require.resolve('@xeokit/xeokit-sdk/package.json'), '../dist/xeokit-sdk.es.js'), 'utf8');
	expect(patchSdk(sdk)).not.toBe(sdk);
	expect(() => patchSdk('')).toThrow('xeokit SDK changed');
});
