import type { Page } from '@playwright/test';

export type SemanticWorkerResult = {
	sourceFileName: string | null;
	modelName: string | null;
	counts: { materials?: number; textures?: number } | null;
	sourceFileBytes: number | null;
	texturePayloadBytes: number | null;
	semanticMaterials: {
		sectionVersion: number; activeCount: number; verifiedCount: number; generatedAssetCount: number;
		generatedPngBytes: number; materialProofs: Array<{ materialIndex: number; textureIndex: number; mode: number; assetPath: string; expectedRgbaSha256: string; actualRgbaSha256: string }>;
	} | null;
	textureMetrics: Array<{ materialIndex: number; textureAsset: string | null; textureWidthM: number; textureHeightM: number }>;
	materialPaths: Array<{ index: number; textureAsset: string | null; textureWidthM: number; textureHeightM: number }>;
	groupPaths: Array<{ materialIndex: number | null; textureAsset: string | null }>;
	assets: Array<{ path: string; bytes: number }>;
};

export type SemanticWorkerRecord = {
	scriptURL: string; options: WorkerOptions; requestId: number | null; sourceName: string | null;
	inputByteLength: number | null; transferCount: number; terminals: Array<{ id: number | null; type: string; error: string | null }>;
	idMismatches: Array<{ expected: number | null; actual: number | null }>; errors: Array<{ message: string; filename: string }>;
	terminated: boolean; result: SemanticWorkerResult | null;
};

export type SemanticAssetProbe = {
	path: string; bytes?: number; expectedWidth?: number; expectedHeight?: number;
	naturalWidth?: number; naturalHeight?: number; passed: boolean; error?: string;
};

export type ViewportDrawInfo = {
	requestId: number | null; total: number; counts: Record<string, number>;
	connected: boolean; cssWidth: number; cssHeight: number; pixelWidth: number; pixelHeight: number;
};

type RecoveryProbeApi = {
	snapshot(): { requests: SemanticWorkerRecord[] };
	waitForAssetProbes(requestId: number): Promise<SemanticAssetProbe[]>;
	resetDraw(canvas: HTMLCanvasElement): number | null;
	drawInfo(canvas: HTMLCanvasElement): ViewportDrawInfo;
};
type RecoveryProbeWindow = Window & { __sibamboViewerRecovery?: RecoveryProbeApi };

declare global {
	interface Window { __sibamboViewerRecovery?: RecoveryProbeApi }
}

export function installSemanticWorkerProbe(page: Page, canvasSelector: string) {
	return page.addInitScript((selector: string) => {
		const target = window as RecoveryProbeWindow;
		const NativeWorker = window.Worker;
		const state = {
			activeRequestId: null as number | null,
			requests: [] as any[],
			draws: new WeakMap<HTMLCanvasElement, any>(),
			assetPromises: new Map<number, Promise<SemanticAssetProbe[]>>(),
			assetResults: new Map<number, SemanticAssetProbe[]>()
		};
		const drawNames = ['drawArrays', 'drawElements', 'drawRangeElements', 'drawArraysInstanced', 'drawElementsInstanced'];
		const resetDraw = (canvas: HTMLCanvasElement, requestId: number | null) => state.draws.set(canvas, { requestId, counts: Object.fromEntries(drawNames.map((name) => [name, 0])) });
		const summarize = (result: any): SemanticWorkerResult => {
			const appearance = result?.appearance ?? {};
			const diagnostics = result?.diagnostics ?? {};
			const semantic = diagnostics.semanticMaterials ?? null;
			return {
				sourceFileName: result?.sourceFileName ?? null,
				modelName: result?.modelName ?? null,
				counts: result?.counts ?? null,
				sourceFileBytes: diagnostics.sourceFileBytes ?? null,
				texturePayloadBytes: diagnostics.texturePayloadBytes ?? null,
				semanticMaterials: semantic ? {
					sectionVersion: semantic.sectionVersion, activeCount: semantic.activeCount,
					verifiedCount: semantic.verifiedCount, generatedAssetCount: semantic.generatedAssetCount,
					generatedPngBytes: semantic.generatedPngBytes,
					materialProofs: (semantic.materialProofs ?? []).map((row: any) => ({ ...row }))
				} : null,
				textureMetrics: (diagnostics.textureMetrics ?? []).map((row: any) => ({ materialIndex: row.materialIndex, textureAsset: row.textureAsset ?? null, textureWidthM: row.textureWidthM, textureHeightM: row.textureHeightM })),
				materialPaths: (appearance.materials ?? []).map((row: any, index: number) => ({ index, textureAsset: row.textureAsset ?? null, textureWidthM: row.textureWidthM, textureHeightM: row.textureHeightM })),
				groupPaths: (result?.preparedRuntimeScene?.groups ?? []).map((row: any) => ({ materialIndex: row.materialIndex ?? null, textureAsset: row.textureAsset ?? null })),
				assets: (appearance.assets ?? []).map((row: any) => ({ path: row.path, bytes: row.bytes?.byteLength ?? -1 }))
			};
		};
		const probePngAssets = async (result: any): Promise<SemanticAssetProbe[]> => {
			const assets = new Map<string, any>((result?.appearance?.assets ?? []).map((asset: any) => [asset.path, asset]));
			const referenced = new Set<string>();
			for (const material of result?.appearance?.materials ?? []) if (typeof material.textureAsset === 'string' && material.textureAsset.startsWith('bomc/textures/semantic-')) referenced.add(material.textureAsset);
			for (const group of result?.preparedRuntimeScene?.groups ?? []) if (typeof group.textureAsset === 'string' && group.textureAsset.startsWith('bomc/textures/semantic-')) referenced.add(group.textureAsset);
			const probes: SemanticAssetProbe[] = [];
			for (const path of [...referenced].sort()) {
				const asset = assets.get(path);
				const dimensions = /-(\d+)x(\d+)\.png$/.exec(path);
				if (!asset || !dimensions) { probes.push({ path, passed: false, error: 'semantic path has no matching PNG asset or encoded dimensions' }); continue; }
				const url = URL.createObjectURL(new Blob([asset.bytes], { type: 'image/png' }));
				const image = new Image();
				try {
					image.src = url;
					await image.decode();
					const expectedWidth = Number(dimensions[1]);
					const expectedHeight = Number(dimensions[2]);
					probes.push({ path, bytes: asset.bytes.byteLength, expectedWidth, expectedHeight, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, passed: image.naturalWidth === expectedWidth && image.naturalHeight === expectedHeight });
				} catch (cause) {
					probes.push({ path, bytes: asset.bytes?.byteLength, passed: false, error: cause instanceof Error ? cause.message : String(cause) });
				} finally {
					image.src = '';
					URL.revokeObjectURL(url);
				}
			}
			return probes;
		};
		class ObservedWorker extends NativeWorker {
			private readonly record: any;
			constructor(scriptURL: string | URL, options?: WorkerOptions) {
				super(scriptURL, options);
				this.record = { scriptURL: String(scriptURL), options: options ?? {}, requestId: null, sourceName: null, inputByteLength: null, transferCount: 0, terminals: [], idMismatches: [], errors: [], terminated: false, result: null };
				state.requests.push(this.record);
				this.addEventListener('message', (event: MessageEvent) => {
					const message = event.data;
					if (message?.id !== this.record.requestId) this.record.idMismatches.push({ expected: this.record.requestId, actual: message?.id ?? null });
					if (!['complete', 'error', 'cancelled'].includes(message?.type)) return;
					this.record.terminals.push({ id: message.id ?? null, type: message.type, error: message.error ?? null });
					if (message.type === 'complete') {
						this.record.result = summarize(message.result);
						const requestId = this.record.requestId;
						if (requestId !== null) state.assetPromises.set(requestId, probePngAssets(message.result).then((probes) => { state.assetResults.set(requestId, probes); return probes; }));
					}
				});
				this.addEventListener('error', (event: ErrorEvent) => this.record.errors.push({ message: event.message, filename: event.filename }));
			}
			postMessage(message: any, transfer?: Transferable[] | StructuredSerializeOptions) {
				if (message?.type === 'load') {
					this.record.requestId = message.id;
					this.record.sourceName = message.sourceName ?? null;
					this.record.inputByteLength = message.buffer?.byteLength ?? null;
					this.record.transferCount = Array.isArray(transfer) ? transfer.length : transfer?.transfer?.length ?? 0;
					state.activeRequestId = message.id;
					const canvas = document.querySelector<HTMLCanvasElement>(selector);
					if (canvas) resetDraw(canvas, message.id);
				}
				return Reflect.apply(NativeWorker.prototype.postMessage, this, Array.from(arguments));
			}
			terminate() {
				this.record.terminated = true;
				return Reflect.apply(NativeWorker.prototype.terminate, this, Array.from(arguments));
			}
		}
		window.Worker = ObservedWorker;
		const wrapDraw = (prototype: any, name: string) => {
			const original = prototype?.[name];
			if (typeof original !== 'function' || original.__sibamboRecoveryObserved) return;
			const wrapped = function (this: any, ...args: number[]) {
				const canvas = this?.canvas;
				if (canvas instanceof HTMLCanvasElement && state.activeRequestId !== null) {
					let record = state.draws.get(canvas);
					if (!record || record.requestId !== state.activeRequestId) { resetDraw(canvas, state.activeRequestId); record = state.draws.get(canvas); }
					const positive = name === 'drawArrays' ? args[2] > 0
						: name === 'drawElements' ? args[1] > 0
						: name === 'drawRangeElements' ? args[2] > args[1]
						: name === 'drawArraysInstanced' ? args[2] > 0 && args[3] > 0
						: args[1] > 0 && args[4] > 0;
					if (positive) record.counts[name] = (record.counts[name] ?? 0) + 1;
				}
				return Reflect.apply(original, this, args);
			};
			Object.defineProperty(wrapped, '__sibamboRecoveryObserved', { value: true });
			Object.defineProperty(prototype, name, { value: wrapped, configurable: true, writable: true });
		};
		for (const prototype of [window.WebGLRenderingContext?.prototype, window.WebGL2RenderingContext?.prototype]) for (const name of drawNames) wrapDraw(prototype, name);
		target.__sibamboViewerRecovery = {
			snapshot: () => ({ requests: state.requests.map((record) => ({ ...record, terminals: [...record.terminals], idMismatches: [...record.idMismatches], errors: [...record.errors] })) }),
			async waitForAssetProbes(requestId: number) { await state.assetPromises.get(requestId); return state.assetResults.get(requestId) ?? []; },
			resetDraw(canvas: HTMLCanvasElement) { resetDraw(canvas, state.activeRequestId); return state.activeRequestId; },
			drawInfo(canvas: HTMLCanvasElement) {
				const record = state.draws.get(canvas);
				const bounds = canvas.getBoundingClientRect();
				return { requestId: record?.requestId ?? null, total: record ? Object.values(record.counts).reduce<number>((sum, count) => sum + Number(count), 0) : 0, counts: record?.counts ?? Object.fromEntries(drawNames.map((name) => [name, 0])), connected: canvas.isConnected, cssWidth: bounds.width, cssHeight: bounds.height, pixelWidth: canvas.width, pixelHeight: canvas.height };
			}
		};
	});
}

export async function readE4WorkerRecord(page: Page, sourceName: string) {
	return page.evaluate((name) => {
		const requests = (window as RecoveryProbeWindow).__sibamboViewerRecovery?.snapshot().requests ?? [];
		return requests.find((record) => record.scriptURL.toLowerCase().includes('e4-import.worker') && record.sourceName === name) ?? null;
	}, sourceName);
}

export async function readSemanticAssetProbes(page: Page, requestId: number) {
	return page.evaluate((id) => (window as RecoveryProbeWindow).__sibamboViewerRecovery?.waitForAssetProbes(id) ?? [], requestId);
}

export async function resetViewportDrawInfo(page: Page, canvasSelector: string) {
	return page.locator(canvasSelector).evaluate((element) => (window as RecoveryProbeWindow).__sibamboViewerRecovery?.resetDraw(element as HTMLCanvasElement) ?? null);
}

export async function readViewportDrawInfo(page: Page, canvasSelector: string) {
	return page.locator(canvasSelector).evaluate((element) => (window as RecoveryProbeWindow).__sibamboViewerRecovery?.drawInfo(element as HTMLCanvasElement) ?? null);
}
