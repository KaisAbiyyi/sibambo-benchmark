<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { VISUAL_CRITERIA, type BenchmarkRun, type ResearchDataset, type VisualEvaluation } from './types';
	import { exportDatasetJson, exportEvaluationsCsv, exportRunsCsv, loadDataset, saveEvaluation, importDataset, MAX_RESEARCH_DATASET_JSON_BYTES } from './dataset';
	import { sameLoadAttempt } from './observations';
	import { readBoundedJsonText } from '@sibambo/provenance';

	type DatasetTask = 'inspect' | 'compare';

	let dataset = $state<ResearchDataset | null>(null);
	let activeTask = $state<DatasetTask | null>(null);
	let error = $state('');
	let notice = $state('');
	let importInput: HTMLInputElement;
	let referenceInput = $state<HTMLInputElement | undefined>(undefined);
	let referenceImageUrl = $state('');
	let referenceImageName = $state('');
	let leftId = $state('');
	let rightId = $state('');
	let selectedId = $state('');
	let evaluatorId = $state('');
	let sessionId = $state('');
	let referenceId = $state('');
	let referenceNote = $state('');
	let notes = $state('');
	let ratings = $state<Record<string, number | null>>({});

	onMount(() => refresh());
	let requestedRunId = $derived(page.url.searchParams.get('run') ?? '');
	let appliedRequestedRunId = '';
	let lastDraftRunId = '';
	$effect(() => {
		const requestedId = requestedRunId;
		const currentDataset = dataset;
		if (!requestedId || requestedId === appliedRequestedRunId) return;
		const requested = currentDataset?.runs.find((run) => run.id === requestedId);
		if (!requested) return;
		appliedRequestedRunId = requestedId;
		activeTask = 'inspect';
		leftId = requested.id;
		if (untrack(() => rightId) === requested.id) rightId = currentDataset?.runs.find((run) => run.id !== requested.id)?.id ?? requested.id;
		if (requested.status === 'ready' && requested.renderer?.ready) selectedId = requested.id;
	});
	$effect(() => {
		const runId = selectedId;
		if (!runId || runId === lastDraftRunId) return;
		lastDraftRunId = runId;
		ratings = {};
		notes = '';
	});
	onDestroy(() => clearReferenceImage());

	function refresh() {
		try {
			dataset = loadDataset();
			if (dataset.runs.length) {
				leftId ||= dataset.runs[0].id;
				rightId ||= dataset.runs.find((run) => run.id !== leftId)?.id ?? dataset.runs[0].id;
				selectedId ||= dataset.runs.find((run) => run.status === 'ready')?.id ?? dataset.runs[0].id;
			}
			error = '';
		} catch (cause) { error = cause instanceof Error ? cause.message : 'Could not read saved research data.'; }
	}

	function getRun(id: string): BenchmarkRun | undefined { return dataset?.runs.find((run) => run.id === id); }
	function chooseTask(task: DatasetTask) { activeTask = task; }
	function returnToTasks() { activeTask = null; }

	let left = $derived(getRun(leftId));
	let right = $derived(getRun(rightId));
	let selected = $derived(getRun(selectedId));
	let evaluations = $derived(dataset?.evaluations ?? []);
	let selectedEvaluations = $derived(evaluations.filter((evaluation) => evaluation.runId === selectedId));
	let ratingSummary = $derived(VISUAL_CRITERIA.map((criterion) => {
		const counts = [0, 0, 0, 0, 0];
		let notApplicable = 0;
		for (const evaluation of selectedEvaluations) {
			const rating = evaluation.ratings[criterion.id];
			if (rating === null) notApplicable++;
			else counts[rating - 1]++;
		}
		return { criterion, counts, notApplicable };
	}));

	function modelHash(run: BenchmarkRun) { return run.provenance?.model.sourceSha256 ?? null; }
	function cameraKey(run: BenchmarkRun) { return run.renderer ? JSON.stringify(run.renderer.camera) : null; }
	function readPath(value: unknown, path: string[]): unknown {
		let current = value;
		for (const key of path) {
			if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
			current = (current as Record<string, unknown>)[key];
		}
		return current;
	}
	const rendererMetricPaths: Record<string, string[]> = {
		renderCalls: ['renderer', 'renderer', 'render', 'calls'],
		submittedTriangles: ['renderer', 'renderer', 'render', 'triangles'],
		rendererGeometryCount: ['renderer', 'renderer', 'memory', 'geometries'],
		rendererTextureCount: ['renderer', 'renderer', 'memory', 'textures'],
		rendererInitializationMs: ['renderer', 'renderer', 'initializationMs'],
		sceneMeshCount: ['renderer', 'scene', 'meshCount'],
		sceneInstanceCount: ['renderer', 'scene', 'instanceCount'],
		sceneGeometryCount: ['renderer', 'scene', 'geometryCount'],
		sceneMaterialCount: ['renderer', 'scene', 'materialCount'],
		sceneUniqueTriangleSlots: ['renderer', 'scene', 'uniqueTriangles'],
		sceneInstancedMeshCount: ['renderer', 'scene', 'instancedMeshCount'],
		sceneBatchedMeshCount: ['renderer', 'scene', 'batchedMeshCount'],
		heapAfterBytes: ['renderer', 'resources', 'jsHeapBytes'],
		rendererGpuMemoryBytes: ['renderer', 'resources', 'totalGpuMemoryBytes']
	};
	function metric(run: BenchmarkRun, key: string): number | null {
		const raw = rendererMetricPaths[key] ? readPath(run, rendererMetricPaths[key])
			: key === 'firstFrameAfterBuildMs' ? readPath(run.renderer, ['firstFrameAfterBuildMs'])
			: key === 'texturesSettledAfterBuildMs' ? run.renderer?.texturesSettledAfterBuildMs
			: run.measurements[key];
		return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
	}
	const metrics = [
		{ key: 'fileBytes', label: 'Artifact size (bytes)' },
		{ key: 'sourceBytes', label: 'Original source size (bytes)' },
		{ key: 'sizeRatio', label: 'Artifact / source size ratio' },
		{ key: 'admissionMs', label: 'Hash admission (ms)' },
		{ key: 'fileReadMs', label: 'File read (ms)' },
		{ key: 'parseDecodeMs', label: 'Parse and decode (ms)' },
		{ key: 'adaptationMs', label: 'Consumer adaptation (ms)' },
		{ key: 'workerTotalMs', label: 'Worker total (ms)' },
		{ key: 'workerRoundTripMs', label: 'Worker round trip (ms)' },
		{ key: 'firstFrameAfterBuildMs', label: 'First frame after build (ms)' },
		{ key: 'texturesSettledAfterBuildMs', label: 'Textures settled after build (ms)' },
		{ key: 'firstFrameFromLoadMs', label: 'First frame from load start (ms)' },
		{ key: 'readyFromLoadMs', label: 'Ready from load start (ms)' },
		{ key: 'faces', label: 'Faces' },
		{ key: 'vertices', label: 'Vertices' },
		{ key: 'entities', label: 'Entities' },
		{ key: 'geometryBuffers', label: 'Geometry buffers' },
		{ key: 'drawGroups', label: 'Draw groups' },
		{ key: 'instances', label: 'Instances' },
		{ key: 'drawInstances', label: 'Material draw instances' },
		{ key: 'triangles', label: 'Triangles' },
		{ key: 'materials', label: 'Materials' },
		{ key: 'textures', label: 'Textures' },
		{ key: 'texturePayloadBytes', label: 'Texture payload (bytes)' },
		{ key: 'typedArrayBytes', label: 'Typed array memory (bytes)' },
		{ key: 'heapBeforeBytes', label: 'Heap before load (bytes)' },
		{ key: 'totalGpuMemoryBytes', label: 'GPU memory (bytes)' },
		{ key: 'sceneCount', label: 'Scenes' },
		{ key: 'clipPlaneCount', label: 'Clip planes' },
		{ key: 'renderCalls', label: 'Renderer draw calls' },
		{ key: 'submittedTriangles', label: 'Renderer submitted triangles' },
		{ key: 'rendererGeometryCount', label: 'Renderer geometry counter' },
		{ key: 'rendererTextureCount', label: 'Renderer texture counter' },
		{ key: 'sceneMeshCount', label: 'Scene mesh count' },
		{ key: 'sceneInstanceCount', label: 'Scene instance count' },
		{ key: 'sceneGeometryCount', label: 'Scene geometry count' },
		{ key: 'sceneMaterialCount', label: 'Scene material count' },
		{ key: 'sceneUniqueTriangleSlots', label: 'Surface buffer triangle slots' },
		{ key: 'sceneInstancedMeshCount', label: 'Scene instanced mesh count' },
		{ key: 'sceneBatchedMeshCount', label: 'Scene batched mesh count' },
		{ key: 'rendererInitializationMs', label: 'Renderer initialization (ms)' },
		{ key: 'heapAfterBytes', label: 'Heap after render capture (bytes)' },
		{ key: 'rendererGpuMemoryBytes', label: 'GPU memory from renderer evidence (bytes)' }
	];
	let comparisonWarnings = $derived.by(() => {
		if (!left || !right) return [];
		const warnings: string[] = [];
		if (left.id === right.id) warnings.push('Both sides show the same saved run; this is a self-comparison, not independent evidence.');
		const aHash = modelHash(left); const bHash = modelHash(right);
		if (!aHash || !bHash) warnings.push('A source model hash is missing, so model identity cannot be confirmed.');
		else if (aHash.toLowerCase() !== bHash.toLowerCase()) warnings.push('The runs use different source model hashes.');
		const stableEnvironmentKeys = ['userAgent', 'platform', 'language', 'hardwareConcurrency', 'deviceMemoryGiB', 'timezone', 'devServer'];
		const environmentA = Object.fromEntries(stableEnvironmentKeys.map((key) => [key, left.environment[key] ?? null]));
		const environmentB = Object.fromEntries(stableEnvironmentKeys.map((key) => [key, right.environment[key] ?? null]));
		if (JSON.stringify(environmentA) !== JSON.stringify(environmentB)) warnings.push('The recorded browser or device environments differ.');
		if (sameLoadAttempt(left, right)) warnings.push('These observations came from the same load attempt; treat them as one observation, not independent runs.');
		if (left.consumer.commitSha !== right.consumer.commitSha) warnings.push('Consumer commit SHAs differ.');
		if (left.consumer.sourceTreeSha256 !== right.consumer.sourceTreeSha256) warnings.push('Consumer source tree hashes differ.');
		if (left.consumer.version !== right.consumer.version) warnings.push('Consumer versions differ.');
		if (left.profile !== right.profile) warnings.push('The rendering profiles differ.');
		if (!left.renderer || !right.renderer) warnings.push('Camera evidence is missing for at least one run.');
		else {
			if (cameraKey(left) !== cameraKey(right)) warnings.push('The camera settings differ.');
			if (JSON.stringify(left.renderer.viewport) !== JSON.stringify(right.renderer.viewport)) warnings.push('The capture viewport or pixel ratio differs.');
		}
		const timingA = left.diagnostics.timingDefinitions;
		const timingB = right.diagnostics.timingDefinitions;
		if (!timingA || !timingB) warnings.push('Timing definition evidence is missing for at least one run.');
		else if (JSON.stringify(timingA) !== JSON.stringify(timingB)) warnings.push('The recorded timing definitions differ.');
		if (left.status !== 'ready' || right.status !== 'ready' || !left.renderer?.ready || !right.renderer?.ready) warnings.push('At least one run is not marked ready.');
		if (metrics.some(({ key }) => key.endsWith('Ms') && (metric(left, key) === null || metric(right, key) === null))) warnings.push('At least one timing measurement is unavailable.');
		return warnings;
	});

	function download(filename: string, contents: string, type: string) {
		const blob = new Blob([contents], { type }); const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
	}
	function exportJson() { if (!dataset) return; try { download('sibambo-research-dataset.json', exportDatasetJson(dataset), 'application/json'); error = ''; notice = 'Dataset exported.'; } catch (cause) { showError(cause); } }
	function exportRuns() { if (!dataset) return; try { download('sibambo-research-runs.csv', exportRunsCsv(dataset), 'text/csv;charset=utf-8'); error = ''; notice = 'Run metrics exported.'; } catch (cause) { showError(cause); } }
	function exportRatings() { if (!dataset) return; try { download('sibambo-research-evaluations.csv', exportEvaluationsCsv(dataset), 'text/csv;charset=utf-8'); error = ''; notice = 'Evaluations exported.'; } catch (cause) { showError(cause); } }
	function showError(cause: unknown) { error = cause instanceof Error ? cause.message : 'The research dataset operation failed.'; notice = ''; }
	function clearReferenceImage() {
		if (referenceImageUrl) URL.revokeObjectURL(referenceImageUrl);
		referenceImageUrl = '';
		referenceImageName = '';
		if (referenceInput) referenceInput.value = '';
	}
	function selectReference(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (!file) return;
		clearReferenceImage();
		referenceImageUrl = URL.createObjectURL(file);
		referenceImageName = file.name;
	}
	async function importFile(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0]; if (!file) return;
		try { dataset = importDataset(await readBoundedJsonText(file, 'Research dataset', MAX_RESEARCH_DATASET_JSON_BYTES)); error = ''; notice = `Imported and merged ${file.name}.`; refresh(); }
		catch (cause) { showError(cause); }
		finally { if (importInput) importInput.value = ''; }
	}
	function submitEvaluation(event: SubmitEvent) {
		event.preventDefault();
		if (!selected || selected.status !== 'ready' || !selected.renderer?.ready) { error = 'Choose a saved run marked ready before rating it.'; return; }
		const evaluation: VisualEvaluation = {
			schemaVersion: 1, id: crypto.randomUUID(), runId: selected.id,
			evaluatorId, sessionId, referenceId, referenceNote, createdAt: new Date().toISOString(),
			ratings: Object.fromEntries(VISUAL_CRITERIA.map(({ id }) => [id, ratings[id] ?? null])) as VisualEvaluation['ratings'], notes
		};
		try { dataset = saveEvaluation(evaluation); error = ''; notice = 'Evaluation saved.'; ratings = {}; notes = ''; refresh(); }
		catch (cause) { showError(cause); }
	}
</script>

<svelte:head>
	<title>Benchmark research dataset · Sibambo</title>
	<meta name="description" content="Compare saved rendering benchmark runs and collect linked visual evaluations." />
</svelte:head>

<main class="page">
	{#if !activeTask}
		<section class="task-home" aria-labelledby="dataset-home-title">
			<div class="home-heading">
				<div>
					<p class="eyebrow">RENDERING STUDY · LOCAL DATASET</p>
					<h1 id="dataset-home-title">Choose a Benchmark task</h1>
					<p>Inspect one saved run, compare engine evidence, or open a capture workspace. Saved records stay in this browser until you export them.</p>
				</div>
				<div class="count">
					<strong>{dataset?.runs.length ?? '—'}</strong><span>saved runs</span>
					<strong>{dataset?.evaluations.length ?? '—'}</strong><span>evaluations</span>
				</div>
			</div>
			<div class="task-choices" aria-label="Benchmark tasks">
				<button class="task-choice" type="button" onclick={() => chooseTask('inspect')}>
					<strong>Inspect a run</strong>
					<span>{dataset?.runs.length ? 'Review one saved model, its evidence label, and recorded measurements.' : 'Choose a saved run after opening or importing a dataset.'}</span>
				</button>
				<button class="task-choice" type="button" onclick={() => chooseTask('compare')}>
					<strong>Compare engines</strong>
					<span>Open an engine workspace or compare two saved rendering runs.</span>
				</button>
				<a class="task-choice" href="/capture">
					<strong>Open capture</strong>
					<span>Load one E4 BOMC model and record a local rendering observation.</span>
				</a>
			</div>
		</section>

		<nav class="section-navigation" aria-label="Dataset sections">
			<a href="#engine-workspaces">Engines</a>
			<a href="#run-comparison" aria-label="Compare runs">Compare</a>
			<a href="#human-evaluation">Rate</a>
			<a href="#portable-records">Export</a>
		</nav>
	{:else}
		<section class="task-bar" aria-label="Current Benchmark task">
			<div>
				<strong>{activeTask === 'inspect' ? 'Inspect a run' : 'Compare engines'}</strong>
				<span>{activeTask === 'inspect' ? left ? `${left.engine.toUpperCase()} · ${left.fileName} · ${left.provenance ? 'provenance matched' : 'file only'}` : 'Choose a saved run.' : 'Engine workspaces and stored run comparison'}</span>
			</div>
			<button type="button" onclick={returnToTasks}>All tasks</button>
		</section>
	{/if}

	{#if error}<div class="message error" role="alert">{error}</div>{/if}
	{#if notice}<div class="message success" role="status">{notice}</div>{/if}

	<!-- INSPECT TASK -->
	{#if activeTask === 'inspect'}
		<section id="run-inspection" class="panel run-inspection">
			<div class="section-title">
				<div>
					<p class="eyebrow">ONE SAVED RUN</p>
					<h2>Inspect a saved run</h2>
				</div>
				<label class="run-picker">Current run
					<select aria-label="Run to inspect" bind:value={leftId}>
						{#each dataset?.runs ?? [] as run}
							<option value={run.id}>{run.engine.toUpperCase()} · {run.fileName} · {new Date(run.createdAt).toLocaleString()}</option>
						{/each}
					</select>
				</label>
			</div>
			{#if left}
				<div class="run-inspection-grid">
					<article class="run-card">
						<div class="run-title">
							<span>ACTIVE RUN</span>
							<strong>{left.engine.toUpperCase()} <small>· {left.status}</small></strong>
						</div>
						{#if left.screenshot}
							<img class="thumb" src={left.screenshot} alt="Saved screenshot for {left.fileName}, {left.engine.toUpperCase()}" />
						{:else}
							<div class="thumb empty-thumb">No screenshot saved</div>
						{/if}
						<dl>
							<dt>Model</dt><dd>{left.modelId === 'unknown' ? 'Unavailable' : left.modelId}</dd>
							<dt>Evidence level</dt><dd>{left.provenance ? 'Provenance matched · operator-attested' : 'File-only · producer not recorded'}</dd>
							<dt>File</dt><dd>{left.fileName}</dd>
							<dt>Artifact hash</dt><dd class="hash">{left.artifactSha256}</dd>
							<dt>Source hash</dt><dd class="hash">{modelHash(left) ?? 'Missing'}</dd>
							<dt>Profile</dt><dd>{left.profile}</dd>
							<dt>Saved</dt><dd>{new Date(left.createdAt).toLocaleString()}</dd>
						</dl>
					</article>
					<details class="measurement-details">
						<summary>Recorded measurements and renderer evidence</summary>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
						<div class="metric-wrap" role="region" aria-label="Selected run measurements" tabindex="0">
							<table>
								<caption>Timing labels name their clock origin; missing values are N/A.</caption>
								<thead><tr><th scope="col">Measurement</th><th scope="col">Value</th></tr></thead>
								<tbody>
									{#each metrics as item}
										<tr><th scope="row">{item.label}</th><td>{metric(left, item.key) ?? 'N/A'}</td></tr>
									{/each}
									<tr><th scope="row">Ready</th><td>{left.renderer?.ready ? 'Yes' : 'N/A'}</td></tr>
								</tbody>
							</table>
						</div>
					</details>
				</div>
			{:else}
				<p class="empty-state">No saved runs yet. Open a capture or import a dataset JSON record to begin.</p>
			{/if}
		</section>

		<section id="human-evaluation" class="panel review">
			<div class="section-title">
				<div>
					<p class="eyebrow">HUMAN EVALUATION</p>
					<h2>Rate this run</h2>
				</div>
				<p>Use the same scale for every criterion: 1 is lowest, 5 is highest, and N/A means it cannot be judged.</p>
			</div>
			{#if dataset?.runs.length}
				<form onsubmit={submitEvaluation}>
					<label class="wide">Ready rendered run
						<select bind:value={selectedId}>
							{#each dataset.runs.filter((run) => run.status === 'ready' && run.renderer?.ready) as run}
								<option value={run.id}>{run.engine.toUpperCase()} · {run.fileName} · {run.modelId === 'unknown' ? 'ID unavailable' : run.modelId} · {run.provenance ? 'provenance-matched' : 'file-only'}</option>
							{/each}
						</select>
					</label>
					<div class="form-grid">
						<label>Evaluator pseudonym<input required bind:value={evaluatorId} autocomplete="off" /></label>
						<label>Session ID<input required bind:value={sessionId} autocomplete="off" /></label>
						<label>Original reference ID<input required bind:value={referenceId} autocomplete="off" /></label>
						<label>Reference note<input bind:value={referenceNote} /></label>
					</div>
					<div class="reference-tools">
						<div>
							<strong>View against the original</strong>
							<p>Choose an optional local reference image for this session. It stays in this page and is not saved with the dataset. Reference IDs and notes are recorded as supplied; the image is not verified.</p>
							<input bind:this={referenceInput} class="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onchange={selectReference} />
							<button type="button" onclick={() => referenceInput?.click()}>Choose reference image</button>
							{#if referenceImageName}
								<span class="reference-name">{referenceImageName}</span>
								<button type="button" class="clear-button" onclick={clearReferenceImage}>Clear image</button>
							{/if}
						</div>
						<div class="reference-compare">
							{#if referenceImageUrl}
								<figure>
									<img src={referenceImageUrl} alt="Local original reference image: {referenceImageName}" />
									<figcaption>Local reference · not stored</figcaption>
								</figure>
							{:else}
								<div class="reference-placeholder">Original reference<br />Choose an image to preview</div>
							{/if}
							{#if selected?.screenshot}
								<figure>
									<img src={selected.screenshot} alt="Saved engine rendering for {selected.fileName}" />
									<figcaption>{selected.engine.toUpperCase()} saved rendering</figcaption>
								</figure>
							{:else}
								<div class="reference-placeholder">No saved rendering<br />for this run</div>
							{/if}
						</div>
					</div>
					<div class="rating-list">
						{#each VISUAL_CRITERIA as criterion}
							<label>{criterion.label}
								<select aria-label="{criterion.label} rating" bind:value={ratings[criterion.id]}>
									<option value={null}>N/A</option>
									{#each [1, 2, 3, 4, 5] as score}<option value={score}>{score}</option>{/each}
								</select>
							</label>
						{/each}
					</div>
					<label class="wide">Evaluator notes<textarea rows="3" bind:value={notes}></textarea></label>
					<button class="primary" type="submit" disabled={!dataset.runs.some((run) => run.status === 'ready' && run.renderer?.ready)}>Save evaluation</button>
				</form>
			{:else}
				<p class="empty-state">No saved ready runs are available to rate.</p>
			{/if}

			{#if selectedEvaluations.length}
				<div class="rating-summary">
					<h3>Ordinal rating distribution <small>({selectedEvaluations.length} evaluation{selectedEvaluations.length === 1 ? '' : 's'} · counts only; no mean score)</small></h3>
					{#each ratingSummary as row}
						<div class="summary-row">
							<strong>{row.criterion.label}</strong>
							<span>
								{#each row.counts as count, i}<span>{i + 1}: {count}</span>{/each}
								<span>N/A: {row.notApplicable}</span>
							</span>
						</div>
					{/each}
				</div>
			{/if}

			<div class="evaluation-list">
				<h3>Saved evaluations for this run <span>({selectedEvaluations.length})</span></h3>
				{#if selectedEvaluations.length}
					<p class="table-scroll-note">Swipe sideways to read each saved field.</p>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div class="table-scroll" role="region" aria-label="Saved evaluations" tabindex="0">
						<table>
							<thead>
								<tr><th>Evaluator</th><th>Session</th><th>Reference</th><th>Ratings (geometry · similarity · materials · color · detail · artifacts · overall)</th><th>Notes</th></tr>
							</thead>
							<tbody>
								{#each selectedEvaluations as evaluation}
									<tr>
										<td>{evaluation.evaluatorId}</td>
										<td>{evaluation.sessionId}</td>
										<td>{evaluation.referenceId}<br /><small>{evaluation.referenceNote}</small></td>
										<td>{VISUAL_CRITERIA.map(({ id }) => evaluation.ratings[id] ?? 'N/A').join(' · ')}</td>
										<td>{evaluation.notes || '—'}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{:else}
					<p class="empty-state">No evaluation is linked to the selected run yet.</p>
				{/if}
			</div>
		</section>
	{/if}

	<!-- COMPARE TASK OR HOME -->
	{#if !activeTask || activeTask === 'compare'}
		<section id="engine-workspaces" class="panel engines">
			<div class="section-title">
				<div>
					<p class="eyebrow">ENGINE WORKSPACES</p>
					<h2>Choose a benchmark engine</h2>
				</div>
				<p>Each engine imports in a Benchmark-owned worker. Historical capture parity is a separate review gate. E4 remains a candidate pending cross-model validation.</p>
			</div>
			<div class="engine-grid">
				{#each ['e1', 'e2', 'e3', 'e4'] as engine, i}
					<a class="engine" href={engine === 'e4' ? '/capture' : `/historical/${engine}`}>
						<span class="engine-label">ENGINE {i + 1}</span>
						<strong>{engine.toUpperCase()}</strong>
						<span>{engine === 'e1' ? 'Open tiered JSON 2.0 ↗' : engine === 'e2' ? 'Open canonical v3 ↗' : engine === 'e3' ? 'Open CleanPKG 1.0 ↗' : 'Open BOMC 1.2 capture ↗'}</span>
					</a>
				{/each}
			</div>
		</section>

		<section id="run-comparison" class="panel">
			<div class="section-title">
				<div>
					<p class="eyebrow">ENGINE COMPARISON</p>
					<h2>Compare stored runs</h2>
				</div>
				<p>Saved screenshots and run metadata remain available without loading multiple models.</p>
			</div>
			{#if dataset?.runs.length}
				<div class="selectors">
					<label>Run A<select bind:value={leftId}>{#each dataset.runs as run}<option value={run.id}>{run.engine.toUpperCase()} · {run.fileName} · {new Date(run.createdAt).toLocaleString()}</option>{/each}</select></label>
					<label>Run B<select bind:value={rightId}>{#each dataset.runs as run}<option value={run.id}>{run.engine.toUpperCase()} · {run.fileName} · {new Date(run.createdAt).toLocaleString()}</option>{/each}</select></label>
				</div>
				{#if left && right}
					<div class="compare-grid">
						{#each [left, right] as run, i}
							<article class="run-card">
								<div class="run-title">
									<span>RUN {i ? 'B' : 'A'}</span>
									<strong>{run.engine.toUpperCase()} <small>· {run.status}</small></strong>
								</div>
								{#if run.screenshot}
									<img class="thumb" src={run.screenshot} alt="Saved screenshot for {run.fileName}, {run.engine.toUpperCase()}" />
								{:else}
									<div class="thumb empty-thumb">No screenshot saved</div>
								{/if}
								<dl>
									<dt>Model</dt><dd>{run.modelId === 'unknown' ? 'Unavailable' : run.modelId}</dd>
									<dt>Evidence level</dt><dd>{run.provenance ? 'Provenance matched · operator-attested' : 'File-only · producer not recorded'}</dd>
									<dt>File</dt><dd>{run.fileName}</dd>
									<dt>Source hash</dt><dd class="hash">{modelHash(run) ?? 'Missing'}</dd>
									<dt>Profile</dt><dd>{run.profile}</dd>
									<dt>Environment</dt><dd>{String(run.environment.browser ?? run.environment.userAgent ?? 'Unrecorded')} · {String(run.environment.platform ?? run.environment.os ?? run.environment.timezone ?? 'Unrecorded')}</dd>
								</dl>
							</article>
						{/each}
					</div>
					<div class="warnings" class:clear={comparisonWarnings.length === 0}>
						<strong>{comparisonWarnings.length ? 'Controlled comparison checks' : 'Recorded conditions match'}</strong>
						{#if comparisonWarnings.length}
							<ul>{#each comparisonWarnings as warning}<li>{warning}</li>{/each}</ul>
						{:else}
							<p>Hashes, environment, camera, profile, and available timings match. This does not establish scientific equivalence.</p>
						{/if}
					</div>
					<p class="table-scroll-note">Swipe sideways to see every comparison value.</p>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div class="metric-wrap" role="region" aria-label="Common run metrics" tabindex="0">
						<table>
							<caption>Common run metrics · each timing label names its clock origin; missing values are N/A</caption>
							<thead>
								<tr><th scope="col">Metric</th><th scope="col">Run A</th><th scope="col">Run B</th></tr>
							</thead>
							<tbody>
								{#each metrics as item}
									<tr><th scope="row">{item.label}</th><td>{metric(left, item.key) ?? 'N/A'}</td><td>{metric(right, item.key) ?? 'N/A'}</td></tr>
								{/each}
								<tr><th scope="row">Ready</th><td>{left.renderer?.ready ? 'Yes' : 'N/A'}</td><td>{right.renderer?.ready ? 'Yes' : 'N/A'}</td></tr>
							</tbody>
						</table>
					</div>
				{/if}
			{:else}
				<p class="empty-state">No saved runs yet. Run an engine benchmark and save its evidence to begin.</p>
			{/if}
		</section>
	{/if}

	<details id="portable-records" class="records-details">
		<summary>Import and export research records</summary>
		<section class="panel exports">
			<div class="section-title">
				<div>
					<p class="eyebrow">PORTABLE RESEARCH RECORDS</p>
					<h2>Import and export</h2>
				</div>
				<p>JSON preserves the dataset for later import. CSV files are spreadsheet-safe; missing metrics and ratings export as N/A.</p>
			</div>
			<div class="actions">
				<button onclick={exportJson}>Export dataset JSON</button>
				<button onclick={exportRuns}>Export run metrics CSV</button>
				<button onclick={exportRatings}>Export evaluations CSV</button>
				<button onclick={() => importInput.click()}>Import and merge JSON</button>
				<input bind:this={importInput} type="file" accept="application/json,.json" hidden onchange={importFile} />
			</div>
			<p class="storage-note">Portable JSON supports up to 16 MiB, including screenshots; this browser stores up to 8 MiB locally. Large imports may need older runs removed before they fit. Keep an exported copy for records that need to move between devices.</p>
		</section>
	</details>
	<footer>Ratings are ordinal and descriptive. Reference images and IDs are evaluator supplied; no automatic similarity score or model certification is produced.</footer>
</main>

<style>
	.page { width: min(1220px, 100%); margin: 0 auto; padding: 0 24px 38px; }
	.eyebrow { margin: 0 0 8px; color: var(--color-primary); font-size: 9px; font-weight: 750; letter-spacing: .13em; }
	.count { display: grid; grid-template-columns: auto auto; align-items: baseline; column-gap: 9px; color: var(--color-text-muted); font-size: 11px; }
	.count strong { color: var(--color-primary-strong); font-size: 21px; }
	.panel { margin: 13px 0; padding: 20px; border: 1px solid var(--color-border); border-radius: 12px; background: var(--color-surface); box-shadow: var(--shadow-soft); }
	.section-title { display: flex; align-items: end; justify-content: space-between; gap: 22px; margin-bottom: 16px; }
	.section-title h2 { margin: 0; color: var(--color-text); font-size: 18px; font-weight: 700; letter-spacing: -.025em; }
	.section-title > p { max-width: 430px; margin: 0; color: var(--color-text-muted); font-size: 11px; line-height: 1.5; }
	.engine-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 9px; }
	.engine { display: grid; grid-template-columns: 1fr; align-content: space-between; min-height: 115px; padding: 14px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-surface); color: inherit; text-decoration: none; transition: transform .12s ease, border-color .12s ease; }
	.engine:hover { transform: translateY(-2px); border-color: var(--color-primary-border); }
	.engine-label { color: var(--color-primary); font-size: 9px; font-weight: 750; letter-spacing: .08em; }
	.engine strong { color: var(--color-text); font-size: 24px; font-weight: 800; }
	.engine span:last-child { margin-top: 10px; color: var(--color-text-muted); font-size: 11px; }
	.selectors { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-bottom: 16px; }
	.selectors label { display: grid; gap: 6px; color: var(--color-text-secondary); font-size: 11px; font-weight: 650; }
	.compare-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
	.run-card { border: 1px solid var(--color-border); border-radius: 9px; background: var(--color-surface-muted); }
	.run-title { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--color-border); }
	.run-title span { color: var(--color-primary); font-size: 10px; font-weight: 750; }
	.run-title strong { color: var(--color-text); font-size: 13px; }
	.run-title small { color: var(--color-text-muted); font-weight: 500; }
	.thumb { width: 100%; height: 210px; object-fit: contain; background: var(--color-canvas); }
	.empty-thumb { display: grid; place-content: center; color: var(--color-text-muted); font-size: 11px; }
	dl { display: grid; grid-template-columns: 110px 1fr; row-gap: 5px; margin: 0; padding: 12px; font-size: 11px; }
	dt { color: var(--color-text-muted); }
	dd { margin: 0; color: var(--color-text); word-break: break-all; }
	dd.hash { font-family: ui-monospace, monospace; font-size: 10px; }
	.warnings { margin-top: 14px; padding: 12px; border: 1px solid var(--color-warning); border-radius: 8px; background: color-mix(in srgb, var(--color-warning) 8%, var(--color-surface)); font-size: 11px; }
	.warnings.clear { border-color: var(--color-success); background: color-mix(in srgb, var(--color-success) 8%, var(--color-surface)); }
	.warnings ul { margin: 6px 0 0; padding-left: 18px; }
	.warnings p { margin: 4px 0 0; }
	.metric-wrap, .table-scroll { max-height: 480px; overflow: auto; margin-top: 14px; border: 1px solid var(--color-border); border-radius: 8px; }
	table { width: 100%; border-collapse: collapse; font-size: 11px; }
	th, td { padding: 7px 11px; border-bottom: 1px solid var(--color-border); text-align: left; }
	tbody tr:last-child th, tbody tr:last-child td { border-bottom: none; }
	tbody tr:hover { background: color-mix(in srgb, var(--color-primary-soft) 40%, transparent); }
	caption { padding: 8px; caption-side: bottom; color: var(--color-text-muted); font-size: 10px; }
	.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
	.form-grid label, .wide { display: grid; gap: 5px; color: var(--color-text-secondary); font-size: 11px; font-weight: 650; }
	.wide { margin-bottom: 12px; }
	.reference-tools { margin-bottom: 14px; padding: 14px; border: 1px solid var(--color-border); border-radius: 9px; background: var(--color-surface-muted); }
	.reference-compare { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 10px; }
	.reference-compare figure, .reference-placeholder { height: 180px; margin: 0; border: 1px solid var(--color-border); border-radius: 7px; overflow: hidden; background: var(--color-canvas); }
	.reference-compare img { width: 100%; height: 150px; object-fit: contain; }
	.reference-compare figcaption { padding: 4px 8px; background: var(--color-surface); color: var(--color-text-muted); font-size: 9px; }
	.reference-placeholder { display: grid; place-content: center; text-align: center; color: var(--color-text-muted); font-size: 11px; }
	.rating-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-bottom: 14px; }
	.rating-list label { display: grid; gap: 4px; color: var(--color-text-secondary); font-size: 11px; font-weight: 650; }
	.rating-summary { margin-top: 16px; padding: 14px; border: 1px solid var(--color-border); border-radius: 9px; background: var(--color-surface-muted); }
	.rating-summary h3 { margin: 0 0 10px; font-size: 12px; }
	.summary-row { display: flex; justify-content: space-between; padding: 4px 0; border-top: 1px solid var(--color-border); font-size: 11px; }
	.records-details { margin: 14px 0; }
	.records-details summary { padding: 12px 16px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); color: var(--color-text); font-size: 12px; font-weight: 650; cursor: pointer; list-style: none; }
	.records-details summary::-webkit-details-marker { display: none; }
	.actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
	.storage-note { color: var(--color-text-muted); font-size: 10px; }
	footer { margin-top: 24px; color: var(--color-text-muted); font-size: 10px; text-align: center; }

	.task-home { margin-bottom: 24px; padding: 24px; border: 1px solid var(--color-border); border-radius: 12px; background: var(--color-surface); box-shadow: var(--shadow-soft); }
	.home-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; margin-bottom: 20px; }
	.home-heading h1 { margin: 0 0 8px; font-size: 24px; font-weight: 800; letter-spacing: -0.03em; color: var(--color-text); }
	.home-heading p { margin: 0; font-size: 13px; color: var(--color-text-muted); max-width: 600px; line-height: 1.5; }
	.task-choices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
	.task-choice { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 16px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-surface-muted); color: inherit; text-decoration: none; text-align: left; cursor: pointer; transition: all 0.15s ease; }
	.task-choice:hover { border-color: var(--color-primary-border); background: var(--color-surface); transform: translateY(-2px); box-shadow: var(--shadow-soft); }
	.task-choice strong { font-size: 14px; font-weight: 700; color: var(--color-text); }
	.task-choice span { font-size: 11px; color: var(--color-text-muted); line-height: 1.45; }

	.task-bar { display: flex; justify-content: space-between; align-items: center; gap: 16px; margin: 12px 0 16px; padding: 12px 18px; border: 1px solid var(--color-primary-border); border-radius: 10px; background: var(--color-primary-soft); }
	.task-bar strong { font-size: 13px; font-weight: 750; color: var(--color-primary-strong); }
	.task-bar span { margin-left: 8px; font-size: 11px; color: var(--color-text-secondary); }
	.task-bar button { padding: 6px 14px; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-surface); color: var(--color-text); font-size: 11px; font-weight: 650; cursor: pointer; }

	.section-navigation {
		display: flex;
		gap: 10px;
		margin: 12px 0 20px;
		padding: 6px 0;
	}
	.section-navigation a {
		display: inline-flex;
		min-height: 44px;
		align-items: center;
		justify-content: center;
		padding: 0 16px;
		border: 1px solid var(--color-border);
		border-radius: 8px;
		background: var(--color-surface);
		color: var(--color-text-secondary);
		font-size: 12px;
		font-weight: 600;
		text-decoration: none;
		transition: all 0.15s ease;
	}
	.section-navigation a:hover {
		border-color: var(--color-primary-border);
		color: var(--color-primary);
		background: var(--color-surface-muted);
	}

	@media (max-width: 900px) {
		.page { padding-right: 18px; padding-left: 18px; }
		.engine-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.task-choices { grid-template-columns: 1fr; }
	}
	@media (max-width: 700px) {
		.page { padding: 0 14px 28px; }
		.count { grid-template-columns: auto auto auto auto; gap: 7px; }
		.count strong { font-size: 17px; }
		.panel { padding: 15px; }
		.section-title { align-items: flex-start; flex-direction: column; gap: 7px; }
		.page .engine-grid { grid-template-columns: minmax(0, 1fr); gap: 8px; }
		.page .engine-grid .engine { min-height: 78px; grid-template-columns: 78px minmax(0, 1fr); grid-template-rows: auto auto; align-content: center; column-gap: 12px; row-gap: 2px; padding: 11px 13px; }
		.page .engine-grid .engine-label { grid-column: 1; grid-row: 1; font-size: 10px; }
		.page .engine-grid .engine strong { grid-column: 1; grid-row: 2; font-size: 20px; }
		.page .engine-grid .engine > span:last-child { grid-column: 2; grid-row: 1 / span 2; margin: 0; font-size: 12px; }
		.selectors, .compare-grid, .form-grid, .rating-list, .reference-compare { grid-template-columns: 1fr; }
		.thumb { height: 175px; }
		.summary-row { align-items: flex-start; flex-direction: column; }
		.page .section-navigation { position: sticky; top: 48px; z-index: 8; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; margin: 0 -2px 10px; padding: 6px 0; border-bottom: 1px solid var(--color-border); background: color-mix(in srgb, var(--color-bg) 96%, transparent); }
		.page .section-navigation a { display: flex; min-width: 0; min-height: 44px; align-items: center; justify-content: center; padding: 3px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); color: var(--color-text-secondary); font-size: 10px; font-weight: 650; text-align: center; text-decoration: none; }
		.page .section-navigation a:hover, .page .section-navigation a:focus-visible { border-color: var(--color-primary-border); color: var(--color-primary-strong); }
		.page #engine-workspaces, .page #run-comparison, .page #human-evaluation, .page #portable-records { scroll-margin-top: 108px; }
		.page .actions button, .page .reference-tools button, .page .selectors select, .page .form-grid input, .page .wide select, .page .wide textarea, .page .rating-list select { min-height: 44px; }
		.page .rating-list label { min-height: 48px; font-size: 12px; }
		.page .actions button { flex: 1 1 100%; text-align: center; }
		.page .metric-wrap, .page .table-scroll { max-width: 100%; overscroll-behavior-inline: contain; scrollbar-color: var(--color-primary-border) transparent; }
		.page .metric-wrap table, .page .table-scroll table { min-width: 600px; }
		.page .table-scroll-note { display: block; margin: 10px 0 -7px; color: var(--color-text-muted); font-size: 11px; }
		.task-home { padding: 16px; }
		.home-heading { flex-direction: column; gap: 12px; }
		.task-choices { grid-template-columns: 1fr; }
	}
	@media (max-width: 380px) {
		.page { padding-right: 12px; padding-left: 12px; }
		.panel { padding: 13px; }
		.page .engine-grid .engine { grid-template-columns: 68px minmax(0, 1fr); column-gap: 9px; }
	}
</style>
