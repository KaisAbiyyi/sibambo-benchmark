<script lang="ts">
	import { beforeNavigate } from '$app/navigation';
	import { onDestroy, onMount, tick } from 'svelte';
	import ComparisonProfile from '$lib/research/ComparisonProfile.svelte';
	import { assertActiveDecoded, type ActiveProfile } from '$lib/research/dual-profile';
	import { admitE4File } from '$lib/research/e4-admission';
	import { loadE4InWorker } from '$lib/research/e4-worker-client';
	import { saveRun } from '$lib/research/dataset';
	import { createRunObservation } from '$lib/research/observations';
	import { responsiveToolbar } from '$lib/research/responsive-toolbar';
	import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';
	import { loadedModelTabTitle as resolveLoadedModelTabTitle } from '$lib/model-tab-title';
	import { readBoundedJsonText } from '@sibambo/provenance';
	import type { BenchmarkRun, RendererEvidence, ResearchProvenance } from '$lib/research/types';
	import { legacyViewModeFromDisplayState } from '@sibambo/viewport/display-state';
	import type { FaceStyle, PreparedSceneViewport, ViewEffects, ViewMode, ViewportPick } from '@sibambo/viewport';
	import type { AdaptedBomcResult } from '@sibambo/e4-import';

	let { active = false, comparisonProfile = 'exact' }: { active?: boolean; comparisonProfile?: ActiveProfile } = $props();
	const admissionSelection = $derived(active ? { profile: comparisonProfile } : undefined);
	const build = __SIBAMBO_APP_BUILD__;
	type RegisteredCaptureOption = { id: string; label: string; provenance: ResearchProvenance; url: string };
	type LoadedCaptureState = {
		result: AdaptedBomcResult | null; run: BenchmarkRun | null; provenance: ResearchProvenance | null;
		artifactSha256: string; modelTabTitle: string; viewport: PreparedSceneViewport | null; ready: boolean; saved: boolean; picked: ViewportPick | null; sceneId: string;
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
	let modelTabTitle = $state('Benchmark E4 capture');
	let viewport = $state.raw<PreparedSceneViewport | null>(null);
	let busy = $state(false);
	let loadStatus = $state('Choose one BOMC 1.2 file to begin.');
	let ready = $state(false);
	let saved = $state(false);
	let faceStyle = $state<FaceStyle>('shaded-textures');
	let viewEffects = $state<ViewEffects>({ xray: false, ambientOcclusion: false });
	let viewMode = $state<ViewMode>('solid');
	let sceneId = $state('');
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
	let evidenceExpanded = $state(true);

	beforeNavigate(({ cancel }) => {
		if (!saved && (sourceFile || sidecarFile || selectedCaptureId || result || run) && !window.confirm('Leave Benchmark capture? The staged files and unsaved observation will be cleared from this page.')) cancel();
	});

	onMount(() => {
		const phoneLayout = window.matchMedia('(max-width: 700px)');
		const syncEvidenceSheet = () => evidenceExpanded = !phoneLayout.matches;
		syncEvidenceSheet();
		phoneLayout.addEventListener('change', syncEvidenceSheet);
		void fetch(`/api/research/catalog?engine=e4&scope=${active ? 'active' : 'historical'}`, { cache: 'no-store' }).then(async (response) => {
			if (!response.ok) throw new Error('Registered capture catalog is unavailable.');
			registeredCaptures = await response.json() as RegisteredCaptureOption[];
			catalogStatus = registeredCaptures.length ? `${registeredCaptures.length} registered E4 capture(s) available.` : 'No registered local E4 capture is available. You can open a BOMC file directly.';
		}).catch(() => { catalogStatus = 'Registered local captures are unavailable. You can open a BOMC file directly.'; });
		return () => phoneLayout.removeEventListener('change', syncEvidenceSheet);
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
		result = null; run = null; provenance = null; artifactSha256 = ''; sceneId = '';
		modelTabTitle = 'Benchmark E4 capture';
		ready = false; saved = false; picked = null;
	}
	function snapshotLoadedState(): LoadedCaptureState {
		return { result, run, provenance, artifactSha256, modelTabTitle, viewport, ready, saved, picked, sceneId };
	}
	function restoreLoadedState(snapshot: LoadedCaptureState) {
		if (viewport && viewport !== snapshot.viewport) viewport.dispose();
		result = snapshot.result; run = snapshot.run; provenance = snapshot.provenance; artifactSha256 = snapshot.artifactSha256; modelTabTitle = snapshot.modelTabTitle; sceneId = snapshot.sceneId;
		viewport = snapshot.viewport; ready = snapshot.ready; saved = snapshot.saved; picked = snapshot.picked;
	}
	async function mountViewport(request: number, input: Parameters<typeof PreparedSceneViewport.mount>[1]) {
		const previousMount = pendingViewportMount;
		if (previousMount) await previousMount.catch(() => null);
		if (request !== generation || !viewportHost) return null;
		const { PreparedSceneViewport: Viewport } = await import('@sibambo/viewport');
		if (request !== generation || !viewportHost) return null;
		const mount = Viewport.mount(viewportHost, input).then((nextViewport) => {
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
	async function waitForViewportLayout(request: number) {
		for (let frame = 0; frame < 5; frame += 1) {
			if (request !== generation) return false;
			const bounds = viewportHost?.getBoundingClientRect();
			if (bounds && bounds.width > 0 && bounds.height > 0) return true;
			await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
		}
		return false;
	}
	async function stageRegisteredCapture(event: Event) {
		const id = (event.currentTarget as HTMLSelectElement).value;
		invalidateStaging();
		saved = false;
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

	async function matchSidecarToCurrentRun() {
		if (!run || !result || !sourceFile || !sidecarFile || busy) return;
		if (saved) { notice = 'This observation is already saved and cannot be changed. Open the model file again to create a new observation with this source record.'; return; }
		busy = true; error = ''; notice = '';
		try {
			const manifest = JSON.parse(await readBoundedJsonText(sidecarFile, 'Provenance sidecar')) as unknown;
			const admitted = await admitE4File(sourceFile, manifest, admissionSelection);
			if (!admitted.provenance) throw new Error(admitted.evidenceIssue ?? 'The selected source record did not match.');
			if (admitted.artifactSha256 !== run.artifactSha256) throw new Error('This source record does not match the model currently loaded.');
			if (result.encodingContract?.profile !== admitted.provenance.artifact.profile) throw new Error('BOMC encoding profile does not match the provenance record.');
			provenance = admitted.provenance;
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
		if (!sourceFile || busy) return;
		if (run && !saved && !window.confirm('Replace the current unsaved observation?')) return;
		const file = sourceFile;
		const sidecar = sidecarFile;
		const request = ++generation;
		controller?.abort();
		controller = new AbortController();
		loadSnapshot = snapshotLoadedState();
		busy = true; loadStatus = 'Checking artifact format and hash…'; error = ''; notice = '';
		loadStartedAt = performance.now();
		const heapBefore = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize ?? null;
		try {
			let manifest: unknown;
			let evidenceIssue: string | null = null;
			if (sidecar) {
				try { manifest = JSON.parse(await readBoundedJsonText(sidecar, 'Provenance sidecar')) as unknown; }
				catch (cause) { evidenceIssue = cause instanceof Error ? cause.message : 'The provenance sidecar could not be read.'; }
			}
			const admitted = await admitE4File(file, manifest, admissionSelection);
			evidenceIssue ??= admitted.evidenceIssue;
			if (request !== generation) return;
			const workerStarted = performance.now();
			loadStatus = 'Starting E4 import worker…';
			const imported = await loadE4InWorker(admitted.buffer, file.name, controller.signal, (progress) => {
				if (request === generation) loadStatus = progress.message;
			});
			const workerWallMs = performance.now() - workerStarted;
			if (request !== generation) return;
			if (active) assertActiveDecoded(admitted.provenance, imported.encodingContract?.profile);
			let matchedProvenance = admitted.provenance;
			if (matchedProvenance && imported.encodingContract?.profile !== matchedProvenance.artifact.profile) {
				evidenceIssue = 'BOMC encoding profile does not match the provenance record.';
				matchedProvenance = null;
			}
			provenance = matchedProvenance;
			artifactSha256 = admitted.artifactSha256;
			result = imported;
			const profile = imported.encodingContract?.profile ?? matchedProvenance?.artifact.profile ?? 'unknown';
			const id = crypto.randomUUID();
			run = {
				schemaVersion: 1, id, loadAttemptId: id, engine: 'e4', modelId: matchedProvenance?.model.id ?? 'unknown', profile,
				fileName: file.name, artifactSha256: admitted.artifactSha256, createdAt: new Date().toISOString(), status: 'loading',
				provenance: matchedProvenance, evidenceLevel: matchedProvenance ? 'provenance-matched' : 'file-only',
				consumer: { commitSha: build.commit, sourceTreeSha256: build.sourceSha256, dirty: build.dirty, version: build.version },
				environment: { userAgent: navigator.userAgent, language: navigator.language, platform: navigator.platform, hardwareConcurrency: navigator.hardwareConcurrency, deviceMemoryGiB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, devServer: import.meta.env.DEV },
				measurements: {
					fileBytes: file.size, sourceBytes: matchedProvenance?.model.sourceBytes ?? null,
					sizeRatio: matchedProvenance?.model.sourceBytes ? file.size / matchedProvenance.model.sourceBytes : null,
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
					comparisonScope: active ? 'dual-profile-v2' : 'historical',
					bomc: imported.diagnostics, encodingContract: imported.encodingContract ?? null, instrumentManifest: build,
						timingDefinitions: {
							admissionMs: 'Artifact SHA-256 and BOMC 1.2 header checks, with optional provenance policy and hash matching when a sidecar is supplied; file reading is recorded separately.',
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
					limitations: ['E4 remains candidate_pending_cross_model_validation.', ...(matchedProvenance ? ['Recorded provenance is operator-attested metadata, not an authenticated producer signature.'] : ['File-only evidence checks the selected artifact; its producer is not recorded.']), 'GPU total memory is unavailable; parse/decode and adaptation wall times are not separately isolated by this app worker.'],
					measurementDefinitions: {
						entities: 'Unavailable: BOMC 1.2 does not record a native source entity total.',
						instances: 'Native BOMC instance-section count; distinct from material draw instances.'
					}
				},
				renderer: null, warnings: evidenceIssue ? [`Provenance sidecar not matched: ${evidenceIssue}`] : [], error: null, screenshot: null
			};
			ready = false; saved = false; picked = null;
			notice = matchedProvenance ? 'Source record matched. This does not authenticate the producer or certify model output.' : `Loaded as file-only · producer not recorded.${evidenceIssue ? ` Provenance was not matched: ${evidenceIssue}` : ''}`;
			await tick();
			if (request !== generation || !viewportHost) return;
			if (!(await waitForViewportLayout(request))) throw new Error('The loaded workspace does not have a measurable model viewport yet.');
			const activeScene = imported.scenes.find((scene) => scene.id === imported.activeSceneId) ?? imported.scenes[0];
			sceneId = activeScene?.id ?? '';
			buildStartedAt = performance.now();
			const nextViewport = await mountViewport(request, {
				scene: imported.preparedRuntimeScene, appearance: imported.appearance,
				scenes: imported.scenes, activeSceneId: activeScene?.id, clipPlanes: imported.clipPlanes,
				encodingProfile: imported.encodingContract?.profile
			});
			if (!nextViewport) return;
			nextViewport.setDisplayState({ faceStyle, effects: viewEffects });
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
			modelTabTitle = resolveLoadedModelTabTitle({ modelName: imported.modelName, sourceFileName: imported.sourceFileName, selectedFileName: file.name }, 'Benchmark E4 capture');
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

	function applyDisplayState(nextFaceStyle: FaceStyle = faceStyle, nextEffects: ViewEffects = viewEffects) {
		faceStyle = nextFaceStyle;
		viewEffects = { ...nextEffects };
		viewMode = legacyViewModeFromDisplayState({ faceStyle, effects: viewEffects });
		viewport?.setDisplayState({ faceStyle, effects: viewEffects });
	}
	function setFaceStyle(style: FaceStyle) { applyDisplayState(style, viewEffects); }
	function toggleXray(event: Event) {
		applyDisplayState(faceStyle, { ...viewEffects, xray: (event.currentTarget as HTMLInputElement).checked });
	}
	function toggleAmbientOcclusion(event: Event) {
		applyDisplayState(faceStyle, { ...viewEffects, ambientOcclusion: (event.currentTarget as HTMLInputElement).checked });
	}
	function activateScene(nextSceneId: string) {
		sceneId = nextSceneId;
		const selected = result?.scenes.find((scene) => scene.id === sceneId);
		viewport?.setScene(selected ?? null);
	}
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

<svelte:head><title>{modelTabTitle}</title><meta name="description" content="Open one BOMC 1.2 model file and record a local rendering observation." /></svelte:head>

<main data-app="benchmark-capture" class:loaded-model={Boolean(result && run)}>
	<BenchmarkHeader current={active ? 'compare' : 'capture'} />
	{#if active}<ComparisonProfile engine="e4" profile={comparisonProfile} />{:else}<p>Historical read-only · excluded from current native qualification.</p>{/if}
	<div class="capture-content">
	<section class="toolbar">
		{#if !result}<label>Registered capture<select aria-label="Registered E4 capture" value={selectedCaptureId} onchange={stageRegisteredCapture}><option value="">Choose a local capture</option>{#each registeredCaptures as capture}<option value={capture.id}>{capture.label} · {capture.provenance.artifact.profile}</option>{/each}</select></label>{/if}
		<label class="visually-hidden">BOMC 1.2 file<input bind:this={sourceInput} type="file" accept=".bomc,application/octet-stream" onchange={stageSource} /></label>
		<label class="visually-hidden">Provenance sidecar<input bind:this={sidecarInput} type="file" accept=".json,application/json" onchange={stageSidecar} /></label>
		{#if busy}<button type="button" class="secondary" onclick={cancelLoad}>Cancel</button><output>{loadStatus}</output>{/if}
		{#if result}
			<button type="button" class="primary mobile-primary-action" onclick={saveObservation} disabled={!ready}>Capture and save</button>
			<button type="button" class="mobile-fit-action" onclick={() => viewport?.fit()}>Fit</button>
			<details use:responsiveToolbar class="toolbar-more">
				<summary>More controls</summary>
				<div class="toolbar-more-content">
					<span class="divider"></span>
					{#if result}<label>Registered capture<select aria-label="Registered E4 capture" value={selectedCaptureId} onchange={stageRegisteredCapture}><option value="">Choose a local capture</option>{#each registeredCaptures as capture}<option value={capture.id}>{capture.label} · {capture.provenance.artifact.profile}</option>{/each}</select></label>{/if}
					<button type="button" class="secondary" onclick={() => sourceInput?.click()}>Change artifact</button><span class="toolbar-file-name" title={sourceFile?.name}>{sourceFile?.name ?? 'No artifact selected'}</span>
					<button type="button" class="secondary" onclick={() => sidecarInput?.click()}>{active ? 'Add required provenance JSON' : 'Add provenance JSON (optional)'}</button><span class="toolbar-file-name" title={sidecarFile?.name}>{sidecarFile?.name ?? 'Producer not recorded'}</span>
					{#if sidecarFile}<button type="button" class="secondary" onclick={matchSidecarToCurrentRun} disabled={busy || saved}>Match provenance to this observation</button>{/if}
					<button type="button" class="primary" onclick={loadModel} disabled={busy || !sourceFile}>{busy ? 'Checking…' : 'Open model file'}</button>
					<button type="button" onclick={() => viewport?.view('top')}>Top</button><button type="button" onclick={() => viewport?.view('front')}>Front</button><button type="button" onclick={() => viewport?.view('iso')}>Iso</button>
					<label>Face style<select aria-label="Face style" value={faceStyle} onchange={(event) => setFaceStyle((event.currentTarget as HTMLSelectElement).value as FaceStyle)}><option value="wireframe">Wireframe</option><option value="hidden-line">Hidden Line</option><option value="shaded">Shaded</option><option value="shaded-textures">Shaded With Textures</option><option value="monochrome">Monochrome</option><option value="photoreal">Photoreal (fallback)</option></select></label>
					<label class="effect-toggle"><input type="checkbox" checked={viewEffects.xray} onchange={toggleXray} />X-Ray</label>
					<label class="effect-toggle"><input type="checkbox" checked={viewEffects.ambientOcclusion} onchange={toggleAmbientOcclusion} />Ambient Occlusion</label>
					<button type="button" onclick={downloadRun} disabled={!ready || !run}>Download JSON</button><button type="button" class="secondary" onclick={unload}>Unload</button>
				</div>
			</details>
		{/if}
	</section>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if notice}<p class="notice" role="status">{notice}</p>{/if}
	{#if result && run}
		<section class="run-bar"><div class="run-context"><div class="run-context-primary"><strong title={run.fileName}>{run.fileName}</strong><span>{run.modelId === 'unknown' ? 'Model ID unavailable' : run.modelId}</span></div><div class="run-context-details"><span class="evidence-label">{run.evidenceLevel === 'file-only' ? 'File-only' : 'Provenance matched'}</span><span>{run.profile.toUpperCase()} · E4 · {result.diagnostics.version}</span></div></div><span class="run-counts">{result.counts.faces.toLocaleString()} faces · {result.counts.instances.toLocaleString()} instances · {result.counts.meshes.toLocaleString()} meshes</span><span class="run-state" class:ready>{ready ? 'Renderer ready' : 'Preparing viewport'} · {saved ? 'Saved locally' : 'Not saved'}</span><a aria-label="Evaluate this run" href={`/?run=${encodeURIComponent(run.id)}`}>Evaluate this run →</a></section>
		{#if result.scenes.length}
			<div class="scene-tabs" role="tablist" aria-label="Scenes">
				{#each result.scenes as scene}<button type="button" role="tab" aria-selected={scene.id === sceneId} class:active={scene.id === sceneId} onclick={() => activateScene(scene.id)}>{scene.name || scene.id}</button>{/each}
			</div>
		{/if}
		<div class="workspace" class:evidence-expanded={evidenceExpanded}><div class="viewport-frame"><div class="viewport" bind:this={viewportHost} aria-label="Benchmark model viewport"></div><p class="touch-hint">Touch: one finger orbits · two fingers pan and zoom.</p></div><aside><details class="evidence-sheet" bind:open={evidenceExpanded}><summary>Run evidence · E4 · {run.evidenceLevel === 'file-only' ? 'File-only' : 'Provenance matched'}</summary><h1>Rendering observation</h1><p>Record a separate run after the first frame and requested textures settle. Importing a file alone does not create a saved run.</p><p class="limitations">E4 is a research candidate pending cross-model validation. An admitted artifact or saved observation does not certify exporter parity.</p><dl><dt>Artifact SHA-256</dt><dd>{artifactSha256}</dd><dt>Consumer commit</dt><dd>{build.commit}</dd><dt>Consumer fingerprint</dt><dd>{build.sourceSha256}</dd><dt>Producer record</dt><dd>{provenance ? `${provenance.producer.label} · ${provenance.capture.method}` : 'Not recorded · file-only'}</dd><dt>Source model hash</dt><dd>{provenance?.model.sourceSha256 ?? 'Unavailable'}</dd><dt>Faces / instances / meshes</dt><dd>{result.counts.faces.toLocaleString()} / {result.counts.instances.toLocaleString()} / {result.counts.meshes.toLocaleString()}</dd><dt>Source edges</dt><dd>{result.preparedRuntimeScene.edgeSets?.length ?? 0} sets · {result.preparedRuntimeScene.solidEdgeSets?.length ?? 0} Solid sets</dd><dt>Textures</dt><dd>{result.appearance.assets.length} assets · {result.diagnostics.textures} references</dd></dl>{#if picked}<section class="pick"><h2>Picked source geometry</h2><dl><dt>Mesh / definition</dt><dd>{picked.sourceMeshIndex} / {picked.definitionIndex}</dd><dt>Occurrence</dt><dd>{picked.occurrenceHandle ?? picked.occurrenceIndex ?? 'Unavailable'}</dd><dt>Source face</dt><dd>{picked.sourceFaceIndex ?? 'Unavailable'}</dd></dl></section>{/if}<details><summary>Importer diagnostics</summary><pre>{JSON.stringify({ encodingContract: result.encodingContract, timings: result.diagnostics.timings, coverage: result.diagnostics.coverage, occurrences: result.diagnostics.occurrences }, null, 2)}</pre></details></details></aside></div>
	{:else}
		<div class="empty-workspace">
			<section class="empty viewport" aria-labelledby="capture-empty-title">
				<div class="empty-dropzone">
					<span class="empty-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m21 16-9 5-9-5V8l9-5 9 5v8Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg></span>
					<h1 id="capture-empty-title">Record a rendering observation</h1>
					<p>{active ? 'Choose a current BOMC 1.2 artifact and matching provenance JSON for the selected profile.' : 'Choose a registered capture or open one BOMC 1.2 file. A provenance JSON is optional and can record its source details.'}</p>
					<div class="file-pickers">
						<button type="button" class="secondary" onclick={() => sourceInput?.click()}>Choose model file</button><span>{sourceFile?.name ?? 'No model selected'}</span>
					</div>
					<details class="optional-source-record" open={active}><summary>{active ? 'Required source record' : 'Source record details (optional)'}{sidecarFile ? ' · selected' : ''}</summary><button type="button" class="secondary" onclick={() => sidecarInput?.click()}>Choose provenance JSON</button><span>{sidecarFile?.name ?? (active ? 'Matching provenance JSON required' : 'File-only · producer not recorded')}</span></details>
					<button type="button" class="primary" onclick={loadModel} disabled={busy || !sourceFile}>{busy ? 'Checking…' : 'Open model file'}</button>
				</div>
			</section>
			<aside class="guided-panel" aria-label="Capture workflow">
				<p class="eyebrow">E4 · RESEARCH WORKSPACE</p><h2>Capture a model view</h2>
				<p>Record a separate run after the first frame and requested textures settle. Importing a file alone does not save research data.</p>
				<ol class="workflow-steps"><li><strong>Choose a model file</strong><span>Use a registered capture or select one BOMC 1.2 file.</span></li><li><strong>Review its evidence label</strong><span>{active ? 'Matching producer, profile, format and artifact identity are required.' : 'File-only checks the artifact. A matching optional record adds source details.'}</span></li><li><strong>Save when ready</strong><span>Runs start in memory. “Capture and save” adds one to this browser’s dataset.</span></li></ol>
				<p class="catalog-status" role="status">{catalogStatus}</p>
				<p class="limitations">E4 remains a research candidate. This page records observations and does not certify a model.</p>
				<a class="text-link" href="/">Open the Benchmark dataset <span aria-hidden="true">→</span></a>
			</aside>
		</div>
	{/if}
	</div>
</main>
