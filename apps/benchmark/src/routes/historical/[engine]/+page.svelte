<script lang="ts">
	import { beforeNavigate, goto } from '$app/navigation';
	import { onDestroy, onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';
	import type { BenchmarkRun, RendererEvidence } from '$lib/research/types';
	import ComparisonProfile from '$lib/research/ComparisonProfile.svelte';
	import { assertActiveDecoded, type ActiveProfile } from '$lib/research/dual-profile';
	import { admitHistoricalFile } from '$lib/research/historical-admission';
	import { loadHistoricalInWorker } from '$lib/research/historical-worker-client';
	import type { HistoricalEngine } from '$lib/research/historical-import';
	import { saveRun } from '$lib/research/dataset';
	import { createRunObservation } from '$lib/research/observations';
	import { responsiveToolbar } from '$lib/research/responsive-toolbar';
	import { loadedModelTabTitle as resolveLoadedModelTabTitle } from '$lib/model-tab-title';
	import { readBoundedJsonText } from '@sibambo/provenance';
	import { legacyViewModeFromDisplayState } from '@sibambo/viewport/display-state';
	import type { FaceStyle, PreparedSceneViewport, ViewEffects, ViewMode } from '@sibambo/viewport';

	let { active = false, comparisonProfile = 'exact' }: { active?: boolean; comparisonProfile?: ActiveProfile } = $props();
	const admissionSelection = $derived(active ? { profile: comparisonProfile } : undefined);
	const build = __SIBAMBO_APP_BUILD__;
	const engine = $derived(['e1', 'e2', 'e3'].includes(page.params.engine ?? '') ? page.params.engine as HistoricalEngine : null);
	const defaultTitle = $derived(engine ? `${engine.toUpperCase()} ${active ? 'comparison' : 'historical capture'} · Benchmark` : 'Historical capture · Benchmark');
	const engineNames: Record<HistoricalEngine, string> = { e1: 'Tiered JSON 2.0 / Evolution 2.2', e2: 'Canonical JSON v3 / Evolution 3.1', e3: 'CleanPKG 1.0 / Evolution 1.1' };
	type LoadedHistoricalState = {
		result: Awaited<ReturnType<typeof loadHistoricalInWorker>> | null; run: BenchmarkRun | null;
		modelTabTitle: string | null; viewport: PreparedSceneViewport | null; ready: boolean; saved: boolean; hostChildren: Node[];
		loadStartedAt: number; buildStartedAt: number; sceneId: string | null;
	};
	let sourceFile = $state<File | null>(null);
	let sidecarFile = $state<File | null>(null);
	let result = $state.raw<Awaited<ReturnType<typeof loadHistoricalInWorker>> | null>(null);
	let run = $state.raw<BenchmarkRun | null>(null);
	let modelTabTitle = $state<string | null>(null);
	let viewport = $state.raw<PreparedSceneViewport | null>(null);
	let viewportHost = $state<HTMLDivElement | null>(null);
	let sourceInput: HTMLInputElement;
	let sidecarInput: HTMLInputElement;
	let busy = $state(false);
	let ready = $state(false);
	let saved = $state(false);
	let faceStyle = $state<FaceStyle>('shaded-textures');
	let viewEffects = $state<ViewEffects>({ xray: false, ambientOcclusion: false });
	let viewMode = $state<ViewMode>('solid');
	let sceneId = $state<string | null>(null);
	let loadStatus = $state('Choose one artifact file to begin.');
	let error = $state('');
	let notice = $state('');
	let controller: AbortController | null = null;
	let generation = 0;
	let pendingViewportMount: Promise<PreparedSceneViewport | null> | null = null;
	let loadSnapshot: LoadedHistoricalState | null = null;
	let loadStartedAt = 0;
	let buildStartedAt = 0;
	let heapBefore: number | null = null;
	let evidenceExpanded = $state(true);

	onMount(() => {
		const phoneLayout = window.matchMedia('(max-width: 700px)');
		const syncEvidenceSheet = () => evidenceExpanded = !phoneLayout.matches;
		syncEvidenceSheet();
		phoneLayout.addEventListener('change', syncEvidenceSheet);
		return () => phoneLayout.removeEventListener('change', syncEvidenceSheet);
	});

	beforeNavigate(({ cancel }) => {
		if (!saved && (sourceFile || sidecarFile || result || run) && !window.confirm('Leave Historical capture? The staged files and unsaved observation will be cleared from this page.')) cancel();
	});

	function stageSource(event: Event) { sourceFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null; sidecarFile = null; if (sidecarInput) sidecarInput.value = ''; error = ''; notice = ''; }
	function stageSidecar(event: Event) { sidecarFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null; error = ''; notice = ''; }
	function clearLoadedState() {
		viewport?.dispose(); viewport = null;
		result = null; run = null;
		modelTabTitle = null;
		sceneId = null;
		ready = false; saved = false;
	}
	function snapshotLoadedState(): LoadedHistoricalState {
			return { result, run, modelTabTitle, viewport, ready, saved, hostChildren: viewportHost ? Array.from(viewportHost.childNodes) : [], loadStartedAt, buildStartedAt, sceneId };
	}
	function restoreLoadedState(snapshot: LoadedHistoricalState) {
		if (viewport && viewport !== snapshot.viewport) viewport.dispose();
		result = snapshot.result; run = snapshot.run; modelTabTitle = snapshot.modelTabTitle; viewport = snapshot.viewport; ready = snapshot.ready; saved = snapshot.saved;
			loadStartedAt = snapshot.loadStartedAt; buildStartedAt = snapshot.buildStartedAt; sceneId = snapshot.sceneId;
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
	async function waitForViewportLayout(request: number) {
		for (let frame = 0; frame < 5; frame += 1) {
			if (request !== generation) return false;
			const bounds = viewportHost?.getBoundingClientRect();
			if (bounds && bounds.width > 0 && bounds.height > 0) return true;
			await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
		}
		return false;
	}
	async function matchSidecarToCurrentRun() {
		if (!engine || !run || !result || !sourceFile || !sidecarFile || busy) return;
		if (saved) { notice = 'This observation is already saved and cannot be changed. Open the model file again to create a new observation with this source record.'; return; }
		busy = true; error = ''; notice = '';
		try {
			const manifest = JSON.parse(await readBoundedJsonText(sidecarFile, 'Provenance sidecar')) as unknown;
			const admitted = await admitHistoricalFile(sourceFile, engine, manifest, admissionSelection);
			if (!admitted.provenance) throw new Error(admitted.evidenceIssue ?? 'The selected source record did not match.');
			if (admitted.artifactSha256 !== run.artifactSha256) throw new Error('This source record does not match the model currently loaded.');
				const artifactProfile = result.diagnostics.sourceProfile;
			if (artifactProfile !== admitted.provenance.artifact.profile) throw new Error('The artifact profile does not match the provenance record.');
			const limitations = Array.isArray(run.diagnostics.limitations) ? run.diagnostics.limitations.filter((item) => typeof item === 'string' && !item.startsWith('File-only evidence') && !item.startsWith('Recorded provenance')) as string[] : [];
			run = {
				...run, modelId: admitted.provenance.model.id, profile: admitted.provenance.artifact.profile,
				provenance: admitted.provenance, evidenceLevel: 'provenance-matched',
				measurements: { ...run.measurements, sourceBytes: admitted.provenance.model.sourceBytes ?? null, sizeRatio: admitted.provenance.model.sourceBytes ? sourceFile.size / admitted.provenance.model.sourceBytes : null },
				diagnostics: { ...run.diagnostics, limitations: [...limitations, 'Recorded provenance is operator-attested metadata, not an authenticated producer signature.'] },
				warnings: run.warnings.filter((warning) => !warning.startsWith('Provenance sidecar not matched:'))
			};
			notice = 'Source record matched. This does not authenticate the producer or certify model output.';
		} catch (cause) {
			notice = `File-only evidence is unchanged. ${cause instanceof Error ? cause.message : 'The provenance sidecar could not be matched.'}`;
		} finally { busy = false; }
	}
	async function loadModel() {
		if (!engine || !sourceFile || busy) return;
		if (run && !saved && !window.confirm('Replace the current unsaved observation?')) return;
		const file = sourceFile;
		const sidecar = sidecarFile;
		const request = ++generation;
		controller?.abort();
		controller = new AbortController();
		const previousState = snapshotLoadedState();
		loadSnapshot = previousState;
		busy = true; error = ''; notice = ''; loadStatus = 'Checking artifact format and hash…';
		loadStartedAt = performance.now();
		heapBefore = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize ?? null;
		try {
			let manifest: unknown;
			let evidenceIssue: string | null = null;
			if (sidecar) {
				try { manifest = JSON.parse(await readBoundedJsonText(sidecar, 'Provenance sidecar')) as unknown; }
				catch (cause) { evidenceIssue = cause instanceof Error ? cause.message : 'The provenance sidecar could not be read.'; }
			}
			const admitted = await admitHistoricalFile(file, engine, manifest, admissionSelection);
			evidenceIssue ??= admitted.evidenceIssue;
			if (request !== generation) return;
			loadStatus = 'Starting the Benchmark import worker…';
			const workerStartedAt = performance.now();
				const workerProfile = admitted.profile;
			const imported = await loadHistoricalInWorker(admitted.buffer, engine, workerProfile, file.name, controller.signal, (progress) => {
				if (request === generation) loadStatus = progress.message;
			});
			const workerRoundTripMs = performance.now() - workerStartedAt;
			if (request !== generation) return;
				const artifactProfile = imported.diagnostics.sourceProfile;
			if (active) assertActiveDecoded(admitted.provenance, artifactProfile, imported.diagnostics.sourceTreeSha256);
			let matchedProvenance = admitted.provenance;
			if (matchedProvenance && artifactProfile !== matchedProvenance.artifact.profile) {
				evidenceIssue = 'The artifact profile does not match the provenance record.';
				matchedProvenance = null;
			}
			result = imported;
			const id = crypto.randomUUID();
			run = {
				schemaVersion: 1, id, loadAttemptId: id, engine, modelId: matchedProvenance?.model.id ?? 'unknown', profile: artifactProfile,
				fileName: file.name, artifactSha256: admitted.artifactSha256, createdAt: new Date().toISOString(), status: 'loading',
				provenance: matchedProvenance, evidenceLevel: matchedProvenance ? 'provenance-matched' : 'file-only',
				consumer: { commitSha: build.commit, sourceTreeSha256: build.sourceSha256, dirty: build.dirty, version: build.version },
				environment: { userAgent: navigator.userAgent, language: navigator.language, platform: navigator.platform, hardwareConcurrency: navigator.hardwareConcurrency, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, devServer: import.meta.env.DEV },
				measurements: {
					fileBytes: file.size, sourceBytes: matchedProvenance?.model.sourceBytes ?? null,
					sizeRatio: matchedProvenance?.model.sourceBytes ? file.size / matchedProvenance.model.sourceBytes : null,
						admissionMs: admitted.admissionMs, fileReadMs: admitted.fileReadMs,
						parseDecodeMs: imported.diagnostics.timings.parseDecodeMs,
						adaptationMs: imported.diagnostics.timings.adaptationMs,
						workerTotalMs: imported.diagnostics.timings.totalMs,
						workerRoundTripMs, firstFrameFromLoadMs: null, readyFromLoadMs: null,
					faces: imported.counts.faces, vertices: imported.preparedRuntimeScene.totalVertices ?? null,
					entities: imported.counts.entities, geometryBuffers: imported.preparedRuntimeScene.meshes.length,
					drawGroups: imported.preparedRuntimeScene.groups.length, instances: imported.counts.instances,
					drawInstances: imported.preparedRuntimeScene.groups.reduce((sum, group) => sum + group.matrices.length / 16, 0),
					triangles: imported.preparedRuntimeScene.totalTriangles ?? imported.preparedRuntimeScene.groups.reduce((sum, group) => sum + group.indices.length / 3, 0),
					materials: imported.appearance.materials.length, textures: imported.appearance.assets.length,
					texturePayloadBytes: imported.appearance.assets.reduce((sum, asset) => sum + asset.bytes.byteLength, 0),
					typedArrayBytes: estimateTypedArrayBytes(imported), heapBeforeBytes: heapBefore, totalGpuMemoryBytes: null,
						sceneCount: imported.scenes.length, clipPlaneCount: imported.clipPlanes.length
				},
				diagnostics: {
					comparisonScope: active ? 'dual-profile-v2' : 'historical',
					instrumentManifest: build, sourceFormat: imported.diagnostics, timingDefinitions: {
						admissionMs: 'Artifact size, SHA-256, and engine-specific format signature checks; a sidecar adds optional producer-policy and hash matching.',
						fileReadMs: 'File.arrayBuffer duration; excludes hash verification.',
						parseDecodeMs: 'Historical worker time spent decoding the container/JSON into its engine-native document representation.',
						adaptationMs: 'Historical worker time spent adapting decoded source structures into Benchmark prepared runtime geometry.',
						workerTotalMs: 'Historical importer wall time inside the worker; excludes worker startup and final structured-clone transfer.',
						workerRoundTripMs: 'Worker request to adapted historical geometry; includes startup and result transfer.',
					firstFrameFromLoadMs: 'Main-thread load request to first observed viewport frame.',
					readyFromLoadMs: 'Main-thread load request to first frame after requested textures settle.',
					frame: 'Renderer observations are CPU submission/counters, not GPU frame time or FPS.'
				},
				limitations: [...imported.diagnostics.limitations, ...(matchedProvenance ? ['Recorded provenance is operator-attested metadata, not an authenticated producer signature.'] : ['File-only evidence checks the selected artifact; its producer is not recorded.']), 'Historical exporter-capture parity and original-viewer screenshots are not included in this observation.']
			},
					renderer: null, warnings: [...(imported.diagnostics.textureReferences && imported.appearance.assets.length === 0 ? ['Historical JSON texture references are not embedded; texture appearance is not measured.'] : []), ...(evidenceIssue ? [`Provenance sidecar not matched: ${evidenceIssue}`] : [])], error: null, screenshot: null
				};
				sceneId = imported.activeSceneId;
			ready = false; saved = false;
			notice = matchedProvenance ? 'Source record matched. This does not authenticate the producer or certify model output.' : `Loaded as file-only · producer not recorded.${evidenceIssue ? ` Provenance was not matched: ${evidenceIssue}` : ''}`;
			await tick();
			if (request !== generation || !viewportHost) return;
			if (!(await waitForViewportLayout(request))) throw new Error('The loaded workspace does not have a measurable model viewport yet.');
			buildStartedAt = performance.now();
				const nextViewport = await mountViewport(request, { scene: imported.preparedRuntimeScene, appearance: imported.appearance, scenes: imported.scenes, activeSceneId: sceneId, clipPlanes: imported.clipPlanes, encodingProfile: ['visual', 'research', 'exact'].includes(artifactProfile) ? artifactProfile as 'visual' | 'research' | 'exact' : undefined }, previousState);
			if (!nextViewport) return;
			nextViewport.setDisplayState({ faceStyle, effects: viewEffects });
			const previousViewport = loadSnapshot?.viewport;
			viewport = nextViewport;
			if (run) armViewportReadiness(nextViewport, run.id, loadStartedAt, buildStartedAt);
			modelTabTitle = resolveLoadedModelTabTitle({ selectedFileName: file.name }, defaultTitle);
			if (previousViewport && previousViewport !== nextViewport) previousViewport.dispose();
			loadSnapshot = null;
		} catch (cause) {
			if (request === generation && !(cause instanceof DOMException && cause.name === 'AbortError')) {
				if (loadSnapshot) restoreLoadedState(loadSnapshot);
				error = cause instanceof Error ? cause.message : 'Historical model could not be opened.';
			}
		} finally { if (request === generation) { busy = false; loadSnapshot = null; } }
	}
	function applyDisplayState(nextFaceStyle: FaceStyle = faceStyle, nextEffects: ViewEffects = viewEffects) {
		faceStyle = nextFaceStyle;
		viewEffects = { ...nextEffects };
		viewMode = legacyViewModeFromDisplayState({ faceStyle, effects: viewEffects });
		viewport?.setDisplayState({ faceStyle, effects: viewEffects });
	}
	function setFaceStyle(style: FaceStyle) { applyDisplayState(style, viewEffects); }
	function setScene(nextSceneId: string) {
		sceneId = nextSceneId;
		viewport?.setScene(result?.scenes.find((scene) => scene.id === nextSceneId) ?? null);
	}
	function toggleXray(event: Event) {
		applyDisplayState(faceStyle, { ...viewEffects, xray: (event.currentTarget as HTMLInputElement).checked });
	}
	function toggleAmbientOcclusion(event: Event) {
		applyDisplayState(faceStyle, { ...viewEffects, ambientOcclusion: (event.currentTarget as HTMLInputElement).checked });
	}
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

<svelte:head><title>{modelTabTitle ?? defaultTitle}</title><meta name="description" content="Capture local historical E1–E3 rendering observations in the Benchmark app." /></svelte:head>

<main data-app="benchmark-historical" class:loaded-model={Boolean(result && run)}>
	<BenchmarkHeader current={active ? 'compare' : 'historical'} historicalEngine={engine ?? 'e1'} />
	<div class="historical-content">
		{#if active}<ComparisonProfile engine={engine ?? 'e2'} profile={comparisonProfile} />{:else}<p>Historical read-only · excluded from current native qualification.</p>{/if}
	<section class="toolbar">
			{#if !active && !result}<label>Historical engine<select value={engine ?? ''} onchange={(event) => { const next = (event.currentTarget as HTMLSelectElement).value; if (['e1', 'e2', 'e3'].includes(next)) void goto(`/historical/${next}`); }}><option value="e1">E1 · JSON 2.0 / 2.2</option><option value="e2">E2 · Canonical 3.0 / 3.1</option><option value="e3">E3 · CleanPKG 1.0 / 1.1</option></select></label>{/if}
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
						{#if !active}<label>Historical engine<select value={engine ?? ''} onchange={(event) => { const next = (event.currentTarget as HTMLSelectElement).value; if (['e1', 'e2', 'e3'].includes(next)) void goto(`/historical/${next}`); }}><option value="e1">E1 · JSON 2.0 / 2.2</option><option value="e2">E2 · Canonical 3.0 / 3.1</option><option value="e3">E3 · CleanPKG 1.0 / 1.1</option></select></label>{/if}
					<button type="button" class="secondary" onclick={() => sourceInput?.click()}>Change artifact</button><span class="toolbar-file-name" title={sourceFile?.name}>{sourceFile?.name ?? 'No artifact selected'}</span>
					<button type="button" class="secondary" onclick={() => sidecarInput?.click()}>{active ? 'Add required provenance JSON' : 'Add provenance JSON (optional)'}</button><span class="toolbar-file-name" title={sidecarFile?.name}>{sidecarFile?.name ?? 'Producer not recorded'}</span>
					{#if sidecarFile}<button type="button" class="secondary" onclick={matchSidecarToCurrentRun} disabled={busy || saved}>Match provenance to this observation</button>{/if}
					<button class="primary" type="button" onclick={loadModel} disabled={busy || !sourceFile || !engine}>{busy ? 'Checking…' : 'Open model file'}</button>
					<button type="button" onclick={() => viewport?.view('top')}>Top</button><button type="button" onclick={() => viewport?.view('front')}>Front</button><button type="button" onclick={() => viewport?.view('iso')}>Iso</button>
						<label>Face style<select aria-label="Face style" value={faceStyle} onchange={(event) => setFaceStyle((event.currentTarget as HTMLSelectElement).value as FaceStyle)}><option value="wireframe">Wireframe</option><option value="hidden-line">Hidden Line</option><option value="shaded">Shaded</option><option value="shaded-textures">Shaded With Textures</option><option value="monochrome">Monochrome</option><option value="photoreal">Photoreal (fallback)</option></select></label>
						{#if result.scenes.length}<label>Scene<select aria-label="Scene" value={sceneId ?? ''} onchange={(event) => setScene((event.currentTarget as HTMLSelectElement).value)}>{#each result.scenes as scene}<option value={scene.id}>{scene.name || scene.id}</option>{/each}</select></label>{/if}
					<label class="effect-toggle"><input type="checkbox" checked={viewEffects.xray} onchange={toggleXray} />X-Ray</label>
					<label class="effect-toggle"><input type="checkbox" checked={viewEffects.ambientOcclusion} onchange={toggleAmbientOcclusion} />Ambient Occlusion</label>
					<button type="button" onclick={downloadRun} disabled={!ready || !run}>Download JSON</button><button type="button" class="secondary" onclick={unload}>Unload</button>
				</div>
			</details>
		{/if}
	</section>
	{#if error}<p class="error" role="alert">{error}</p>{/if}{#if notice}<p class="notice" role="status">{notice}</p>{/if}
	{#if !engine}<p class="error" role="alert">Choose a registered historical engine route (E1, E2, or E3).</p>
	{:else if result && run}
		<section class="run-bar"><div class="run-context"><div class="run-context-primary"><strong title={run.fileName}>{run.fileName}</strong><span>{run.modelId === 'unknown' ? 'Model ID unavailable' : run.modelId}</span></div><div class="run-context-details"><span class="evidence-label">{run.evidenceLevel === 'file-only' ? 'File-only' : 'Provenance matched'}</span><span>{run.profile.toUpperCase()} · {engine.toUpperCase()}</span></div></div><span class="run-counts">{result.counts.faces.toLocaleString()} faces · {result.counts.instances?.toLocaleString() ?? 'N/A'} native instances</span><span class="run-state" class:ready>{ready ? 'Renderer ready' : 'Preparing viewport'} · {saved ? 'Saved locally' : 'Not saved'}</span><a aria-label="Open the dataset" href="/">Open the dataset →</a></section>
			<div class="workspace" class:evidence-expanded={evidenceExpanded}><div class="viewport-frame"><div class="viewport" bind:this={viewportHost} aria-label="Historical model viewport"></div><p class="touch-hint">Touch: one finger orbits · two fingers pan and zoom.</p></div><aside><details class="evidence-sheet" bind:open={evidenceExpanded}><summary>Run evidence · {engine.toUpperCase()} · {run.evidenceLevel === 'file-only' ? 'File-only' : 'Provenance matched'}</summary><h1>{engineNames[engine]} rendering observation</h1><p>The selected {engine.toUpperCase()} artifact is checked and parsed by this app's worker. {active ? 'A matching source record is required for a current candidate.' : 'A matching optional source record adds provenance details.'} A rendered observation is saved only when you choose “Capture and save.”</p><dl><dt>Artifact SHA-256</dt><dd>{run.artifactSha256}</dd><dt>{active ? 'Candidate producer' : 'Historical producer'}</dt><dd>{run.provenance?.producer.sourceTreeSha256 ?? run.provenance?.producer.commitSha ?? 'Not recorded · file-only'}</dd><dt>App commit</dt><dd>{build.commit}</dd><dt>App fingerprint</dt><dd>{build.sourceSha256}</dd><dt>Source format</dt><dd>{result.diagnostics.format} · {result.diagnostics.sourceProfile}</dd><dt>Geometry buffers</dt><dd>{result.preparedRuntimeScene.meshes.length}</dd><dt>Scenes</dt><dd>{result.scenes.length} · {result.clipPlanes.length} clip planes</dd><dt>Textures</dt><dd>{result.appearance.assets.length} assets · {result.diagnostics.textureReferences} references</dd></dl>{#if result.diagnostics.limitations.length}<details open><summary>Evidence limits</summary><ul>{#each result.diagnostics.limitations as limitation}<li>{limitation}</li>{/each}</ul></details>{/if}<details><summary>Importer diagnostics</summary><pre>{JSON.stringify(result.diagnostics, null, 2)}</pre></details></details></aside></div>
	{:else}
		<div class="empty-workspace">
			<section class="empty viewport" aria-labelledby="historical-empty-title">
				<div class="empty-dropzone">
					<span class="empty-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m21 16-9 5-9-5V8l9-5 9 5v8Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg></span>
					<h1 id="historical-empty-title">{engineNames[engine]} rendering observation</h1>
					<p>{active ? 'Choose the selected format and its matching provenance JSON. Engine, profile, source tree, digest and bytes must match before importing a current candidate.' : "Choose one file in the selected engine's format. Benchmark checks its size and content before parsing; a provenance JSON can optionally add source details."}</p>
					<div class="file-pickers">
						<button type="button" class="secondary" onclick={() => sourceInput?.click()}>Choose model file</button><span>{sourceFile?.name ?? 'No model selected'}</span>
					</div>
					<details class="optional-source-record" open={active}><summary>{active ? 'Required source record' : 'Source record details (optional)'}{sidecarFile ? ' · selected' : ''}</summary><button type="button" class="secondary" onclick={() => sidecarInput?.click()}>Choose provenance JSON</button><span>{sidecarFile?.name ?? (active ? 'Matching provenance JSON required' : 'File-only · producer not recorded')}</span></details>
					<button type="button" class="primary" onclick={loadModel} disabled={busy || !sourceFile || !engine}>{busy ? 'Checking…' : 'Open model file'}</button>
				</div>
			</section>
			<aside class="guided-panel" aria-label="Historical capture workflow">
				<p class="eyebrow">{active ? 'CURRENT COMPARISON' : 'E1–E3 · HISTORICAL ENGINE'}</p><h2>{engineNames[engine]}</h2>
					<p>{engine === 'e2' ? 'Canonical 3.0 and Evolution 3.1 JSON may be gzip-compressed; bounded inflation is performed in the worker.' : engine === 'e3' ? 'Legacy CleanPKG 1.0 and Evolution 1.1 are opened and decoded by version-aware Benchmark adapters.' : 'Tiered JSON accepts legacy schema 2.0 and Evolution schema 2.2 with Visual, Research, or Exact fidelity.'}</p>
				<ol class="workflow-steps"><li><strong>Choose an engine</strong><span>Switch between E1, E2, and E3 from the selector above.</span></li><li><strong>Open one artifact</strong><span>The active route requires matching provenance. Historical routes allow file-only observations.</span></li><li><strong>Record your observation</strong><span>Save only after the viewport is ready; runs stay in this browser.</span></li></ol>
				<p class="limitations">Historical exporter captures are still required for parity review. Synthetic adapter tests establish parser behavior only.</p>
				<a class="text-link" href="/">Open the Benchmark dataset <span aria-hidden="true">→</span></a>
			</aside>
		</div>
	{/if}
	</div>
</main>
