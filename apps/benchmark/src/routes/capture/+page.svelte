<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { admitE4File } from '$lib/research/e4-admission';
	import { loadE4InWorker } from '$lib/research/e4-worker-client';
	import { saveRun } from '$lib/research/dataset';
	import { createRunObservation } from '$lib/research/observations';
	import { readBoundedJsonText } from '@sibambo/provenance';
	import type { BenchmarkRun, RendererEvidence, ResearchProvenance } from '$lib/research/types';
	import { PreparedSceneViewport, type ViewMode, type ViewportPick } from '@sibambo/viewport';
	import type { AdaptedBomcResult } from '@sibambo/e4-import';

	const build = __SIBAMBO_APP_BUILD__;
	type RegisteredCaptureOption = { id: string; label: string; provenance: ResearchProvenance; url: string };
	type LoadedCaptureState = {
		result: AdaptedBomcResult | null; run: BenchmarkRun | null; provenance: ResearchProvenance | null;
		artifactSha256: string; viewport: PreparedSceneViewport | null; ready: boolean; saved: boolean; picked: ViewportPick | null;
	};
	let sourceFile = $state<File | null>(null);
	let sidecarFile = $state<File | null>(null);
	let registeredCaptures = $state<RegisteredCaptureOption[]>([]);
	let selectedCaptureId = $state('');
	let catalogStatus = $state('Checking registered captures…');
	let sourceInput: HTMLInputElement;
	let sidecarInput: HTMLInputElement;
	let viewportHost = $state<HTMLDivElement | null>(null);
	let result = $state.raw<AdaptedBomcResult | null>(null);
	let run = $state.raw<BenchmarkRun | null>(null);
	let provenance = $state.raw<ResearchProvenance | null>(null);
	let artifactSha256 = $state('');
	let viewport = $state.raw<PreparedSceneViewport | null>(null);
	let busy = $state(false);
	let loadStatus = $state('Choose a BOMC 1.2 capture and its provenance sidecar.');
	let ready = $state(false);
	let saved = $state(false);
	let viewMode = $state<ViewMode>('solid');
	let error = $state('');
	let notice = $state('');
	let picked = $state<ViewportPick | null>(null);
	let controller: AbortController | null = null;
	let stagingController: AbortController | null = null;
	let stagingGeneration = 0;
	let generation = 0;
	let pendingViewportMount: Promise<PreparedSceneViewport | null> | null = null;
	let loadSnapshot: LoadedCaptureState | null = null;
	let loadStartedAt = 0;
	let buildStartedAt = 0;

	onMount(() => {
		void fetch('/api/research/catalog?engine=e4', { cache: 'no-store' }).then(async (response) => {
			if (!response.ok) throw new Error('Registered capture catalog is unavailable.');
			registeredCaptures = await response.json() as RegisteredCaptureOption[];
			catalogStatus = registeredCaptures.length ? `${registeredCaptures.length} registered E4 capture(s) available.` : 'No registered local E4 capture is available. Upload an artifact with its sidecar.';
		}).catch(() => { catalogStatus = 'Registered local captures are unavailable. Upload an artifact with its sidecar.'; });
	});
	onDestroy(() => { stagingGeneration += 1; stagingController?.abort(); stagingController = null; });

	function invalidateStaging() {
		stagingGeneration += 1;
		stagingController?.abort();
		stagingController = null;
	}

	function stageSource(event: Event) {
		invalidateStaging();
		selectedCaptureId = '';
		sourceFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
		sidecarFile = null;
		if (sidecarInput) sidecarInput.value = '';
		error = ''; notice = '';
	}
	function stageSidecar(event: Event) { invalidateStaging(); selectedCaptureId = ''; sidecarFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null; error = ''; notice = ''; }
	function clearLoadedState() {
		viewport?.dispose(); viewport = null;
		result = null; run = null; provenance = null; artifactSha256 = '';
		ready = false; saved = false; picked = null;
	}
	function snapshotLoadedState(): LoadedCaptureState {
		return { result, run, provenance, artifactSha256, viewport, ready, saved, picked };
	}
	function restoreLoadedState(snapshot: LoadedCaptureState) {
		if (viewport && viewport !== snapshot.viewport) viewport.dispose();
		result = snapshot.result; run = snapshot.run; provenance = snapshot.provenance; artifactSha256 = snapshot.artifactSha256;
		viewport = snapshot.viewport; ready = snapshot.ready; saved = snapshot.saved; picked = snapshot.picked;
	}
	async function mountViewport(request: number, input: Parameters<typeof PreparedSceneViewport.mount>[1]) {
		const previousMount = pendingViewportMount;
		if (previousMount) await previousMount.catch(() => null);
		if (request !== generation || !viewportHost) return null;
		const mount = PreparedSceneViewport.mount(viewportHost, input).then((nextViewport) => {
			if (request !== generation) {
				nextViewport.dispose();
				return null;
			}
			return nextViewport;
		});
		pendingViewportMount = mount;
		try { return await mount; }
		finally { if (pendingViewportMount === mount) pendingViewportMount = null; }
	}
	async function stageRegisteredCapture(event: Event) {
		const id = (event.currentTarget as HTMLSelectElement).value;
		invalidateStaging();
		const request = stagingGeneration;
		selectedCaptureId = id;
		sourceFile = null; sidecarFile = null; error = ''; notice = '';
		if (!id) return;
		const item = registeredCaptures.find((capture) => capture.id === id);
		if (!item) return;
		const requestController = new AbortController();
		stagingController = requestController;
		try {
			const response = await fetch(item.url, { cache: 'no-store', signal: requestController.signal });
			if (!response.ok) throw new Error('Registered capture is unavailable or no longer matches its catalog hash.');
			const bytes = await response.arrayBuffer();
			if (request !== stagingGeneration || requestController.signal.aborted) return;
			sourceFile = new File([bytes], item.label, { type: 'application/octet-stream' });
			sidecarFile = new File([JSON.stringify(item.provenance)], `${item.id}.provenance.json`, { type: 'application/json' });
			notice = `${item.label} staged. The app will verify its recorded artifact hash again before parsing.`;
		} catch (cause) {
			if (request !== stagingGeneration || requestController.signal.aborted) return;
			sourceFile = null; sidecarFile = null;
			error = cause instanceof Error ? cause.message : 'Registered capture could not be staged.';
		} finally {
			if (request === stagingGeneration) stagingController = null;
		}
	}

	async function loadModel() {
		if (!sourceFile || !sidecarFile || busy) return;
		const file = sourceFile;
		const sidecar = sidecarFile;
		const request = ++generation;
		controller?.abort();
		controller = new AbortController();
		loadSnapshot = snapshotLoadedState();
		busy = true; loadStatus = 'Checking provenance and artifact hash…'; error = ''; notice = '';
		loadStartedAt = performance.now();
		const heapBefore = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize ?? null;
		try {
			const manifest = JSON.parse(await readBoundedJsonText(sidecar, 'Provenance sidecar')) as unknown;
			const admitted = await admitE4File(file, manifest);
			if (request !== generation) return;
			const workerStarted = performance.now();
			loadStatus = 'Starting E4 import worker…';
			const imported = await loadE4InWorker(admitted.buffer, file.name, controller.signal, (progress) => {
				if (request === generation) loadStatus = progress.message;
			});
			const workerWallMs = performance.now() - workerStarted;
			if (request !== generation) return;
			if (imported.encodingContract?.profile !== admitted.provenance.artifact.profile) throw new Error('BOMC encoding profile does not match the admitted provenance profile.');
			provenance = admitted.provenance;
			artifactSha256 = admitted.artifactSha256;
			result = imported;
			const id = crypto.randomUUID();
			run = {
				schemaVersion: 1, id, loadAttemptId: id, engine: 'e4', modelId: admitted.provenance.model.id, profile: admitted.provenance.artifact.profile,
				fileName: file.name, artifactSha256: admitted.artifactSha256, createdAt: new Date().toISOString(), status: 'loading',
				provenance: admitted.provenance,
				consumer: { commitSha: build.commit, sourceTreeSha256: build.sourceSha256, dirty: build.dirty, version: build.version },
				environment: { userAgent: navigator.userAgent, language: navigator.language, platform: navigator.platform, hardwareConcurrency: navigator.hardwareConcurrency, deviceMemoryGiB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, devServer: import.meta.env.DEV },
				measurements: {
					fileBytes: file.size, sourceBytes: admitted.provenance.model.sourceBytes ?? null,
					sizeRatio: admitted.provenance.model.sourceBytes ? file.size / admitted.provenance.model.sourceBytes : null,
					admissionMs: admitted.admissionMs, fileReadMs: admitted.fileReadMs,
					parseDecodeMs: null, adaptationMs: null, workerTotalMs: imported.diagnostics.timings.totalReadyMs,
					workerRoundTripMs: workerWallMs, firstFrameFromLoadMs: null, readyFromLoadMs: null,
					faces: imported.counts.faces, vertices: imported.preparedRuntimeScene.totalVertices ?? null,
					entities: null, geometryBuffers: imported.preparedRuntimeScene.meshes.length,
					drawGroups: imported.preparedRuntimeScene.groups.length, instances: imported.counts.instances,
					drawInstances: imported.preparedRuntimeScene.groups.reduce((sum, group) => sum + group.matrices.length / 16, 0),
					triangles: imported.diagnostics.triangles, materials: imported.appearance.materials.length,
					textures: imported.appearance.assets.length, texturePayloadBytes: imported.appearance.assets.reduce((sum, asset) => sum + asset.bytes.byteLength, 0),
					typedArrayBytes: estimateTypedArrayBytes(imported.preparedRuntimeScene), heapBeforeBytes: heapBefore, totalGpuMemoryBytes: null,
					sceneCount: imported.scenes.length, clipPlaneCount: imported.clipPlanes?.length ?? 0
				},
				diagnostics: {
					bomc: imported.diagnostics, encodingContract: imported.encodingContract ?? null, instrumentManifest: build,
					timingDefinitions: {
						admissionMs: 'Caller policy validation, artifact SHA-256 verification and BOMC 1.2 header check; file reading is recorded separately.',
						fileReadMs: 'File.arrayBuffer duration; excludes hash verification.',
						parseDecodeMs: 'Unavailable separately in this consumer run; no subphase sum is presented as a wall-clock parse duration.',
					adaptationMs: 'Unavailable separately in this consumer run; importer runtime preparation remains visible in BOMC diagnostics.',
					workerTotalMs: 'BOMC loader native totalReadyMs inside the worker.',
					workerRoundTripMs: 'Worker request to transferred parse result; includes worker startup and transfer.',
					firstFrameAfterBuildMs: 'Viewport start to first observed renderer frame.',
					texturesSettledAfterBuildMs: 'Viewport start to first frame after requested textures settle, including decode failures.',
					firstFrameFromLoadMs: 'Main-thread load request to first observed renderer frame.',
					readyFromLoadMs: 'Main-thread load request to first frame after requested textures settle.',
					frame: 'Renderer observations are CPU submission/counters, not GPU frame time or FPS.'
					},
					limitations: ['E4 remains candidate_pending_cross_model_validation.', 'Recorded provenance is not an authenticated producer signature.', 'GPU total memory is unavailable; parse/decode and adaptation wall times are not separately isolated by this app worker.'],
					measurementDefinitions: {
						entities: 'Unavailable: BOMC 1.2 does not record a native source entity total.',
						instances: 'Native BOMC instance-section count; distinct from material draw instances.'
					}
				},
				renderer: null, warnings: [], error: null, screenshot: null
			};
			ready = false; saved = false; picked = null;
			await tick();
			if (request !== generation || !viewportHost) return;
			const activeScene = imported.scenes.find((scene) => scene.id === imported.activeSceneId) ?? imported.scenes[0];
			buildStartedAt = performance.now();
			const nextViewport = await mountViewport(request, {
				scene: imported.preparedRuntimeScene, appearance: imported.appearance,
				scenes: imported.scenes, activeSceneId: activeScene?.id, clipPlanes: imported.clipPlanes,
				encodingProfile: imported.encodingContract?.profile
			});
			if (!nextViewport) return;
			nextViewport.setScene(activeScene ?? null);
			nextViewport.setViewMode(viewMode);
			nextViewport.setOnPick((item) => picked = item);
			nextViewport.setOnReady((observation) => {
				if (request !== generation || !run) return;
				const renderer: RendererEvidence = {
					capturedAt: new Date().toISOString(),
					firstFrameAfterBuildMs: observation.firstFrameAtMs === null ? null : Math.max(0, observation.firstFrameAtMs - buildStartedAt),
					firstFrameAtMs: observation.firstFrameAtMs,
					readyAtMs: observation.readyAtMs,
					texturesSettledAfterBuildMs: observation.readyAtMs === null ? null : Math.max(0, observation.readyAtMs - buildStartedAt),
					ready: observation.readyAtMs !== null,
					backend: observation.backend, camera: observation.camera ?? null, viewport: observation.viewport,
					scene: observation.scene ?? {}, renderer: observation.renderer ?? {}, resources: observation.resources ?? {}, appearance: observation.appearance ?? {}, frame: {}
				};
				run = { ...run, status: 'ready', renderer, measurements: {
					...run.measurements,
					firstFrameFromLoadMs: observation.firstFrameAtMs === null ? null : Math.max(0, observation.firstFrameAtMs - loadStartedAt),
					readyFromLoadMs: observation.readyAtMs === null ? null : Math.max(0, observation.readyAtMs - loadStartedAt)
				} };
				ready = renderer.ready;
			});
			const previousViewport = loadSnapshot?.viewport;
			viewport = nextViewport;
			if (previousViewport && previousViewport !== nextViewport) previousViewport.dispose();
			loadSnapshot = null;
		} catch (cause) {
			if (request === generation && !(cause instanceof DOMException && cause.name === 'AbortError')) {
				if (loadSnapshot) restoreLoadedState(loadSnapshot);
				error = cause instanceof Error ? cause.message : 'The E4 model could not be opened.';
			}
		} finally {
			if (request === generation) { busy = false; loadSnapshot = null; }
		}
	}

	function setMode(mode: ViewMode) { viewMode = mode; viewport?.setViewMode(mode); }
	function saveObservation() {
		if (!run || run.status !== 'ready' || !run.renderer?.ready || !viewport) return;
		const observation = createRunObservation(run, viewport.captureWithObservation());
		// Keep the new capture before touching browser storage so export survives quota errors.
		run = observation; saved = false;
		try { saveRun(observation); saved = true; error = ''; notice = `Saved observation ${observation.id}.`; }
		catch (cause) { error = cause instanceof Error ? `Observation is ready to export, but browser storage could not save it: ${cause.message}` : 'Observation is ready to export, but browser storage could not save it.'; }
	}
	function downloadRun() {
		if (!run) return;
		if (!run.screenshot && run.status === 'ready' && run.renderer?.ready && viewport) {
			try { run = createRunObservation(run, viewport.captureWithObservation()); saved = false; }
			catch (cause) { error = cause instanceof Error ? cause.message : 'The current viewport could not be captured.'; return; }
		}
		const blob = new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob); const link = document.createElement('a');
		link.href = url; link.download = `${run.id}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	function cancelLoad() {
		generation += 1; controller?.abort(); controller = null; busy = false;
		if (loadSnapshot) restoreLoadedState(loadSnapshot); else clearLoadedState();
		loadSnapshot = null; loadStatus = 'Model load cancelled.'; notice = ''; error = 'Model load cancelled.';
	}
	function unload() { cancelLoad(); }
	function estimateTypedArrayBytes(scene: AdaptedBomcResult['preparedRuntimeScene']) {
		let bytes = 0;
		for (const mesh of scene.meshes) bytes += mesh.positions.byteLength + (mesh.normals?.byteLength ?? 0) + (mesh.uvs?.byteLength ?? 0);
		for (const group of scene.groups) bytes += group.indices.byteLength + group.matrices.byteLength + (group.batchPositions?.byteLength ?? 0) + (group.batchNormals?.byteLength ?? 0) + (group.batchUvs?.byteLength ?? 0);
		for (const edge of [...(scene.edgeSets ?? []), ...(scene.solidEdgeSets ?? [])]) bytes += edge.positions.byteLength + edge.flags.byteLength + edge.matrices.byteLength;
		return bytes;
	}
	onDestroy(() => { generation += 1; controller?.abort(); viewport?.dispose(); });
</script>

<svelte:head><title>Benchmark E4 capture</title><meta name="description" content="Record a verified E4 rendering observation." /></svelte:head>

<main data-app="benchmark-capture">
	<header class="topbar"><a href="/" class="brand">Sibambo <small>BENCHMARK</small></a><nav aria-label="Benchmark navigation"><a href="/">Dataset and evaluations</a><a href="/capture" aria-current="page">E4 capture</a></nav><output data-testid="build-fingerprint">{build.sourceSha256}</output></header>
	<section class="toolbar">
		<label>Registered E4 capture<select value={selectedCaptureId} onchange={stageRegisteredCapture}><option value="">Choose a local capture</option>{#each registeredCaptures as capture}<option value={capture.id}>{capture.label} · {capture.provenance.artifact.profile}</option>{/each}</select></label>
		<label>BOMC 1.2 file<input bind:this={sourceInput} type="file" accept=".bomc,application/octet-stream" onchange={stageSource} /></label>
		<label>Provenance sidecar<input bind:this={sidecarInput} type="file" accept=".json,application/json" onchange={stageSidecar} /></label>
		<button type="button" onclick={loadModel} disabled={busy || !sourceFile || !sidecarFile}>{busy ? 'Importing…' : 'Verify and load'}</button>
		{#if busy}<button type="button" class="secondary" onclick={cancelLoad}>Cancel</button><output>{loadStatus}</output>{/if}
		{#if result}<span class="divider"></span><button type="button" onclick={() => viewport?.fit()}>Fit</button><button type="button" onclick={() => viewport?.view('top')}>Top</button><button type="button" onclick={() => viewport?.view('front')}>Front</button><button type="button" onclick={() => viewport?.view('iso')}>Iso</button><label>Display<select value={viewMode} onchange={(event) => setMode((event.currentTarget as HTMLSelectElement).value as ViewMode)}><option value="solid">Solid</option><option value="xray">X-Ray</option><option value="wireframe">Wireframe</option></select></label><button type="button" onclick={saveObservation} disabled={!ready}>Capture and save</button><button type="button" onclick={downloadRun} disabled={!ready || !run}>Download JSON</button><button type="button" class="secondary" onclick={unload}>Unload</button>{/if}
	</section>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if notice}<p class="notice" role="status">{notice}</p>{/if}
	{#if result && run}
		<section class="run-bar"><strong>{provenance?.model.id}</strong><span>{run.profile.toUpperCase()} · E4 · {result.diagnostics.version}</span><span>{result.counts.faces.toLocaleString()} faces · {result.counts.instances.toLocaleString()} instances · {result.counts.meshes.toLocaleString()} meshes</span><span class:ready>{ready ? 'Renderer ready' : 'Preparing viewport'}</span><span>{saved ? 'Saved locally' : 'Not saved'}</span><a href={`/?run=${encodeURIComponent(run.id)}`}>Evaluate this run →</a></section>
		<div class="workspace"><div class="viewport" bind:this={viewportHost} aria-label="Benchmark model viewport"></div><aside><h1>Rendering observation</h1><p>Record a separate run after the first frame and requested textures settle. Importing a file alone does not create a saved run.</p><dl><dt>Artifact SHA-256</dt><dd>{artifactSha256}</dd><dt>Consumer fingerprint</dt><dd>{build.sourceSha256}</dd><dt>Producer record</dt><dd>{provenance?.producer.label} · {provenance?.capture.method}</dd><dt>Source model hash</dt><dd>{provenance?.model.sourceSha256 ?? 'Unavailable'}</dd><dt>Source edges</dt><dd>{result.preparedRuntimeScene.edgeSets?.length ?? 0} sets · {result.preparedRuntimeScene.solidEdgeSets?.length ?? 0} Solid sets</dd><dt>Textures</dt><dd>{result.appearance.assets.length} assets · {result.diagnostics.textures} references</dd></dl>{#if picked}<section class="pick"><h2>Picked source geometry</h2><dl><dt>Mesh / definition</dt><dd>{picked.sourceMeshIndex} / {picked.definitionIndex}</dd><dt>Occurrence</dt><dd>{picked.occurrenceHandle ?? picked.occurrenceIndex ?? 'Unavailable'}</dd><dt>Source face</dt><dd>{picked.sourceFaceIndex ?? 'Unavailable'}</dd></dl></section>{/if}<details><summary>Importer diagnostics</summary><pre>{JSON.stringify({ encodingContract: result.encodingContract, timings: result.diagnostics.timings, coverage: result.diagnostics.coverage, occurrences: result.diagnostics.occurrences }, null, 2)}</pre></details></aside></div>
	{:else}
		<section class="empty"><p class="eyebrow">E4 · RESEARCH INSTRUMENT</p><h1>Record a verified rendering observation</h1><p>Benchmark accepts E4 BOMC 1.2 files only on this route. Upload the matching provenance sidecar or choose a registered capture; the app verifies engine policy, profile, byte count, and artifact SHA-256 before dispatching the E4-only worker.</p><p class="catalog-status" role="status">{catalogStatus}</p><p>Runs are created in memory after import and are saved only when you choose “Capture and save.” Dataset export and evaluation remain available from the dataset page. Historical E1–E3 capture routes are available from the Benchmark workspace list; original exporter parity remains pending.</p></section>
	{/if}
</main>

<style>
	:global(body) { margin: 0; color: #202933; background: #f4f6f8; font: 14px system-ui, sans-serif; }
	main[data-app="benchmark-capture"] { min-height: 100dvh; display: flex; flex-direction: column; }
	.topbar { min-height: 52px; display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0 1rem; background: #fff; border-bottom: 1px solid #dfe4e8; }.brand { color: #202a34; font-weight: 750; text-decoration: none; }.brand small { margin-left: .45rem; color: #8a2841; font-size: .68rem; letter-spacing: .08em; }nav { display: flex; gap: 1rem; }a { color: #555f69; }output { max-width: 26vw; overflow-wrap: anywhere; color: #73808b; font: 10px ui-monospace, monospace; }
	.toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; padding: .65rem 1rem; background: #fff; border-bottom: 1px solid #dfe4e8; }label { display: inline-flex; align-items: center; gap: .4rem; color: #505a64; font-size: 12px; }input { max-width: 220px; font: 12px system-ui, sans-serif; }button, select { min-height: 30px; border: 1px solid #c8ced5; border-radius: 5px; padding: .3rem .55rem; color: #25313b; background: #fff; font: inherit; }button { cursor: pointer; }button:disabled { opacity: .5; cursor: default; }.secondary { color: #59636d; }.divider { height: 22px; border-left: 1px solid #dfe4e8; }
	.run-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem 1rem; padding: .55rem 1rem; color: #54616d; background: #edf1f4; font-size: 12px; }.run-bar strong { color: #27313a; }.run-bar .ready { color: #28784f; }.error,.notice { margin: .5rem 1rem; padding: .65rem .8rem; border-radius: 6px; }.error { color: #8b2439; background: #fff0f2; border: 1px solid #edc1ca; }.notice { color: #246c48; background: #effaf3; border: 1px solid #bfdfcc; }
	.workspace { flex: 1; min-height: 440px; display: grid; grid-template-columns: minmax(0,1fr) 310px; }.viewport { min-height: 440px; background: #f3f5f7; }.workspace aside { overflow: auto; padding: 1rem; border-left: 1px solid #dfe4e8; background: #fff; }.workspace h1,.empty h1 { margin: 0 0 .6rem; font-size: 1.25rem; }.workspace p,.empty p { color: #596570; line-height: 1.55; }.workspace dl,.pick dl { display: grid; grid-template-columns: 105px minmax(0,1fr); gap: .4rem .65rem; font-size: 11px; }.workspace dt { color: #77838e; }.workspace dd { min-width: 0; margin: 0; overflow-wrap: anywhere; color: #34404b; }.pick { margin-top: 1rem; padding-top: .5rem; border-top: 1px solid #e4e8eb; }.pick h2 { font-size: 13px; }details { margin-top: 1rem; }pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 10px; }
	.empty { width: min(690px, calc(100% - 3rem)); margin: 11vh auto; padding: 2rem; background: #fff; border: 1px solid #dfe4e8; border-radius: 12px; }.empty .eyebrow { color: #8a2841; font-size: .75rem; font-weight: 750; letter-spacing: .09em; }.catalog-status { color: #69757f; font-size: 12px; }
	@media(max-width:780px) { .workspace { grid-template-columns: 1fr; }.workspace aside { border-left: 0; border-top: 1px solid #dfe4e8; }.run-bar { align-items: flex-start; flex-direction: column; } }
</style>
