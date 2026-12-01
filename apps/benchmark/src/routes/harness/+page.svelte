<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import {
		classifyViewerError,
		createInitialTrialState,
		DEFAULT_HARNESS_HEIGHT,
		DEFAULT_HARNESS_WIDTH,
		parseHarnessParams,
		type HarnessFailureReason,
		type HarnessTrialState
	} from '$lib/harness/contract';
	import type { Viewer } from '$lib/fiveway/viewer';

	let host: HTMLDivElement;
	let viewportW = $state(DEFAULT_HARNESS_WIDTH);
	let viewportH = $state(DEFAULT_HARNESS_HEIGHT);
	let statusText = $state('initializing');

	let activeViewer: Viewer | null = null;
	let controller: AbortController | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;

	onMount(async () => {
		const t0Ms = performance.now();
		const buildIdentity = typeof __SIBAMBO_APP_BUILD__ !== 'undefined' ? __SIBAMBO_APP_BUILD__ : null;
		const buildId = buildIdentity?.sourceSha256 ?? null;
		const rawQuery = new URLSearchParams(window.location.search);

		const trial = createInitialTrialState({
			condition: rawQuery.get('condition'),
			src: rawQuery.get('src'),
			t0Ms,
			buildId,
			buildIdentity,
			visibilityAtStart: document.visibilityState
		});
		(window as Window & { __trial?: HarnessTrialState }).__trial = trial;

		const fail = (error: unknown, explicitReason?: HarnessFailureReason) => {
			if (trial.status !== 'loading') return;
			trial.failureReason = explicitReason ?? classifyViewerError(error);
			trial.error = error instanceof Error ? error.message : String(error);
			trial.fmfMs = null;
			trial.readyMs = null;
			trial.totalMs = performance.now() - t0Ms;
			trial.status = 'failed';
			statusText = `failed:${trial.failureReason}`;
			clearTimeout(timer);
		};

		const onUnhandledRejection = (event: PromiseRejectionEvent) => fail(event.reason);
		const onWindowError = (event: ErrorEvent) => fail(event.error ?? event.message);
		window.addEventListener('unhandledrejection', onUnhandledRejection);
		window.addEventListener('error', onWindowError);

		try {
			const parsed = parseHarnessParams(window.location.search, window.location.href);
			if (!parsed.ok) {
				fail(parsed.error, parsed.failureReason);
				return;
			}
			const params = parsed.params;
			viewportW = params.width;
			viewportH = params.height;

			if (params.condition === 'xkt') {
				const probe = await fetch('/xkt-harness/index.html', { method: 'HEAD', cache: 'no-store' });
				if (!probe.ok) {
					fail(`XKT harness unavailable at /xkt-harness/ (HTTP ${probe.status}).`, 'FETCH_ERROR');
					return;
				}
				window.location.replace(`/xkt-harness/${window.location.search}`);
				return;
			}

			controller = new AbortController();
			timer = setTimeout(() => {
				controller?.abort(new Error(`Trial exceeded ${params.timeoutMs} ms timeout.`));
			}, params.timeoutMs);

			statusText = `fetching:${params.condition}`;
			trial.fetchStartMs = performance.now();
			const response = await fetch(params.src, { signal: controller.signal, redirect: 'error' });
			if (!response.ok) {
				throw new Error(`Artifact fetch HTTP ${response.status}.`);
			}
			const bytes = await response.arrayBuffer();
			trial.fetchEndMs = performance.now();
			trial.fetchMs = trial.fetchEndMs - trial.fetchStartMs;
			trial.bytes = bytes.byteLength;
			if (bytes.byteLength === 0) {
				throw new Error('Artifact fetch returned empty payload (0 bytes).');
			}

			const urlPath = new URL(params.src, window.location.href).pathname;
			const fallbackName = params.condition.startsWith('bomc') ? 'model.bomc' : 'model.glb';
			const fileName = urlPath.split('/').filter(Boolean).pop() ?? fallbackName;
			const file = new File([bytes], fileName, { type: 'application/octet-stream' });

			statusText = `decoding:${params.condition}`;
			const { openViewer } = await import('$lib/fiveway/viewer');
			const remainingMs = Math.max(1, params.timeoutMs - (performance.now() - t0Ms));
			activeViewer = await openViewer(host, file, params.condition, controller.signal, params.pose, {
				timeoutMs: remainingMs,
				onDecodeStart: (atMs) => {
					trial.decodeStartMs = atMs;
				}
			});
			controller.signal.throwIfAborted();

			const readyTimestamp = activeViewer.presentedReadyAtMs ?? activeViewer.ready;
			const finishedAt = performance.now();
			const fmfMs = activeViewer.first - t0Ms;
			const readyMs = readyTimestamp - t0Ms;
			if (!Number.isFinite(fmfMs) || !Number.isFinite(readyMs) || fmfMs < 0 || readyMs < fmfMs) {
				throw new Error(`Non-monotonic timing observation (fmfMs=${fmfMs}, readyMs=${readyMs}).`);
			}

			trial.internalFirstAtMs = activeViewer.first;
			trial.internalReadyAtMs = activeViewer.ready;
			trial.decodeStartMs = trial.decodeStartMs ?? activeViewer.decodeStartAtMs ?? null;
			trial.fmfMs = fmfMs;
			trial.readyMs = readyMs;
			trial.decodeToFmfMs = trial.decodeStartMs !== null ? activeViewer.first - trial.decodeStartMs : null;
			trial.fmfToReadyMs = readyMs - fmfMs;
			trial.totalMs = finishedAt - t0Ms;
			trial.renderer = activeViewer.rendererName ?? 'WebGL';
			trial.pipeline = activeViewer.pipeline;
			trial.inspection = activeViewer.inspection;
			trial.visibilityAtReady = document.visibilityState;
			trial.status = 'ready';
			statusText = 'ready';
			clearTimeout(timer);
		} catch (error) {
			fail(error);
		} finally {
			window.removeEventListener('unhandledrejection', onUnhandledRejection);
			window.removeEventListener('error', onWindowError);
		}
	});

	onDestroy(() => {
		clearTimeout(timer);
		controller?.abort();
		activeViewer?.dispose();
		activeViewer = null;
	});
</script>

<svelte:head>
	<title>Sibambo Load Harness</title>
</svelte:head>

<div
	bind:this={host}
	data-testid="harness-viewport"
	data-status={statusText}
	style={`width:${viewportW}px;height:${viewportH}px;overflow:hidden;position:relative;margin:0;padding:0;background:#e5e7eb;`}
></div>
