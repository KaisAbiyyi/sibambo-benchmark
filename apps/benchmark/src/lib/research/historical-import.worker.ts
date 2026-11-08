/// <reference lib="webworker" />

import { importHistoricalModel, type HistoricalEngine, type HistoricalProfile } from './historical-import';
import type { LoadProgress } from '@sibambo/contracts';

type LoadMessage = { type: 'load'; id: number; engine: HistoricalEngine; profile: HistoricalProfile | undefined; buffer: ArrayBuffer; sourceName: string; allowModernEvolution?: boolean };
type CancelMessage = { type: 'cancel'; id: number };
type WorkerProgress = LoadProgress<'reading' | 'decoding' | 'geometry' | 'complete', 'stage'>;
const cancelled = new Set<number>();
const transferMessage = (message: unknown, transfer: Transferable[]) =>
	(self as unknown as { postMessage(value: unknown, transferList?: Transferable[]): void }).postMessage(message, transfer);

function collectTransferables(value: unknown, buffers = new Set<ArrayBuffer>(), seen = new WeakSet<object>()) {
	if (!value || typeof value !== 'object') return buffers;
	if (value instanceof ArrayBuffer) { buffers.add(value); return buffers; }
	if (ArrayBuffer.isView(value)) { if (value.buffer instanceof ArrayBuffer) buffers.add(value.buffer); return buffers; }
	if (seen.has(value)) return buffers;
	seen.add(value);
	for (const child of Object.values(value)) collectTransferables(child, buffers, seen);
	return buffers;
}

self.onmessage = async (event: MessageEvent<LoadMessage | CancelMessage>) => {
	const message = event.data;
	if (message.type === 'cancel') { cancelled.add(message.id); return; }
	const progress = (value: WorkerProgress) => self.postMessage({ type: 'progress', id: message.id, progress: value });
	try {
		progress({ stage: 'reading', completed: 1, total: 3, unit: 'stage', message: 'Artifact passed format and hash checks' });
		progress({ stage: 'decoding', completed: 2, total: 3, unit: 'stage', message: `Decoding ${message.engine.toUpperCase()} in the Benchmark worker` });
		const result = await importHistoricalModel(message.engine, new Uint8Array(message.buffer), message.sourceName, message.profile, message.allowModernEvolution);
		if (cancelled.has(message.id)) { self.postMessage({ type: 'cancelled', id: message.id }); return; }
		progress({ stage: 'geometry', completed: 3, total: 3, unit: 'stage', message: 'Prepared historical geometry for the viewport' });
		progress({ stage: 'complete', completed: 3, total: 3, unit: 'stage', message: 'Import data ready; preparing the viewport' });
		transferMessage({ type: 'complete', id: message.id, result }, [...collectTransferables(result)]);
	} catch (cause) {
		transferMessage({ type: cancelled.has(message.id) ? 'cancelled' : 'error', id: message.id, error: cause instanceof Error ? cause.message : 'Historical model import failed.' }, []);
	} finally { cancelled.delete(message.id); }
};
