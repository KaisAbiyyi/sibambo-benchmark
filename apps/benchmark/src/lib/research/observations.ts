import type { RendererObservation } from '@sibambo/contracts';
import type { BenchmarkRun } from './types';

export type ViewportCapture = { screenshot: string; observation: RendererObservation };

/** Read the current run lineage while continuing to recognize legacy dataset records. */
export function sameLoadAttempt(left: BenchmarkRun, right: BenchmarkRun) {
	const loadAttemptId = (run: BenchmarkRun) => {
		if (typeof run.loadAttemptId === 'string' && run.loadAttemptId) return run.loadAttemptId;
		const legacyId = run.environment.loadAttemptId;
		return typeof legacyId === 'string' && legacyId ? legacyId : null;
	};
	const leftId = loadAttemptId(left);
	return leftId !== null && leftId === loadAttemptId(right);
}

/** Create a new immutable camera observation while keeping the originating load lineage. */
export function createRunObservation(run: BenchmarkRun, capture: ViewportCapture, id = crypto.randomUUID(), createdAt = new Date().toISOString()): BenchmarkRun {
	const previousRenderer = run.renderer;
	if (!previousRenderer) throw new Error('Renderer evidence is required before a camera observation can be created.');
	const observation = capture.observation;
	return {
		...run,
		id,
		loadAttemptId: run.loadAttemptId ?? run.id,
		createdAt,
		screenshot: capture.screenshot,
		renderer: {
			...previousRenderer,
			capturedAt: createdAt,
			backend: observation.backend,
			camera: observation.camera ?? null,
			viewport: observation.viewport,
			scene: observation.scene ?? {},
			renderer: observation.renderer ?? {},
			resources: observation.resources ?? {},
			appearance: observation.appearance ?? {},
			frame: {}
		}
	};
}
