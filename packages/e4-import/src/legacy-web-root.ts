/** Editor authoring section. Only Editor-written files carry it, and its payload starts with "BWEB". */
const WEB_AUTHORING_SECTION = 241;
const WEB_AUTHORING_MAGIC = [0x42, 0x57, 0x45, 0x42] as const;
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;
/** Column-major (x, y, z) -> (x, -z, y): Editor +Y-up document to BOMC +Z-up file. */
const Y_UP_TO_Z_UP = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1] as const;

type SectionSource = {
	has(type: number): boolean;
	load(type: number, required?: boolean): Promise<Uint8Array | undefined>;
	release(type: number): void;
};

/**
 * Editor files saved before SIB-BOMC-UP-AXIS-001 declare +Z up but hold +Y-up data under an identity root.
 * Rotates that root row in place; every other file is left untouched. Returns whether it rotated.
 */
export async function uprightLegacyWebRoot(
	container: SectionSource, transforms: Float64Array, instances: ReadonlyArray<{ transform: number }>, rootNode: number
): Promise<boolean> {
	const root = instances[rootNode];
	if (!root || !container.has(WEB_AUTHORING_SECTION)) return false;
	const start = root.transform * 16;
	if (start + 16 > transforms.length || !IDENTITY.every((value, index) => transforms[start + index] === value)) return false;
	if (instances.some((row, index) => index !== rootNode && row.transform === root.transform)) return false;
	let isWebAuthoring = false;
	try {
		const section = await container.load(WEB_AUTHORING_SECTION, false);
		isWebAuthoring = section !== undefined && WEB_AUTHORING_MAGIC.every((value, index) => section[index] === value);
	} catch {
		// These readers never needed section 241: an unreadable one must not stop the file from opening.
	} finally {
		container.release(WEB_AUTHORING_SECTION);
	}
	if (isWebAuthoring) transforms.set(Y_UP_TO_Z_UP, start);
	return isWebAuthoring;
}
