<script lang="ts">
	import { beforeNavigate, goto } from '$app/navigation';
	import { onDestroy, tick } from 'svelte';
	import { page } from '$app/state';
	import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';
	import type { BenchmarkRun, RendererEvidence } from '$lib/research/types';
	import { admitHistoricalFile } from '$lib/research/historical-admission';
	import { loadHistoricalInWorker } from '$lib/research/historical-worker-client';
	import type { HistoricalEngine } from '$lib/research/historical-import';
	import { saveRun } from '$lib/research/dataset';
	import { createRunObservation } from '$lib/research/observations';
	import { responsiveToolbar } from '$lib/research/responsive-toolbar';
	import { readBoundedJsonText } from '@sibambo/provenance';
	import type { PreparedSceneViewport, ViewMode } from '@sibambo/viewport';

	const build = __SIBAMBO_APP_BUILD__;
	const engine = $derived(['e1', 'e2', 'e3'].includes(page.params.engine ?? '') ? page.params.engine as HistoricalEngine : null);
	const engineNames: Record<HistoricalEngine, string> = { e1: 'Tiered JSON 2.0', e2: 'Canonical JSON v3', e3: 'CleanPKG 1.0' };
	type LoadedHistoricalState = {
		result: Awaited<ReturnType<typeof loadHistoricalInWorker>> | null; run: BenchmarkRun | null;
		viewport: PreparedSceneViewport | null; ready: boolean; saved: boolean; hostChildren: Node[];
		loadStartedAt: number; buildStartedAt: number;
	};
	let sourceFile = $state<File | null>(null);
	let sidecarFile = $state<File | null>(null);
	let result = $state.raw<Awaited<ReturnType<typeof loadHistoricalInWorker>> | null>(null);
	let run = $state.raw<BenchmarkRun | null>(null);
	let viewport = $state.raw<PreparedSceneViewport | null>(null);
	let viewportHost = $state<HTMLDivElement | null>(null);
	let sourceInput: HTMLInputElement;
	let sidecarInput: HTMLInputElement;
	let busy = $state(false);
	let ready = $state(false);
	let saved = $state(false);
	let viewMode = $state<ViewMode>('solid');
	let loadStatus = $state('Choose an artifact and its matching provenance sidecar.');
	let error = $state('');
	let notice = $state('');
	let controller: AbortController | null = null;
	let generation = 0;
	let pendingViewportMount: Promise<PreparedSceneViewport | null> | null = null;
	let loadSnapshot: LoadedHistoricalState | null = null;
	let loadStartedAt = 0;
	let buildStartedAt = 0;
	let heapBefore: number | null = null;

	beforeNavigate(({ cancel }) => {
		if (!saved && (sourceFile || sidecarFile || result || run) && !window.confirm('Leave Historical capture? The staged files and unsaved observation will be cleared from this page.')) cancel();
	});

	function stageSource(event: Event) { saved = false; sourceFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null; error = ''; notice = ''; }
	function stageSidecar(event: Event) { saved = false; sidecarFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null; error = ''; notice = ''; }
	function clearLoadedState() {
		viewport?.dispose(); viewport = null;
		result = null; run = null;
		ready = false; saved = false;
	}
	function snapshotLoadedState(): LoadedHistoricalState {
		return { result, run, viewport, ready, saved, hostChildren: viewportHost ? Array.from(viewportHost.childNodes) : [], loadStartedAt, buildStartedAt };
	}
	function restoreLoadedState(snapshot: LoadedHistoricalState) {
		if (viewport && viewport !== snapshot.viewport) viewport.dispose();
		result = snapshot.result; run = snapshot.run; viewport = snapshot.viewport; ready = snapshot.ready; saved = snapshot.saved;
		loadStartedAt = snapshot.loadStartedAt; buildStartedAt = snapshot.buildStartedAt;
		if (viewportHost) viewportHost.replaceChildren(...snapshot.hostChildren);
		if (snapshot.viewport && snapshot.run) armViewportReadiness(snapshot.viewport, snapshot.run.id, snapshot.loadStartedAt, snapshot.buildStartedAt);
	}
	function armViewportReadiness(target: PreparedSceneViewport, runId: string, observationLoadStart: number, observationBuildStart: number) {
		target.setOnReady((observation) => {
			if (viewport !== target || !run || run.id !== runId) return;
			const renderer: RendererEvidence = {
				capturedAt: new Date().toISOString(),
				firstFrameAfterBuildMs: observation.firstFrameAtMs === null ? null : Math.max(0, observation.firstFrameAtMs - observationBuildStart),
				firstFrameAtMs: observation.firstFrameAtMs, readyAtMs: observation.readyAtMs,
				texturesSettledAfterBuildMs: observation.readyAtMs === null ? null : Math.max(0, observation.readyAtMs - observationBuildStart),
				ready: observation.readyAtMs !== null, backend: observation.backend, camera: observation.camera ?? null,
				viewport: observation.viewport, scene: observation.scene ?? {}, renderer: observation.renderer ?? {},
				resources: observation.resources ?? {}, appearance: observation.appearance ?? {}, frame: {}
			};
			run = { ...run, status: 'ready', renderer, measurements: {
				...run.measurements,
				firstFrameFromLoadMs: observation.firstFrameAtMs === null ? null : Math.max(0, observation.firstFrameAtMs - observationLoadStart),
				readyFromLoadMs: observation.readyAtMs === null ? null : Math.max(0, observation.readyAtMs - observationLoadStart)
			} };
			ready = renderer.ready;
		});
	}
	async function mountViewport(request: number, input: Parameters<typeof PreparedSceneViewport.mount>[1], snapshot: LoadedHistoricalState) {
		const previousMount = pendingViewportMount;
		if (previousMount) await previousMount.catch(() => null);
		if (request !== generation || !viewportHost) return null;
		const { PreparedSceneViewport: Viewport } = await import('@sibambo/viewport');
		if (request !== generation || !viewportHost) return null;
		const mount = Viewport.mount(viewportHost, input).then((nextViewport) => {
			if (request !== generation) {
				nextViewport.dispose();
				if (loadSnapshot !== null || request < generation) {
					if (viewportHost) viewportHost.replaceChildren(...snapshot.hostChildren);
				}
				return null;
			}
			return nextViewport;
		});
		pendingViewportMount = mount;
		try { return await mount; }
		finally { if (pendingViewportMount === mount) pendingViewportMount = null; }
	}
	async function loadModel() {
		if (!engine || !sourceFile || !sidecarFile || busy) return;
		const file = sourceFile;
		const sidecar = sidecarFile;
		const request = ++generation;
		controller?.abort();
		controller = new AbortController();
		const previousState = snapshotLoadedState();
		loadSnapshot = previousState;
		busy = true; error = ''; notice = ''; loadStatus = 'Checking provenance and artifact hash…';
		loadStartedAt = performance.now();
		heapBefore = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize ?? null;
		try {
			const manifest = JSON.parse(await readBoundedJsonText(sidecar, 'Provenance sidecar')) as unknown;
			const admitted = await admitHistoricalFile(file, engine, manifest);
			if (request !== generation) return;
			loadStatus = 'Starting the Benchmark import worker…';
			const workerStartedAt = performance.now();
			const imported = await loadHistoricalInWorker(admitted.buffer, engine, admitted.profile, file.name, controller.signal, (progress) => {
				if (request === generation) loadStatus = progress.message;
			});
			const workerRoundTripMs = performance.now() - workerStartedAt;
			if (request !== generation) return;
			result = imported;
			const id = crypto.randomUUID();
			run = {
				schemaVersion: 1, id, loadAttemptId: id, engine, modelId: admitted.provenance.model.id, profile: admitted.provenance.artifact.profile,
				fileName: file.name, artifactSha256: admitted.artifactSha256, createdAt: new Date().toISOString(), status: 'loading',
				provenance: admitted.provenance,
				consumer: { commitSha: build.commit, sourceTreeSha256: build.sourceSha256, dirty: build.dirty, version: build.version },
				environment: { userAgent: navigator.userAgent, language: navigator.language, platform: navigator.platform, hardwareConcurrency: navigator.hardwareConcurrency, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, devServer: import.meta.env.DEV },
				measurements: {
					fileBytes: file.size, sourceBytes: admitted.provenance.model.sourceBytes ?? null,
					sizeRatio: admitted.provenance.model.sourceBytes ? file.size / admitted.provenance.model.sourceBytes : null,
					admissionMs: admitted.admissionMs, fileReadMs: admitted.fileReadMs, parseDecodeMs: null, adaptationMs: null,
					workerRoundTripMs, firstFrameFromLoadMs: null, readyFromLoadMs: null,
					faces: imported.counts.faces, vertices: imported.preparedRuntimeScene.totalVertices ?? null,
					entities: imported.counts.entities, geometryBuffers: imported.preparedRuntimeScene.meshes.length,
					drawGroups: imported.preparedRuntimeScene.groups.length, instances: imported.counts.instances,
					drawInstances: imported.preparedRuntimeScene.groups.reduce((sum, group) => sum + group.matrices.length / 16, 0),
					triangles: imported.preparedRuntimeScene.totalTriangles ?? imported.preparedRuntimeScene.groups.reduce((sum, group) => sum + group.indices.length / 3, 0),
					materials: imported.appearance.materials.length, textures: imported.appearance.assets.length,
					texturePayloadBytes: imported.appearance.assets.reduce((sum, asset) => sum + asset.bytes.byteLength, 0),
					typedArrayBytes: estimateTypedArrayBytes(imported), heapBeforeBytes: heapBefore, totalGpuMemoryBytes: null,
					sceneCount: 0, clipPlaneCount: 0
				},
				diagnostics: {
				instrumentManifest: build, sourceFormat: imported.diagnostics, timingDefinitions: {
					admissionMs: 'Sidecar policy, byte-count and SHA-256 verification, plus format signature check.',
					fileReadMs: 'File.arrayBuffer duration; excludes hash verification.',
					workerRoundTripMs: 'Worker request to adapted historical geometry; includes startup and result transfer.',
					firstFrameFromLoadMs: 'Main-thread load request to first observed viewport frame.',
					readyFromLoadMs: 'Main-thread load request to first frame after requested textures settle.',
					frame: 'Renderer observations are CPU submission/counters, not GPU frame time or FPS.'
				},
				limitations: [...imported.diagnostics.limitations, 'Historical exporter-capture parity and original-viewer screenshots are not included in this observation.']
			},
				renderer: null, warnings: imported.diagnostics.textureReferences ? ['Historical JSON texture references are not embedded; texture appearance is not measured.'] : [], error: null, screenshot: null
			};
			ready = false; saved = false;
			await tick();
			if (request !== generation || !viewportHost) return;
			buildStartedAt = performance.now();
			const nextViewport = await mountViewport(request, { scene: imported.preparedRuntimeScene, appearance: imported.appearance }, previousState);
			if (!nextViewport) return;
			nextViewport.setViewMode(viewMode);
			const previousViewport = loadSnapshot?.viewport;
			viewport = nextViewport;
			if (run) armViewportReadiness(nextViewport, run.id, loadStartedAt, buildStartedAt);
			if (previousViewport && previousViewport !== nextViewport) previousViewport.dispose();
			loadSnapshot = null;
		} catch (cause) {
			if (request === generation && !(cause instanceof DOMException && cause.name === 'AbortError')) {
				if (loadSnapshot) restoreLoadedState(loadSnapshot);
				error = cause instanceof Error ? cause.message : 'Historical model could not be opened.';
			}
		} finally { if (request === generation) { busy = false; loadSnapshot = null; } }
	}
	function setMode(mode: ViewMode) { viewMode = mode; viewport?.setViewMode(mode); }
	function saveObservation() {
		if (!run || run.status !== 'ready' || !run.renderer?.ready || !viewport) return;
		const observation = createRunObservation(run, viewport.captureWithObservation());
		run = observation; saved = false;
		try { saveRun(observation); saved = true; error = ''; notice = `Saved ${observation.engine.toUpperCase()} observation ${observation.id}.`; }
		catch (cause) { error = cause instanceof Error ? `Observation is ready to export, but browser storage could not save it: ${cause.message}` : 'Observation is ready to export, but browser storage could not save it.'; }
	}
	function downloadRun() {
		if (!run) return;
		if (!run.screenshot && run.status === 'ready' && run.renderer?.ready && viewport) {
			try { run = createRunObservation(run, viewport.captureWithObservation()); saved = false; }
			catch (cause) { error = cause instanceof Error ? cause.message : 'The current viewport could not be captured.'; return; }
		}
		const blob = new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${run.id}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	function cancelLoad() {
		generation += 1; controller?.abort(); controller = null; busy = false;
		if (loadSnapshot) restoreLoadedState(loadSnapshot); else clearLoadedState();
		loadSnapshot = null; loadStatus = 'Model load cancelled.'; notice = ''; error = 'Model load cancelled.';
	}
	function unload() { cancelLoad(); if (sourceInput) sourceInput.value = ''; if (sidecarInput) sidecarInput.value = ''; sourceFile = null; sidecarFile = null; }
	function estimateTypedArrayBytes(imported: NonNullable<typeof result>) {
		let total = 0;
		for (const mesh of imported.preparedRuntimeScene.meshes) total += mesh.positions.byteLength + (mesh.normals?.byteLength ?? 0) + (mesh.uvs?.byteLength ?? 0);
		for (const group of imported.preparedRuntimeScene.groups) total += group.indices.byteLength + group.matrices.byteLength + (group.batchPositions?.byteLength ?? 0) + (group.batchNormals?.byteLength ?? 0) + (group.batchUvs?.byteLength ?? 0);
		return total;
	}
	onDestroy(() => { generation += 1; controller?.abort(); viewport?.dispose(); });
</script>

<svelte:head><title>{engine ? `${engine.toUpperCase()} historical capture · Benchmark` : 'Historical capture · Benchmark'}</title><meta name="description" content="Capture verified historical E1–E3 rendering observations in the Benchmark app." /></svelte:head>

<main data-app="benchmark-historical">
	<BenchmarkHeader current="historical" historicalEngine={engine ?? 'e1'} />
	<section class="toolbar">
		<label>Historical engine<select value={engine ?? ''} onchange={(event) => { const next = (event.currentTarget as HTMLSelectElement).value; if (['e1', 'e2', 'e3'].includes(next)) void goto(`/historical/${next}`); }}><option value="e1">E1 · Tiered JSON 2.0</option><option value="e2">E2 · Canonical JSON v3</option><option value="e3">E3 · CleanPKG 1.0</option></select></label>
		<label class="visually-hidden">Artifact<input bind:this={sourceInput} type="file" accept={engine === 'e1' ? '.json,application/json' : engine === 'e2' ? '.json,.gz,application/json,application/gzip' : '.cleanpkg,application/octet-stream'} onchange={stageSource} disabled={busy || !engine} /></label>
		<label class="visually-hidden">Provenance sidecar<input bind:this={sidecarInput} type="file" accept=".json,application/json" onchange={stageSidecar} disabled={busy || !engine} /></label>
		{#if busy}<button type="button" class="secondary" onclick={cancelLoad}>Cancel</button><output>{loadStatus}</output>{/if}
		{#if result}
			<button type="button" class="primary mobile-primary-action" onclick={saveObservation} disabled={!ready}>Capture and save</button>
			<button type="button" class="mobile-fit-action" onclick={() => viewport?.fit()}>Fit</button>
			<details use:responsiveToolbar class="toolbar-more">
				<summary>More controls</summary>
				<div class="toolbar-more-content">
					<span class="divider"></span>
					<button type="button" class="secondary" onclick={() => sourceInput?.click()}>Change artifact</button><span class="toolbar-file-name" title={sourceFile?.name}>{sourceFile?.name ?? 'No artifact selected'}</span>
					<button type="button" class="secondary" onclick={() => sidecarInput?.click()}>Change sidecar</button><span class="toolbar-file-name" title={sidecarFile?.name}>{sidecarFile?.name ?? 'No sidecar selected'}</span>
					<button class="primary" type="button" onclick={loadModel} disabled={busy || !sourceFile || !sidecarFile || !engine}>{busy ? 'Verifying…' : 'Verify and load'}</button>
					<button type="button" onclick={() => viewport?.view('top')}>Top</button><button type="button" onclick={() => viewport?.view('front')}>Front</button><button type="button" onclick={() => viewport?.view('iso')}>Iso</button>
					<label>Display<select value={viewMode} onchange={(event) => setMode((event.currentTarget as HTMLSelectElement).value as ViewMode)}><option value="solid">Solid</option><option value="xray">X-Ray</option><option value="wireframe">Wireframe</option></select></label>
					<button type="button" onclick={downloadRun} disabled={!ready || !run}>Download JSON</button><button type="button" class="secondary" onclick={unload}>Unload</button>
				</div>
			</details>
		{/if}
	</section>
	{#if error}<p class="error" role="alert">{error}</p>{/if}{#if notice}<p class="notice" role="status">{notice}</p>{/if}
	{#if !engine}<p class="error" role="alert">Choose a registered historical engine route (E1, E2, or E3).</p>
	{:else if result && run}
		<section class="run-bar"><strong>{run.modelId}</strong><span>{run.profile.toUpperCase()} · {engine.toUpperCase()}</span><span>{result.counts.faces.toLocaleString()} faces · {result.counts.instances?.toLocaleString() ?? 'N/A'} native instances</span><span class:ready>{ready ? 'Renderer ready' : 'Preparing viewport'}</span><span>{saved ? 'Saved locally' : 'Not saved'}</span><a href="/">Open the dataset →</a></section>
		<div class="workspace"><div class="viewport-frame"><div class="viewport" bind:this={viewportHost} aria-label="Historical model viewport"></div><p class="touch-hint">Touch controls: one finger rotates · two fingers pan and zoom.</p></div><aside><h1>{engineNames[engine]} rendering observation</h1><p>Historical geometry is admitted from a hash-bound sidecar and parsed by this app's worker. A rendered observation is saved only when you choose “Capture and save.”</p><dl><dt>Artifact SHA-256</dt><dd>{run.artifactSha256}</dd><dt>Historical producer</dt><dd>{run.provenance?.producer.commitSha}</dd><dt>App build</dt><dd>{build.sourceSha256}</dd><dt>Source format</dt><dd>{result.diagnostics.format} · {result.diagnostics.sourceProfile}</dd><dt>Geometry buffers</dt><dd>{result.preparedRuntimeScene.meshes.length}</dd><dt>Textures</dt><dd>{result.appearance.assets.length} assets · {result.diagnostics.textureReferences} references</dd></dl>{#if result.diagnostics.limitations.length}<details open><summary>Evidence limits</summary><ul>{#each result.diagnostics.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>{/if}<details><summary>Importer diagnostics</summary><pre>{JSON.stringify(result.diagnostics, null, 2)}</pre></details></aside></div>
	{:else}
		<div class="empty-workspace">
			<section class="empty viewport" aria-labelledby="historical-empty-title">
				<div class="empty-dropzone">
					<span class="empty-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m21 16-9 5-9-5V8l9-5 9 5v8Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg></span>
					<h1 id="historical-empty-title">{engineNames[engine]} rendering observation</h1>
					<p>Choose the artifact and its matching provenance sidecar. Benchmark checks the selected engine, byte count, hash, producer, profile, and format before parsing.</p>
					<div class="file-pickers">
						<button type="button" class="secondary" onclick={() => sourceInput?.click()}>Choose artifact</button><span>{sourceFile?.name ?? 'No artifact selected'}</span>
						<button type="button" class="secondary" onclick={() => sidecarInput?.click()}>Choose provenance sidecar</button><span>{sidecarFile?.name ?? 'No sidecar selected'}</span>
					</div>
					<button type="button" class="primary" onclick={loadModel} disabled={busy || !sourceFile || !sidecarFile || !engine}>{busy ? 'Verifying…' : 'Verify and load'}</button>
				</div>
			</section>
			<aside class="guided-panel" aria-label="Historical capture workflow">
				<p class="eyebrow">E1–E3 · HISTORICAL ENGINE</p><h2>{engineNames[engine]}</h2>
				<p>{engine === 'e2' ? 'Canonical v3 JSON may be gzip-compressed; bounded inflation is performed in the worker.' : engine === 'e3' ? 'CleanPKG ZIP content is opened and decoded by the Benchmark-owned adapter.' : 'Tiered JSON schema 2.0 accepts the Visual, Standard, or Full export profile.'}</p>
				<ol class="workflow-steps"><li><strong>Choose an engine</strong><span>Switch between E1, E2, and E3 from the selector above.</span></li><li><strong>Verify both files</strong><span>The source artifact must match its hash-bound producer sidecar.</span></li><li><strong>Record your observation</strong><span>Save only after the viewport is ready; runs stay in this browser.</span></li></ol>
				<p class="limitations">Historical exporter captures are still required for parity review. Synthetic adapter tests establish parser behavior only.</p>
				<a class="text-link" href="/">Open the Benchmark dataset <span aria-hidden="true">→</span></a>
			</aside>
		</div>
	{/if}
</main>
