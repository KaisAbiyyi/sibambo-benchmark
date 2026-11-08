<script lang="ts">
	import { onMount } from 'svelte';
	import type { SceneProfile } from '@sibambo/contracts';
	import type { PreparedSceneViewport } from '@sibambo/viewport';
	import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';
	import { exportDatasetJson, exportRunsCsv, importDataset, loadDataset, MAX_RESEARCH_DATASET_JSON_BYTES, saveRun } from '$lib/research/dataset';
	import { benchmarkFormats, finishBenchmark, loadBenchmark, observeBenchmark, relatedSource, simpleEvidence, type BenchmarkEngine } from '$lib/research/simple-benchmark';
	import { producerProfileForRun } from '$lib/research/producer-profile';
	import type { BenchmarkRun, ResearchDataset } from '$lib/research/types';

	let engine = $state<BenchmarkEngine>('e4');
	let profile = $state('exact');
	let artifact = $state<File | null>(null);
	let sidecar = $state<File | null>(null);
	let original = $state<File | null>(null);
	let performanceFile = $state<File | null>(null);
	let notes = $state('');
	let role = $state('');
	let experience = $state('');
	let consent = $state('');
	let includeImage = $state(false);
	let evidenceRevision = $state(0);
	let clientReady = $state(false);
	let busy = $state(false);
	let saving = $state(false);
	let saved = $state(false);
	let status = $state('');
	let error = $state('');
	let historyError = $state('');
	let host: HTMLDivElement;
	let viewport: PreparedSceneViewport | null = null;
	let controller: AbortController | null = null;
	let disposed = false;
	let loadStart = 0;
	let buildStart = 0;
	let run = $state.raw<BenchmarkRun | null>(null);
	let scenes = $state.raw<SceneProfile[]>([]);
	let sceneId = $state<string | null>(null);
	let dataset = $state.raw<ResearchDataset | null>(null);
	let query = $state('');
	let filterEngine = $state('');
	let filterProfile = $state('');
	let opened = $state('');
	let selected = $derived(dataset?.runs.find((item) => item.id === opened) ?? null);
	let history = $derived([...(dataset?.runs ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
	let profiles = $derived([...new Set(history.filter((item) => !filterEngine || item.engine === filterEngine).map(producerProfileForRun))].sort());
	let visible = $derived(history.filter((item) => (!filterEngine || item.engine === filterEngine) &&
		(!filterProfile || producerProfileForRun(item) === filterProfile) && (item.modelId + ' ' + item.fileName).toLowerCase().includes(query.trim().toLowerCase())));
	let source = $derived(selected ? relatedSource(selected) : null);
	let related = $derived(selected && source && selected.engine === 'e4' && ['exact', 'visual'].includes(selected.profile)
		? history.filter((item) => item.id !== selected?.id && item.engine === 'e4' && item.profile === (selected?.profile === 'exact' ? 'visual' : 'exact') && relatedSource(item) === source)
		: []);
	let cameraReference = $derived(selected && run && selected.engine === 'e4' && run.engine === 'e4' &&
		((selected.profile === 'exact' && run.profile === 'visual') || (selected.profile === 'visual' && run.profile === 'exact')) &&
		source && source === relatedSource(run) &&
		selected.diagnostics.activeSceneId === sceneId ? selected.renderer?.camera : null);

	const message = (cause: unknown) => cause instanceof Error ? cause.message : 'The operation could not be completed.';
	const fileFrom = (event: Event) => (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
	const show = (value: unknown) => typeof value === 'number' ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : typeof value === 'string' ? value : 'NOT_RUN';

	onMount(() => {
		refreshHistory();
		clientReady = true;
		window.addEventListener('storage', refreshHistory);
		return () => {
			disposed = true;
			resetViewport();
			window.removeEventListener('storage', refreshHistory);
		};
	});

	function refreshHistory() {
		try { dataset = loadDataset(); historyError = ''; }
		catch (cause) { historyError = message(cause); }
	}

	function resetViewport() {
		controller?.abort();
		controller = null;
		viewport?.dispose();
		viewport = null;
		run = null;
		scenes = [];
		sceneId = null;
		saved = false;
		status = '';
		error = '';
	}

	function changeEngine(event: Event) {
		engine = (event.currentTarget as HTMLSelectElement).value as BenchmarkEngine;
		profile = benchmarkFormats[engine].profiles[0];
		artifact = null;
		clearModelEvidence();
		resetViewport();
	}

	function changeArtifact(event: Event) {
		if (artifact) clearModelEvidence();
		artifact = fileFrom(event);
		resetViewport();
	}

	function clearModelEvidence() {
		sidecar = null;
		original = null;
		performanceFile = null;
		notes = '';
		role = '';
		experience = '';
		consent = '';
		includeImage = false;
		evidenceRevision += 1;
	}

	async function load() {
		if (!artifact || busy || saving) return;
		resetViewport();
		const request = new AbortController();
		controller = request;
		busy = true;
		status = 'Reading the selected artifact…';
		try {
			const loaded = await loadBenchmark(engine, profile, artifact, sidecar, request.signal, (progress) => {
				if (!request.signal.aborted) status = progress;
			});
			const { PreparedSceneViewport: Viewport } = await import('@sibambo/viewport');
			request.signal.throwIfAborted();
			scenes = loaded.model.scenes;
			sceneId = (scenes.find((scene) => scene.id === loaded.model.activeSceneId) ?? scenes[0])?.id ?? null;
			loadStart = loaded.loadStart;
			buildStart = performance.now();
			const target = await Viewport.mount(host, {
				scene: loaded.model.preparedRuntimeScene, appearance: loaded.model.appearance,
				scenes, activeSceneId: sceneId ?? undefined, clipPlanes: loaded.model.clipPlanes,
				encodingProfile: 'bounds' in loaded.model ? loaded.model.encodingContract?.profile : undefined
			});
			if (request.signal.aborted) { target.dispose(); return; }
			viewport = target;
			run = loaded.run;
			status = 'Waiting for the first settled renderer frame…';
			target.setOnReady((observation) => {
				if (viewport !== target || !run || request.signal.aborted) return;
				run = observeBenchmark(run, observation, loadStart, buildStart, sceneId);
				status = 'Renderer ready';
			});
		} catch (cause) {
			if (!request.signal.aborted) { error = message(cause); status = ''; }
		} finally {
			if (controller === request) busy = false;
		}
	}

	function changeScene(event: Event) {
		const next = scenes.find((scene) => scene.id === (event.currentTarget as HTMLSelectElement).value);
		if (!viewport || !next) return;
		sceneId = next.id;
		viewport.setScene(next);
	}

	function applySavedCamera() {
		const camera = cameraReference as { position?: { x: number; y: number; z: number }; target?: { x: number; y: number; z: number } } | null;
		if (!viewport || !camera?.position || !camera.target) return;
		const { position, target } = camera;
		if (![position.x, position.y, position.z, target.x, target.y, target.z].every(Number.isFinite)) return;
		const pose = viewport.getCameraPose();
		pose.position.set(position.x, position.y, position.z);
		pose.target.set(target.x, target.y, target.z);
		viewport.setCameraPose(pose);
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!run || run.status !== 'ready' || !viewport || saved || saving || busy) return;
		saving = true;
		error = '';
		try {
			const capture = includeImage ? viewport.captureWithObservation() : null;
			const observation = capture?.observation ?? viewport.observe();
			const measured = observeBenchmark(run, observation, loadStart, buildStart, sceneId);
			const screenshot = capture && capture.screenshot.length <= 400_000 ? capture.screenshot : null;
			const record = await finishBenchmark({
				...measured, screenshot,
				warnings: [...measured.warnings, ...(capture && !screenshot ? ['Viewport image exceeded the local evidence limit and was omitted.'] : [])]
			}, original, performanceFile, {
				notes: notes.trim(), role: role.trim() || null, experience: experience.trim() || null,
				consentRecorded: consent === '' ? null : consent === 'yes'
			});
			if (disposed) return;
			dataset = saveRun(record);
			run = record;
			opened = record.id;
			saved = true;
			status = 'Benchmark saved on this browser.';
		} catch (cause) {
			if (!disposed) error = message(cause);
		} finally {
			saving = false;
		}
	}

	function download(format: 'json' | 'csv') {
		if (!dataset) return;
		historyError = '';
		try {
			const filtered = { ...dataset, runs: visible, evaluations: dataset.evaluations.filter((evaluation) => visible.some((item) => item.id === evaluation.runId)) };
			const data = format === 'json' ? exportDatasetJson(filtered) : exportRunsCsv(filtered, [
				['artifactFormat', (item) => item.diagnostics.artifactFormat ?? item.provenance?.artifact.format],
				['activeSceneId', (item) => item.diagnostics.activeSceneId],
				['camera', (item) => item.renderer?.camera ? JSON.stringify(item.renderer.camera) : null],
				['sourceBinding', (item) => simpleEvidence(item)?.sourceBinding],
				['selectedOriginalSha256', (item) => simpleEvidence(item)?.original?.sha256],
				['sizeReductionBytes', (item) => item.measurements.sizeReductionBytes],
				['sizeReductionPercent', (item) => item.measurements.sizeReductionPercent],
				['performanceReceiptSha256', (item) => simpleEvidence(item)?.performance?.sha256],
				['producerWallClockMs', (item) => item.measurements.producerWallClockMs],
				['producerStageMs', (item) => {
					const stages = simpleEvidence(item)?.performance?.producerStageMs;
					return stages ? JSON.stringify(stages) : null;
				}],
				['visualNotes', (item) => simpleEvidence(item)?.review.notes],
				['reviewerRole', (item) => simpleEvidence(item)?.review.role],
				['reviewerExperience', (item) => simpleEvidence(item)?.review.experience],
				['consentRecorded', (item) => simpleEvidence(item)?.review.consentRecorded]
			]);
			const url = URL.createObjectURL(new Blob([data], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' }));
			const link = document.createElement('a');
			link.href = url;
			link.download = 'sibambo-benchmarks.' + format;
			link.click();
			window.setTimeout(() => URL.revokeObjectURL(url), 1000);
		} catch (cause) { historyError = message(cause); }
	}

	async function importHistory(event: Event) {
		const file = fileFrom(event);
		(event.currentTarget as HTMLInputElement).value = '';
		if (!file) return;
		historyError = '';
		try {
			if (file.size > MAX_RESEARCH_DATASET_JSON_BYTES) throw new Error('Dataset JSON exceeds 16 MiB.');
			const raw = await file.text();
			if (!disposed) dataset = importDataset(raw);
		} catch (cause) { if (!disposed) historyError = message(cause); }
	}
</script>

<svelte:head><title>New benchmark | Sibambo</title></svelte:head>
<div data-app="benchmark">
	<BenchmarkHeader current="benchmark" />
	<main class="simple">
		<h1>New benchmark</h1>
		<p>Load a model, review its appearance, then save the observation in this browser.</p>
		<form onsubmit={save}>
			<div class="work">
				<fieldset disabled={!clientReady || busy || saving}>
					<legend>Model and evidence</legend>
					<div class="fields">
						<label>Evolution
							<select value={engine} onchange={changeEngine}>
								<option value="e2">E2</option><option value="e3">E3</option><option value="e4">E4</option>
							</select>
						</label>
						<label>Fidelity profile
							<select bind:value={profile} onchange={resetViewport}>
								{#each benchmarkFormats[engine].profiles as option}
									<option value={option}>{option === 'auto' ? 'Auto-detect' : option}</option>
								{/each}
							</select>
						</label>
					</div>
					<p>Artifact format: {benchmarkFormats[engine].label}</p>
					{#key engine}
						<label>Model artifact<input type="file" accept={benchmarkFormats[engine].accept} onchange={changeArtifact} /></label>
					{/key}
					{#key evidenceRevision}
						<label>Provenance sidecar (optional)<input type="file" accept=".json,application/json" onchange={(event) => { sidecar = fileFrom(event); resetViewport(); }} /></label>
						<label>Original SKP (optional)<input type="file" accept=".skp" onchange={(event) => original = fileFrom(event)} /></label>
						<label>performance.json (optional)<input type="file" accept=".json,application/json" onchange={(event) => performanceFile = fileFrom(event)} /></label>
					{/key}
					<button type="button" disabled={!artifact} onclick={load}>Load model</button>
				</fieldset>
				<div class="preview">
					<div class="canvas" bind:this={host} aria-label="Model preview"></div>
					{#if scenes.length > 1}
						<label>Scene<select value={sceneId ?? ''} onchange={changeScene} disabled={saving || saved}>
							{#each scenes as scene}<option value={scene.id}>{scene.name || scene.id}</option>{/each}
						</select></label>
					{/if}
					{#if cameraReference && !saved}
						<button type="button" onclick={applySavedCamera}>Apply saved camera position and target</button>
					{/if}
					{#if run}
						<p>{run.modelId} · Fidelity profile {producerProfileForRun(run)} · {run.evidenceLevel === 'provenance-matched' ? 'Provenance matched' : 'File-only'}</p>
						<p>{show(run.measurements.fileBytes)} bytes · First frame {show(run.measurements.firstFrameFromLoadMs)} ms · Ready {show(run.measurements.readyFromLoadMs)} ms</p>
						{#each run.warnings as warning}<p class="warning">{warning}</p>{/each}
					{/if}
				</div>
			</div>
			<fieldset disabled={!clientReady || saving || saved}>
				<legend>Visual review</legend>
				<label>Visual Notes / Architect Review<textarea rows="4" maxlength="12000" bind:value={notes}></textarea></label>
				<details>
					<summary>Optional review details</summary>
					<div class="fields">
						<label>Reviewer role<input maxlength="120" bind:value={role} /></label>
						<label>Reviewer experience<input maxlength="120" bind:value={experience} /></label>
						<label>Consent recorded<select bind:value={consent}>
							<option value="">Unspecified</option><option value="yes">Yes</option><option value="no">No</option>
						</select></label>
					</div>
					<label class="inline"><input type="checkbox" bind:checked={includeImage} /> Include viewport image</label>
				</details>
			</fieldset>
			<button type="submit" class="save" disabled={run?.status !== 'ready' || saved || busy || saving}>Save Benchmark</button>
			<p role="status">{status}</p>
			{#if error}<p role="alert">{error}</p>{/if}
		</form>

		<section aria-labelledby="history">
			<h2 id="history">Benchmark History</h2>
			<div class="fields">
				<label>Search model<input type="search" bind:value={query} /></label>
				<label>Filter evolution<select bind:value={filterEngine} onchange={() => filterProfile = ''}>
					<option value="">All</option><option value="e1">E1</option><option value="e2">E2</option><option value="e3">E3</option><option value="e4">E4</option>
				</select></label>
				<label>Filter profile<select bind:value={filterProfile}>
					<option value="">All</option>
					{#each profiles as item}<option value={item}>{item}</option>{/each}
				</select></label>
			</div>
			<div class="fields">
				<button type="button" disabled={!visible.length} onclick={() => download('json')}>Export JSON</button>
				<button type="button" disabled={!visible.length} onclick={() => download('csv')}>Export CSV</button>
				<label>Import dataset JSON<input type="file" accept=".json,application/json" disabled={!clientReady} onchange={importHistory} /></label>
			</div>
			{#if historyError}<p role="alert">{historyError}</p>{/if}
			{#if visible.length}
				<ul class="history">
					{#each visible as item (item.id)}
						<li><button type="button" aria-pressed={opened === item.id} onclick={() => opened = item.id}>
							{item.modelId} · {item.engine.toUpperCase()} · {producerProfileForRun(item)} · {new Date(item.createdAt).toLocaleString()}
						</button></li>
					{/each}
				</ul>
			{:else}<p>No saved runs match these filters.</p>{/if}
			{#if selected}
				{@const evidence = simpleEvidence(selected)}
				<article aria-label="Saved benchmark">
					<h3>{selected.modelId} · {producerProfileForRun(selected)}</h3>
					<p class="notes">{evidence?.review.notes || 'No visual notes recorded.'}</p>
					<p>Artifact {show(selected.measurements.fileBytes)} bytes · Original {show(selected.measurements.sourceBytes)} bytes · Reduction {show(selected.measurements.sizeReductionPercent)}{typeof selected.measurements.sizeReductionPercent === 'number' ? '%' : ''}</p>
					<p>Producer wall clock {show(selected.measurements.producerWallClockMs)} ms · Ready {show(selected.measurements.readyFromLoadMs)} ms</p>
					<p>Artifact SHA-256 <code>{selected.artifactSha256 ?? 'NOT_RUN'}</code></p>
					{#each selected.warnings as warning}<p class="warning">{warning}</p>{/each}
					{#if selected.screenshot}<img src={selected.screenshot} alt="Saved benchmark viewport" />{/if}
					{#if related.length}
						<h4>Related Exact / Visual runs by source SHA-256</h4>
						{#each related as item (item.id)}
							<button type="button" onclick={() => opened = item.id}>{item.profile} · {show(item.measurements.fileBytes)} bytes · {new Date(item.createdAt).toLocaleString()}</button>
						{/each}
					{/if}
				</article>
			{/if}
		</section>
	</main>
</div>

<style>
	.simple { max-width: 1160px; padding: 1.25rem; margin: auto; }
	h1, h2, h3 { margin: 0 0 .5rem; }
	form, section, fieldset, article, .preview { min-width: 0; border: 1px solid var(--color-border); border-radius: .65rem; background: var(--color-surface); padding: .9rem; }
	form, section { margin-block: 1rem; }
	fieldset { margin: 0 0 .75rem; }
	legend { font-weight: 650; }
	.work { display: grid; grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr); gap: .9rem; margin-bottom: .85rem; }
	.fields { display: flex; flex-wrap: wrap; align-items: end; gap: .65rem; }
	label { display: grid; gap: .25rem; margin: .4rem 0; font-size: .9rem; }
	.inline { display: flex; align-items: center; }
	input, select, textarea { max-width: 100%; padding: .4rem; color: var(--color-text); background: var(--color-bg); border: 1px solid var(--color-border); border-radius: .35rem; }
	textarea { resize: vertical; }
	button { padding: .45rem .7rem; border: 1px solid var(--color-border); border-radius: .35rem; color: var(--color-text); background: var(--color-surface-muted); cursor: pointer; }
	button:disabled { opacity: .55; cursor: default; }
	button.save { color: white; background: var(--color-primary-strong); }
	.canvas { height: clamp(240px, 41vh, 440px); background: var(--color-canvas); position: relative; }
	.canvas :global(canvas) { display: block; touch-action: none; }
	.warning, [role="alert"] { color: var(--color-warning); }
	.history { display: grid; gap: .35rem; padding: 0; list-style: none; }
	article { overflow-wrap: anywhere; }
	.notes { white-space: pre-wrap; }
	img { max-width: min(100%, 360px); }
	@media (max-width: 720px) { .work { grid-template-columns: minmax(0, 1fr); } }
</style>
