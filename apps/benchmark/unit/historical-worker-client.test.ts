import { afterEach, describe, expect, test } from 'bun:test';
import { loadHistoricalInWorker } from '../src/lib/research/historical-worker-client';

const NativeWorker = globalThis.Worker;
class TestWorker {
	static instances: TestWorker[] = [];
	onmessage: ((event: MessageEvent) => void) | null = null;
	onerror: ((event: ErrorEvent) => void) | null = null;
	readonly messages: unknown[] = [];
	terminated = false;
	constructor() { TestWorker.instances.push(this); }
	postMessage(message: unknown) { this.messages.push(message); }
	terminate() { this.terminated = true; }
}

afterEach(() => {
	Object.defineProperty(globalThis, 'Worker', { configurable: true, value: NativeWorker });
	TestWorker.instances = [];
});

describe('Benchmark historical worker', () => {
	test('reports app-owned worker progress', async () => {
		Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker });
		let observed: unknown;
		const pending = loadHistoricalInWorker(new ArrayBuffer(8), 'e1', 'standard', 'model.json', undefined, (progress) => observed = progress);
		const worker = TestWorker.instances[0];
		const id = (worker.messages[0] as { id: number }).id;
		const progress = { stage: 'geometry', completed: 3, total: 3, unit: 'stage', message: 'Prepared historical geometry' };
		worker.onmessage?.({ data: { type: 'progress', id, progress } } as MessageEvent);
		expect(observed).toEqual(progress);
		worker.onmessage?.({ data: { type: 'error', id, error: 'fixture complete' } } as MessageEvent);
		await expect(pending).rejects.toThrow('fixture complete');
		expect(worker.terminated).toBe(true);
	});

	test('cancellation terminates the worker and ignores a late reply', async () => {
		Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker });
		const controller = new AbortController();
		const pending = loadHistoricalInWorker(new ArrayBuffer(8), 'e3', 'cleanpkg', 'model.cleanpkg', controller.signal);
		const worker = TestWorker.instances[0];
		const id = (worker.messages[0] as { id: number }).id;
		controller.abort();
		await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
		worker.onmessage?.({ data: { type: 'error', id, error: 'late' } } as MessageEvent);
		expect(worker.messages.map((message) => (message as { type: string }).type)).toEqual(['load', 'cancel']);
		expect(worker.terminated).toBe(true);
	});
});
