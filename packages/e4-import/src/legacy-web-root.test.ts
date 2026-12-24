import { describe, expect, test } from 'bun:test';
import { BomcLoader } from './bomc-loader';
import { uprightLegacyWebRoot } from './legacy-web-root';

// Written by the Editor at 26d5f62, before the fix: a box 2 m wide (X), 1 m tall (Y) and 0.5 m deep (Z).
const LEGACY_BOX = 'Qk9NQw0KGgoBAAIABAMCAREAAAAOAAAAIAAAAAAAAAABAAEAcAEAACYAAABeAAAAAQAAAAt2Eb4CAAEAmAEAAI0AAACvAQAACwAAAFpLIN0FAAAAKAIAADUAAAA1AAAAAQAAAJNGFYIGAAEAYAIAAB0AAABUAAAABgAAAJNF8DAHAAEAgAIAAC8AAAD8AAAAAQAAALoy94kIAAEAsAIAADcAAABQAAAAAQAAALig/QYJAAEA6AIAACIAAACcAAAABgAAAA/RvDkLAAAAEAMAAAsAAAALAAAAAQAAAJNBHuwMAAAAIAMAABYAAAAWAAAAAQAAANwMIZINAAEAOAMAABoAAABsAAAAAQAAAPpT8QEOAAAAWAMAADwAAAA8AAAADAAAAEiwZ/QRAAAAmAMAABgAAAAYAAAAAQAAAKUF35cUAAEAsAMAABIAAABMAAAAAQAAAA86xNLxAAAAyAMAADIAAAAyAAAAAQAAAJQw5rF4nGNkZGRlIAwcINQHewj9AEozMDACMRuUhmEQ4AHi/wwAeVwDrAAAeJyF0M0JAkEMhuH1KN4sQxDWv8tgFXYw7GYxh0lkJiPbgK3Yiq1Yht+ehUnghUCeU1Zd121QWRbMFl3RiF7ojT7oi9YwO3RDi6fZci2ssn9oYeMnTTxbzRT+L2HEUbCqhKxqLalDTSQWUmRpuCkOFHoPHDxw9MDJA2cPXBqApVgUIOcrico99D+zlpnGAAAAAQEAAAEAAAAACAAAAAAAAAAGAAAAAAAAAAwAAAAAAAAA/AAAAAAAAABQAAAAAAAAAAAAAAAAAAB4nGMEAjYGBgZ0jAn+4wAgE4BmgAELGAAA5VcYTQAAAHicY2RkYOBgYGA4AMRUBg74xT/YY5fGJQ4DD2DyaOaji8PMgYujmf/AHgAauAsDAHicY2RgYJAAYhUkmo2RkZGDiYmJl4mDkRWGWTnYgOIszCAZZhaQHCcXSAZBsnIwMrEBAEA5AZIAeJxjZGZgYGNgYJgAxNjBh/04xO3xq0OXJ1U/AwMAtxkJNQAAAAAAAAEBAQABAAAAAQEAAAAAAAABAQEBAQEAAAEAAAAJAf8AAP//AQD/AAB4nGNkZGAAIoYEIIaAD/ZwJlZAvjwA9GAD8QAAAAAAAAEBAAAMAAAAGAAAAP///////////////wAAAAAAAAAAAAAAAAABAAMABAECAQUCAwIGAwcEBQQHBQYGBwAAAAAGAAAABgAAAAAAAAAAAAAAAAAAAAAAAAB4nGNkYGSgFDCCAJAGAAEAAAgAAAAAAABCV0VCAQABAAEAAAAAAAAAAAAAAAIAAAAAAQAAAAEAAAAGAAAAAQAAAAEKAwQFBgcICQ==';
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const UPRIGHT = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
const BWEB = new Uint8Array([0x42, 0x57, 0x45, 0x42, 1]);

function source(section: Uint8Array | Error | null) {
	const released: number[] = [];
	return {
		released,
		has: (type: number) => type === 241 && section !== null,
		load: async () => { if (section instanceof Error) throw section; return section ?? undefined; },
		release: (type: number) => { released.push(type); }
	};
}

describe('Editor files saved before the up-axis fix', () => {
	test('a legacy Editor file stands upright', async () => {
		const bytes = Uint8Array.from(Buffer.from(LEGACY_BOX, 'base64'));
		const loaded = await new BomcLoader().load(bytes.buffer as ArrayBuffer, '', { prepareSolid: false });
		expect(loaded.bounds.min).toMatchObject({ x: 0, y: 0, z: 0 });
		expect(loaded.bounds.max).toMatchObject({ x: 2, y: 1, z: 0.5 });
	});

	test('rotates only the root row of a legacy Editor file', async () => {
		const transforms = new Float64Array([...IDENTITY, ...IDENTITY]);
		const container = source(BWEB);
		expect(await uprightLegacyWebRoot(container, transforms, [{ transform: 0 }, { transform: 1 }], 0)).toBe(true);
		expect([...transforms]).toEqual([...UPRIGHT, ...IDENTITY]);
		expect(container.released).toEqual([241]);
	});

	test.each([
		['a SketchUp or Builder file without section 241', null, IDENTITY, [{ transform: 0 }]],
		['a section 241 that is not Editor authoring data', new Uint8Array([1, 2, 3, 4]), IDENTITY, [{ transform: 0 }]],
		['an unreadable section 241', new Error('checksum mismatch'), IDENTITY, [{ transform: 0 }]],
		['a new Editor file that is already upright', BWEB, UPRIGHT, [{ transform: 0 }]],
		['a root row shared with another instance', BWEB, IDENTITY, [{ transform: 0 }, { transform: 0 }]]
	] as Array<[string, Uint8Array | Error | null, number[], Array<{ transform: number }>]>)('leaves %s unchanged', async (_name, section, root, instances) => {
		const transforms = new Float64Array(root);
		expect(await uprightLegacyWebRoot(source(section), transforms, instances, 0)).toBe(false);
		expect([...transforms]).toEqual(root);
	});
});
