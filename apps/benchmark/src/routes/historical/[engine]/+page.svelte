<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { page } from '$app/state';
	import type { BenchmarkRun, RendererEvidence } from '$lib/research/types';
	import { admitHistoricalFile } from '$lib/research/historical-admission';
	import { loadHistoricalInWorker } from '$lib/research/historical-worker-client';
	import type { HistoricalEngine } from '$lib/research/historical-import';
	import { saveRun } from '$lib/research/dataset';
	import { createRunObservation } from '$lib/research/observations';
	import { readBoundedJsonText } from '@sibambo/provenance';
	import { PreparedSceneViewport, type ViewMode } from '@sibambo/viewport';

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

	function stageSource(event: Event) { sourceFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null; error = ''; notice = ''; }
	function stageSidecar(event: Event) { sidecarFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null; error = ''; notice = ''; }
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
		const mount = PreparedSceneViewport.mount(viewportHost, input).then((nextViewport) => {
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
	<header class="topbar"><a href="/" class="brand">Sibambo <small>BENCHMARK</small></a><nav aria-label="Benchmark navigation"><a href="/">Dataset and evaluations</a><a href="/capture">E4 capture</a></nav><output data-testid="build-fingerprint">{build.sourceSha256}</output></header>
	<section class="toolbar">
		<label>Historical engine<select value={engine ?? ''} onchange={(event) => { const next = (event.currentTarget as HTMLSelectElement).value; if (['e1', 'e2', 'e3'].includes(next)) location.href = `/historical/${next}`; }}><option value="e1">E1 · Tiered JSON 2.0</option><option value="e2">E2 · Canonical JSON v3</option><option value="e3">E3 · CleanPKG 1.0</option></select></label>
		<label>Artifact<input bind:this={sourceInput} type="file" accept={engine === 'e1' ? '.json,application/json' : engine === 'e2' ? '.json,.gz,application/json,application/gzip' : '.cleanpkg,application/octet-stream'} onchange={stageSource} disabled={busy || !engine} /></label>
		<label>Provenance sidecar<input bind:this={sidecarInput} type="file" accept=".json,application/json" onchange={stageSidecar} disabled={busy || !engine} /></label>
		<button type="button" onclick={loadModel} disabled={busy || !sourceFile || !sidecarFile || !engine}>{busy ? 'Importing…' : 'Verify and load'}</button>
		{#if busy}<button type="button" class="secondary" onclick={cancelLoad}>Cancel</button><output>{loadStatus}</output>{/if}
		{#if result}<span class="divider"></span><button type="button" onclick={() => viewport?.fit()}>Fit</button><button type="button" onclick={() => viewport?.view('top')}>Top</button><button type="button" onclick={() => viewport?.view('front')}>Front</button><button type="button" onclick={() => viewport?.view('iso')}>Iso</button><label>Display<select value={viewMode} onchange={(event) => setMode((event.currentTarget as HTMLSelectElement).value as ViewMode)}><option value="solid">Solid</option><option value="xray">X-Ray</option><option value="wireframe">Wireframe</option></select></label><button type="button" onclick={saveObservation} disabled={!ready}>Capture and save</button><button type="button" onclick={downloadRun} disabled={!ready || !run}>Download JSON</button><button type="button" class="secondary" onclick={unload}>Unload</button>{/if}
	</section>
	{#if error}<p class="error" role="alert">{error}</p>{/if}{#if notice}<p class="notice" role="status">{notice}</p>{/if}
	{#if !engine}<p class="error" role="alert">Choose a registered historical engine route (E1, E2, or E3).</p>
	{:else if result && run}
		<section class="run-bar"><strong>{run.modelId}</strong><span>{run.profile.toUpperCase()} · {engine.toUpperCase()}</span><span>{result.counts.faces.toLocaleString()} faces · {result.counts.instances?.toLocaleString() ?? 'N/A'} native instances</span><span class:ready>{ready ? 'Renderer ready' : 'Preparing viewport'}</span><span>{saved ? 'Saved locally' : 'Not saved'}</span><a href="/">Open the dataset →</a></section>
		<div class="workspace"><div class="viewport" bind:this={viewportHost} aria-label="Historical model viewport"></div><aside><h1>{engineNames[engine]} rendering observation</h1><p>Historical geometry is admitted from a hash-bound sidecar and parsed by this app's worker. A rendered observation is saved only when you choose “Capture and save.”</p><dl><dt>Artifact SHA-256</dt><dd>{run.artifactSha256}</dd><dt>Historical producer</dt><dd>{run.provenance?.producer.commitSha}</dd><dt>App build</dt><dd>{build.sourceSha256}</dd><dt>Source format</dt><dd>{result.diagnostics.format} · {result.diagnostics.sourceProfile}</dd><dt>Geometry buffers</dt><dd>{result.preparedRuntimeScene.meshes.length}</dd><dt>Textures</dt><dd>{result.appearance.assets.length} assets · {result.diagnostics.textureReferences} references</dd></dl>{#if result.diagnostics.limitations.length}<details open><summary>Evidence limits</summary><ul>{#each result.diagnostics.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>{/if}<details><summary>Importer diagnostics</summary><pre>{JSON.stringify(result.diagnostics, null, 2)}</pre></details></aside></div>
	{:else}<section class="empty"><p class="eyebrow">E1–E3 · HISTORICAL BENCHMARK</p><h1>{engineNames[engine]}</h1><p>Upload a historical artifact with its matching provenance sidecar. The selected engine, byte count, SHA-256, producer identity, profile, and format family are checked before the app-owned worker parses it.</p><p>{engine === 'e2' ? 'Canonical v3 JSON may be gzip-compressed; bounded inflation is performed in the worker.' : engine === 'e3' ? 'CleanPKG ZIP content is opened and decoded by the Benchmark-owned CleanPKG adapter.' : 'Tiered JSON schema 2.0 accepts the Visual, Standard, or Full export profile.'}</p><p class="limitations">Historical exporter captures are still required for parity review. Synthetic adapter tests establish parser behavior only.</p></section>{/if}
</main>

<style>
	:global(body){margin:0;background:#f3f5f6;color:#17252a;font:14px system-ui,sans-serif}.topbar{height:52px;display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:0 1rem;background:#fff;border-bottom:1px solid #dfe4e8}.brand{color:#1e3531;font-weight:750;text-decoration:none}.brand small{margin-left:.4rem;color:#16806d;font-size:.68rem;letter-spacing:.08em}nav{display:flex;gap:1rem}a{color:#49645f}.topbar output{max-width:28vw;overflow-wrap:anywhere;color:#73808b;font:10px ui-monospace,monospace}.toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;padding:.65rem 1rem;background:#fff;border-bottom:1px solid #dfe4e8}.toolbar label{display:inline-flex;align-items:center;gap:.4rem;color:#505a64;font-size:12px}input,select,button{min-height:30px;border:1px solid #c8ced5;border-radius:5px;padding:.3rem .55rem;color:#25313b;background:#fff;font:inherit}.toolbar label input{max-width:230px;font-size:12px}.toolbar button{cursor:pointer}.toolbar button:disabled{opacity:.5;cursor:default}.secondary{color:#59636d}.divider{height:22px;border-left:1px solid #dfe4e8}.run-bar{display:flex;flex-wrap:wrap;gap:.5rem 1rem;padding:.6rem 1rem;color:#56636b;background:#edf1f4;font-size:12px}.run-bar strong{color:#27313a}.ready{color:#28784f}.workspace{min-height:calc(100dvh - 105px);display:grid;grid-template-columns:minmax(0,1fr) 355px}.viewport{min-height:490px;background:#f3f5f6}.workspace aside{overflow:auto;padding:1rem;border-left:1px solid #dfe4e8;background:#fff}.workspace h1,.empty h1{margin:.15rem 0 .65rem;font-size:1.35rem}.workspace p,.empty p{color:#637078;line-height:1.55}.workspace dl{display:grid;grid-template-columns:115px 1fr;gap:.4rem .6rem;font-size:11px}.workspace dt{color:#839097}.workspace dd{margin:0;overflow-wrap:anywhere;color:#39474f}.workspace details{margin-top:.85rem}.workspace pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px}.empty{width:min(680px,calc(100% - 3rem));margin:10vh auto;padding:2rem;background:#fff;border:1px solid #dfe4e8;border-radius:12px}.eyebrow{color:#16806d;font-size:10px;font-weight:800;letter-spacing:.13em}.limitations{padding:.7rem;background:#fff9ec;border-left:3px solid #c39435;font-size:12px}.error,.notice{margin:.5rem 1rem;padding:.65rem .8rem;border-radius:6px}.error{color:#8b2439;background:#fff0f2;border:1px solid #edc1ca}.notice{color:#246c48;background:#effaf3;border:1px solid #bfdfcc}@media(max-width:820px){.workspace{grid-template-columns:1fr}.workspace aside{border-left:0;border-top:1px solid #dfe4e8}.workspace aside{overflow:visible}}
</style>
