import type { LoadProgress } from '@sibambo/contracts';
import type { HistoricalEngine, HistoricalImportedModel, HistoricalProfile } from './historical-import';

export type HistoricalWorkerProgress = LoadProgress<'reading' | 'decoding' | 'geometry' | 'complete', 'stage'>;
type WorkerReply = { type: 'progress'; id: number; progress: HistoricalWorkerProgress } | { type: 'complete'; id: number; result: HistoricalImportedModel } | { type: 'error' | 'cancelled'; id: number; error?: string };
let nextId = 0;

export function loadHistoricalInWorker(buffer: ArrayBuffer, engine: HistoricalEngine, profile: HistoricalProfile | undefined, sourceName: string, signal?: AbortSignal, onProgress?: (progress: HistoricalWorkerProgress) => void, allowModernEvolution = false): Promise<HistoricalImportedModel> {
	return new Promise((resolve, reject) => {
		const id = ++nextId;
		const worker = new Worker(new URL('./historical-import.worker.ts', import.meta.url), { type: 'module' });
		let settled = false;
		const finish = (action: () => void) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener('abort', abort);
			worker.terminate();
			action();
		};
		const abort = () => {
			worker.postMessage({ type: 'cancel', id });
			finish(() => reject(new DOMException('Historical model load cancelled.', 'AbortError')));
		};
		worker.onerror = (event) => finish(() => reject(new Error(event.message || 'Historical import worker failed.')));
		worker.onmessage = (event: MessageEvent<WorkerReply>) => {
			const reply = event.data;
			if (reply.id !== id) return;
			if (reply.type === 'progress') { onProgress?.(reply.progress); return; }
			if (reply.type === 'complete') finish(() => resolve(reply.result));
			else finish(() => reject(new Error(reply.error ?? 'Historical model load cancelled.')));
		};
		if (signal?.aborted) { abort(); return; }
		signal?.addEventListener('abort', abort, { once: true });
		worker.postMessage({ type: 'load', id, engine, profile, buffer, sourceName, ...(allowModernEvolution ? { allowModernEvolution } : {}) }, [buffer]);
	});
}
