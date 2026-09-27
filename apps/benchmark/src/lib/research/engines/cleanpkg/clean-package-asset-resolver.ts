/** Tracks archive assets during import; the viewport creates and owns GPU textures separately. */
export class CleanPackageAssetResolver {
	private readonly assets = new Map<string, Uint8Array>();
	registerAsset(path: string, bytes: Uint8Array) { this.assets.set(path.replaceAll('\\', '/'), bytes); }
	getStats() { return { uniqueAssetCount: this.assets.size, byteLength: [...this.assets.values()].reduce((sum, bytes) => sum + bytes.byteLength, 0) }; }
}
