<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { VISUAL_CRITERIA, type BenchmarkRun, type ResearchDataset, type VisualEvaluation } from './types';
	import { exportDatasetJson, exportEvaluationsCsv, exportRunsCsv, loadDataset, saveEvaluation, importDataset, MAX_RESEARCH_DATASET_JSON_BYTES } from './dataset';
	import { sameLoadAttempt } from './observations';
	import { readBoundedJsonText } from '@sibambo/provenance';

	let dataset = $state<ResearchDataset | null>(null);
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
	<section class="hero"><div><p class="eyebrow">RENDERING STUDY · LOCAL DATASET</p><h1>Benchmark runs and visual review</h1><p class="lede">Compare saved run evidence, then record human ratings against an original reference. Stored records contain research metadata and screenshots, never live model geometry.</p></div><div class="count"><strong>{dataset?.runs.length ?? '—'}</strong><span>saved runs</span><strong>{dataset?.evaluations.length ?? '—'}</strong><span>evaluations</span></div></section>
	{#if error}<div class="message error" role="alert">{error}</div>{/if}
	{#if notice}<div class="message success" role="status">{notice}</div>{/if}
	<section class="panel engines"><div class="section-title"><div><p class="eyebrow">ENGINE WORKSPACES</p><h2>Choose a benchmark engine</h2></div><p>Each engine imports in a Benchmark-owned worker. Historical capture parity remains a separate review gate.</p></div><div class="engine-grid">{#each ['e1', 'e2', 'e3', 'e4'] as engine, i}<a class="engine" href={engine === 'e4' ? '/capture' : `/historical/${engine}`}><span class="engine-label">ENGINE {i + 1}</span><strong>{engine.toUpperCase()}</strong><span>{engine === 'e1' ? 'Open tiered JSON 2.0 ↗' : engine === 'e2' ? 'Open canonical v3 ↗' : engine === 'e3' ? 'Open CleanPKG 1.0 ↗' : 'Open verified BOMC 1.2 capture ↗'}</span></a>{/each}</div></section>
	<section class="panel"><div class="section-title"><div><p class="eyebrow">RUN COMPARISON</p><h2>Compare stored runs</h2></div><p>Photos and run metadata remain available without loading multiple models.</p></div>
		{#if dataset?.runs.length}
		<div class="selectors"><label>Run A<select bind:value={leftId}>{#each dataset.runs as run}<option value={run.id}>{run.engine.toUpperCase()} · {run.fileName} · {new Date(run.createdAt).toLocaleString()}</option>{/each}</select></label><label>Run B<select bind:value={rightId}>{#each dataset.runs as run}<option value={run.id}>{run.engine.toUpperCase()} · {run.fileName} · {new Date(run.createdAt).toLocaleString()}</option>{/each}</select></label></div>
		{#if left && right}<div class="compare-grid">{#each [left, right] as run, i}<article class="run-card"><div class="run-title"><span>RUN {i ? 'B' : 'A'}</span><strong>{run.engine.toUpperCase()} <small>· {run.status}</small></strong></div>{#if run.screenshot}<img class="thumb" src={run.screenshot} alt="Saved screenshot for {run.fileName}, {run.engine.toUpperCase()}" />{:else}<div class="thumb empty-thumb">No screenshot saved</div>{/if}<dl><dt>Model</dt><dd>{run.modelId}</dd><dt>File</dt><dd>{run.fileName}</dd><dt>Source hash</dt><dd class="hash">{modelHash(run) ?? 'Missing'}</dd><dt>Profile</dt><dd>{run.profile}</dd><dt>Environment</dt><dd>{String(run.environment.browser ?? run.environment.userAgent ?? 'Unrecorded')} · {String(run.environment.platform ?? run.environment.os ?? run.environment.timezone ?? 'Unrecorded')}</dd></dl></article>{/each}</div>
		<div class="warnings" class:clear={comparisonWarnings.length === 0}><strong>{comparisonWarnings.length ? 'Controlled comparison checks' : 'Recorded conditions match'}</strong>{#if comparisonWarnings.length}<ul>{#each comparisonWarnings as warning}<li>{warning}</li>{/each}</ul>{:else}<p>Hashes, environment, camera, profile, and available timings match. This does not establish scientific equivalence.</p>{/if}</div>
		<div class="metric-wrap"><table><caption>Common run metrics · each timing label names its clock origin; missing values are N/A</caption><thead><tr><th scope="col">Metric</th><th scope="col">Run A</th><th scope="col">Run B</th></tr></thead><tbody>{#each metrics as item}<tr><th scope="row">{item.label}</th><td>{metric(left, item.key) ?? 'N/A'}</td><td>{metric(right, item.key) ?? 'N/A'}</td></tr>{/each}<tr><th scope="row">Ready</th><td>{left.renderer?.ready ? 'Yes' : 'N/A'}</td><td>{right.renderer?.ready ? 'Yes' : 'N/A'}</td></tr></tbody></table></div>{/if}
		{:else}<p class="empty-state">No saved runs yet. Run an engine benchmark and save its evidence to begin.</p>{/if}
	</section>
	<section class="panel review"><div class="section-title"><div><p class="eyebrow">HUMAN EVALUATION</p><h2>Rate a saved run</h2></div><p>Use the same scale for every criterion: 1 is lowest, 5 is highest, and N/A means it cannot be judged.</p></div>
		{#if dataset?.runs.length}<form onsubmit={submitEvaluation}><label class="wide">Ready rendered run<select bind:value={selectedId}>{#each dataset.runs.filter((run) => run.status === 'ready' && run.renderer?.ready) as run}<option value={run.id}>{run.engine.toUpperCase()} · {run.fileName} · {run.modelId}</option>{/each}</select></label>
		<div class="form-grid"><label>Evaluator pseudonym<input required bind:value={evaluatorId} autocomplete="off" /></label><label>Session ID<input required bind:value={sessionId} autocomplete="off" /></label><label>Original reference ID<input required bind:value={referenceId} autocomplete="off" /></label><label>Reference note<input bind:value={referenceNote} /></label></div>
		<div class="reference-tools"><div><strong>View against the original</strong><p>Choose an optional local reference image for this session. It stays in this page and is not saved with the dataset. Reference IDs and notes are recorded as supplied; the image is not verified.</p><input bind:this={referenceInput} class="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onchange={selectReference} /><button type="button" onclick={() => referenceInput?.click()}>Choose reference image</button>{#if referenceImageName}<span class="reference-name">{referenceImageName}</span><button type="button" class="clear-button" onclick={clearReferenceImage}>Clear image</button>{/if}</div><div class="reference-compare">{#if referenceImageUrl}<figure><img src={referenceImageUrl} alt="Local original reference image: {referenceImageName}" /><figcaption>Local reference · not stored</figcaption></figure>{:else}<div class="reference-placeholder">Original reference<br />Choose an image to preview</div>{/if}{#if selected?.screenshot}<figure><img src={selected.screenshot} alt="Saved engine rendering for {selected.fileName}" /><figcaption>{selected.engine.toUpperCase()} saved rendering</figcaption></figure>{:else}<div class="reference-placeholder">No saved rendering<br />for this run</div>{/if}</div></div>
		<div class="rating-list">{#each VISUAL_CRITERIA as criterion}<label>{criterion.label}<select aria-label="{criterion.label} rating" bind:value={ratings[criterion.id]}><option value={null}>N/A</option>{#each [1, 2, 3, 4, 5] as score}<option value={score}>{score}</option>{/each}</select></label>{/each}</div>
		<label class="wide">Evaluator notes<textarea rows="3" bind:value={notes}></textarea></label><button class="primary" type="submit" disabled={!dataset.runs.some((run) => run.status === 'ready' && run.renderer?.ready)}>Save evaluation</button></form>
		{:else}<p class="empty-state">No saved ready runs are available to rate.</p>{/if}
		{#if selectedEvaluations.length}<div class="rating-summary"><h3>Ordinal rating distribution <small>({selectedEvaluations.length} evaluation{selectedEvaluations.length === 1 ? '' : 's'} · counts only; no mean score)</small></h3>{#each ratingSummary as row}<div class="summary-row"><strong>{row.criterion.label}</strong><span>{#each row.counts as count, i}<span>{i + 1}: {count}</span>{/each}<span>N/A: {row.notApplicable}</span></span></div>{/each}</div>{/if}
		<div class="evaluation-list"><h3>Saved evaluations for this run <span>({selectedEvaluations.length})</span></h3>{#if selectedEvaluations.length}<div class="table-scroll"><table><thead><tr><th>Evaluator</th><th>Session</th><th>Reference</th><th>Ratings (geometry · similarity · materials · color · detail · artifacts · overall)</th><th>Notes</th></tr></thead><tbody>{#each selectedEvaluations as evaluation}<tr><td>{evaluation.evaluatorId}</td><td>{evaluation.sessionId}</td><td>{evaluation.referenceId}<br /><small>{evaluation.referenceNote}</small></td><td>{VISUAL_CRITERIA.map(({ id }) => evaluation.ratings[id] ?? 'N/A').join(' · ')}</td><td>{evaluation.notes || '—'}</td></tr>{/each}</tbody></table></div>{:else}<p class="empty-state">No evaluation is linked to the selected run yet.</p>{/if}</div>
	</section>
	<section class="panel exports"><div class="section-title"><div><p class="eyebrow">PORTABLE RESEARCH RECORDS</p><h2>Import and export</h2></div><p>JSON preserves the dataset for later import. CSV files are spreadsheet-safe; missing metrics and ratings export as N/A.</p></div><div class="actions"><button onclick={exportJson}>Export dataset JSON</button><button onclick={exportRuns}>Export run metrics CSV</button><button onclick={exportRatings}>Export evaluations CSV</button><button onclick={() => importInput.click()}>Import and merge JSON</button><input bind:this={importInput} type="file" accept="application/json,.json" hidden onchange={importFile} /></div><p class="storage-note">Portable JSON supports up to 16 MiB, including screenshots; this browser stores up to 8 MiB locally. Large imports may need older runs removed before they fit. Keep an exported copy for records that need to move between devices.</p></section>
	<footer>Ratings are ordinal and descriptive. Reference images and IDs are evaluator supplied; no automatic similarity score or model certification is produced.</footer>
</main>

<style>
	:global(body){margin:0;background:#f3f5f6;color:#17252a;font-family:Inter,ui-sans-serif,system-ui,sans-serif}.page{max-width:1120px;margin:0 auto;padding:0 24px 48px}.hero{padding:42px 0 28px;display:flex;align-items:flex-end;justify-content:space-between;gap:30px}.eyebrow{margin:0 0 8px;color:#16806d;font-size:10px;font-weight:800;letter-spacing:.16em}.hero h1{margin:0;font-size:clamp(28px,4vw,42px);letter-spacing:-.045em}.lede{max-width:650px;margin:12px 0 0;color:#657477;line-height:1.6}.count{display:grid;grid-template-columns:auto auto;align-items:baseline;column-gap:9px;color:#7b888b;font-size:12px}.count strong{color:#173b37;font-size:22px}.panel{margin:16px 0;background:white;border:1px solid #e1e7e6;border-radius:12px;padding:24px;box-shadow:0 5px 18px #183d3510}.section-title{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-bottom:20px}.section-title h2{margin:0;font-size:20px;letter-spacing:-.025em}.section-title>p{max-width:430px;margin:0;color:#738184;font-size:12px;line-height:1.55}.engine-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.engine{padding:15px 16px;border:1px solid #e2e8e7;border-radius:9px;color:#18332f;text-decoration:none;display:flex;flex-direction:column;gap:7px;transition:.15s}.engine:hover{border-color:#188272;transform:translateY(-1px)}.engine-label{font-size:9px;letter-spacing:.13em;color:#758381;font-weight:750}.engine strong{font-size:23px}.engine>span:last-child{font-size:11px;color:#63817b}.selectors{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px}.selectors label,.form-grid label,.wide{display:grid;gap:6px;font-size:12px;font-weight:700;color:#425252}.selectors select,.form-grid input,.wide select,.wide textarea,.rating-list select{min-width:0;border:1px solid #d9e1df;border-radius:6px;padding:9px 10px;background:#fff;color:#263b39;font:inherit;font-weight:450}.compare-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.run-card{border:1px solid #e2e8e6;border-radius:9px;overflow:hidden}.run-title{padding:11px 14px;display:flex;justify-content:space-between;color:#17806e;background:#f7faf9;font-size:10px;letter-spacing:.09em}.run-title strong{color:#24443e;font-size:12px;letter-spacing:0}.run-title small{color:#758381;font-weight:500}.thumb{width:100%;height:210px;object-fit:contain;background:#edf1f0;display:block}.empty-thumb{display:grid;place-items:center;color:#899492;font-size:12px}.run-card dl{display:grid;grid-template-columns:105px 1fr;gap:7px 10px;padding:13px 15px;margin:0;font-size:11px}.run-card dt{color:#7a8987}.run-card dd{margin:0;min-width:0;overflow-wrap:anywhere;color:#344644}.hash{font-family:ui-monospace,monospace;font-size:10px}.warnings{margin-top:13px;padding:13px 15px;border:1px solid #eed5a1;border-radius:7px;background:#fff9ec;color:#6d5322;font-size:12px}.warnings.clear{border-color:#cfe5dc;background:#f4faf7;color:#336458}.warnings strong{font-size:12px}.warnings ul{padding-left:20px;margin:8px 0 0;line-height:1.6}.warnings p{margin:7px 0 0;line-height:1.5}.metric-wrap,.table-scroll{overflow-x:auto;margin-top:14px}table{width:100%;border-collapse:collapse;text-align:left;font-size:12px}caption{text-align:left;padding:0 0 9px;color:#72807f;font-size:11px}th,td{border-bottom:1px solid #edf0ef;padding:10px 11px;vertical-align:top}thead th{color:#788583;background:#fafbfb;font-size:10px;font-weight:750}tbody th{font-weight:650;color:#41514f}.empty-state{color:#84918f;font-size:13px;padding:12px 0}.review form{display:grid;gap:14px}.form-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}.rating-list{display:grid;grid-template-columns:repeat(2,1fr);gap:8px 18px}.rating-list label{display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid #eff2f1;padding:7px 0;font-size:12px;color:#43534f}.rating-list select{width:82px;padding:7px}.primary,.actions button{border:1px solid #d6e1de;background:#fff;color:#315650;border-radius:6px;padding:9px 13px;font:600 12px inherit;cursor:pointer}.primary{justify-self:start;background:#167b6a;color:white;border-color:#167b6a;padding:10px 17px}.primary:disabled{opacity:.45;cursor:not-allowed}.evaluation-list{margin-top:25px;padding-top:17px;border-top:1px solid #e9eeec}.evaluation-list h3{font-size:14px;margin:0 0 8px}.evaluation-list h3 span{color:#86918e;font-weight:500}.evaluation-list small{color:#778481}.actions{display:flex;flex-wrap:wrap;gap:8px}.actions button:hover{border-color:#17806d;color:#147968}.storage-note{color:#87918f;font-size:11px;margin:14px 0 0}.message{margin:10px 0;padding:11px 14px;border-radius:7px;font-size:13px}.message.error{background:#fff0ed;color:#a53c2b;border:1px solid #f0c5bb}.message.success{background:#edf9f4;color:#176c50;border:1px solid #c7e8d8}footer{text-align:center;color:#899492;font-size:11px;padding:10px}.engines .section-title{margin-bottom:15px}
	.reference-tools{border:1px solid #e4ebe8;border-radius:8px;padding:14px;background:#fbfcfc}.reference-tools>div:first-child{display:flex;align-items:center;flex-wrap:wrap;gap:8px}.reference-tools strong{font-size:12px;color:#344a45}.reference-tools p{flex-basis:100%;max-width:750px;margin:0 0 3px;color:#7b8986;font-size:11px;line-height:1.5}.reference-tools button{border:1px solid #d6e1de;background:#fff;color:#315650;border-radius:6px;padding:8px 11px;font:inherit;font-size:11px;font-weight:650;cursor:pointer}.reference-tools .clear-button{color:#84564f}.reference-name{font-size:11px;color:#74817e}.visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.reference-compare{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:13px}.reference-compare figure,.reference-placeholder{margin:0;min-width:0;border:1px solid #e5eae8;border-radius:7px;overflow:hidden;background:#eff3f1}.reference-compare img{display:block;width:100%;height:180px;object-fit:contain}.reference-compare figcaption{padding:7px 9px;background:#fff;color:#6f7e7a;font-size:10px}.reference-placeholder{height:210px;display:grid;place-content:center;text-align:center;color:#86928f;font-size:11px;line-height:1.6}.rating-summary{margin-top:20px;padding:14px;border:1px solid #e4ebe8;border-radius:8px;background:#fafcfb}.rating-summary h3{margin:0 0 9px;font-size:13px}.rating-summary h3 small{font-weight:500;color:#798783}.summary-row{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-top:1px solid #edf1ef;font-size:11px}.summary-row strong{color:#40534e}.summary-row>span{display:flex;gap:10px;color:#6d7c78}
	@media(max-width:700px){.page{padding:0 14px 30px}.hero{padding:30px 0 20px;align-items:flex-start;flex-direction:column}.section-title{align-items:flex-start;flex-direction:column;gap:8px}.panel{padding:17px}.engine-grid{grid-template-columns:repeat(2,1fr)}.selectors,.compare-grid,.form-grid,.rating-list{grid-template-columns:1fr}.thumb{height:180px}.reference-compare{grid-template-columns:1fr}.count{grid-template-columns:auto auto auto auto;gap:7px}.count strong{font-size:17px}.summary-row{align-items:flex-start;flex-direction:column}}
</style>

