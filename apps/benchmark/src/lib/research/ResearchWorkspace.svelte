<script lang="ts">
  import { onMount } from 'svelte';
  import type { ResearchDataset } from './types';
  import {
    ARCHITECT_CONSENT_VERSION, ARCHITECT_CRITERIA, createBlindAssignment, createEmptyArchitectRatings, exportArchitectEvaluationBundleJson, exportArchitectEvaluationsCsv,
    findArchitectPairs, saveArchitectEvaluation,
    type ArchitectCriterion, type ArchitectEvaluation, type ArchitectPair, type ArchitectPreference,
    type ArchitectRatings, type ArchitectSide, type ExperienceBand, type ProfessionalRole
  } from './architect-evaluation';
  import { buildResearchEvidencePackage, type ResearchPackageResult } from './research-package';
  import { loadArchitectEvaluations as loadArchitectEvaluationsFn } from './architect-evaluation';

  let { dataset }: { dataset: ResearchDataset | null } = $props();

  let modelId = $state('');
  let sourceFile = $state<File | null>(null);
  let bomcFile = $state<File | null>(null);
  let provenanceFile = $state<File | null>(null);
  let receiptFiles = $state<File[]>([]);
  let producerSourceTreeSha256 = $state('');
  let producerCommitSha = $state('');
  let packageSha256 = $state('');
  let loadedRuntimeIdentity = $state('');
  let hostEnvironment = $state('');
  let captureMethod = $state('');
  let capturedAt = $state('');
  let packageBusy = $state(false);
  let packageError = $state('');
  let packageNotice = $state('');
  let generatedPackage = $state<ResearchPackageResult | null>(null);

  let evaluations = $state<ArchitectEvaluation[]>([]);
  let evaluationError = $state('');
  let evaluationNotice = $state('');
  let selectedPairKey = $state('');
  let activePair = $state<ArchitectPair | null>(null);
  let activeAssignment = $state<ReturnType<typeof createBlindAssignment> | null>(null);
  let evaluatorPseudonym = $state('');
  let sessionId = $state('');
  let professionalRole = $state<ProfessionalRole>('architect');
  let experienceBand = $state<ExperienceBand>('6-10');
  let consent = $state(false);
  let sameDisplayConditions = $state(false);
  let sameAmbientLighting = $state(false);
  let ratingsA = $state<ArchitectRatings>(createEmptyArchitectRatings());
  let ratingsB = $state<ArchitectRatings>(createEmptyArchitectRatings());
  let preferences = $state<Record<ArchitectCriterion, ArchitectPreference>>(emptyPreferences());
  let comments = $state('');

  onMount(() => {
    try {
      evaluations = loadArchitectEvaluationsFn();
    } catch (cause) {
      evaluationError = cause instanceof Error ? cause.message : 'Saved architect evaluations could not be loaded.';
    }
  });

  function emptyPreferences() {
    return Object.fromEntries(ARCHITECT_CRITERIA.map(({ id }) => [id, 'NA'])) as Record<ArchitectCriterion, ArchitectPreference>;
  }

  let pairs = $derived(dataset ? findArchitectPairs(dataset.runs) : []);
  let selectedPair = $derived(pairs.find((pair) => pairKey(pair) === selectedPairKey) ?? pairs[0] ?? null);
  let sampleA = $derived(activePair && activeAssignment ? (activeAssignment.exactSide === 'A' ? activePair.exactRun : activePair.visualRun) : null);
  let sampleB = $derived(activePair && activeAssignment ? (activeAssignment.exactSide === 'B' ? activePair.exactRun : activePair.visualRun) : null);

  function pairKey(pair: ArchitectPair) {
    return pair.exactRun.id + '::' + pair.visualRun.id;
  }

  function formatBytes(value: number) {
    if (value < 1024) return value.toLocaleString() + ' B';
    if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KiB';
    return (value / (1024 * 1024)).toFixed(2) + ' MiB';
  }

  function selectSource(event: Event) {
    sourceFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
    generatedPackage = null;
    packageError = '';
    packageNotice = '';
  }

  function selectBomc(event: Event) {
    bomcFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
    generatedPackage = null;
    packageError = '';
    packageNotice = '';
  }

  function selectProvenance(event: Event) {
    provenanceFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
    generatedPackage = null;
    packageError = '';
  }

  function selectReceipts(event: Event) {
    receiptFiles = Array.from((event.currentTarget as HTMLInputElement).files ?? []);
    generatedPackage = null;
    packageError = '';
  }

  async function buildPackage(event: SubmitEvent) {
    event.preventDefault();
    if (!sourceFile || !bomcFile) {
      packageError = 'Choose both the original SKP and the BOMC Exact artifact.';
      return;
    }
    packageBusy = true;
    packageError = '';
    packageNotice = '';
    try {
      generatedPackage = await buildResearchEvidencePackage({
        sourceFile,
        bomcFile,
        modelId,
        provenanceFile,
        receiptFiles,
        benchmarkRuns: dataset?.runs ?? [],
        producerSourceTreeSha256,
        producerCommitSha,
        packageSha256,
        loadedRuntimeIdentity,
        hostEnvironment,
        captureMethod,
        capturedAt
      });
      packageNotice = 'Evidence ZIP prepared. Source and output hashes were computed from the selected bytes in this browser.';
    } catch (cause) {
      packageError = cause instanceof Error ? cause.message : 'The research evidence package could not be prepared.';
      generatedPackage = null;
    } finally {
      packageBusy = false;
    }
  }

  function download(filename: string, contents: BlobPart, mime: string) {
    const blob = new Blob([contents], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadPackage() {
    if (!generatedPackage) return;
    const bytes = generatedPackage.archive;
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    download(generatedPackage.filename, buffer, 'application/zip');
  }

  function startEvaluation() {
    if (!selectedPair) {
      evaluationError = 'No matched Exact/Visual pair is available.';
      return;
    }
    activePair = selectedPair;
    activeAssignment = createBlindAssignment(selectedPair.exactRun.id, selectedPair.visualRun.id);
    evaluatorPseudonym = '';
    sessionId = '';
    professionalRole = 'architect';
    experienceBand = '6-10';
    consent = false;
    sameDisplayConditions = false;
    sameAmbientLighting = false;
    ratingsA = createEmptyArchitectRatings();
    ratingsB = createEmptyArchitectRatings();
    preferences = emptyPreferences();
    comments = '';
    evaluationError = '';
    evaluationNotice = '';
  }

  function setRating(side: ArchitectSide, criterion: ArchitectCriterion, value: string) {
    const rating = value === 'NA' ? null : Number(value);
    if (side === 'A') ratingsA = { ...ratingsA, [criterion]: rating };
    else ratingsB = { ...ratingsB, [criterion]: rating };
  }

  function setPreference(criterion: ArchitectCriterion, value: string) {
    preferences = { ...preferences, [criterion]: value as ArchitectPreference };
  }

  function cancelEvaluation() {
    activePair = null;
    activeAssignment = null;
    evaluationError = '';
  }

  function submitEvaluation(event: SubmitEvent) {
    event.preventDefault();
    if (!activePair || !activeAssignment) return;
    if (!consent || !sameDisplayConditions || !sameAmbientLighting) {
      evaluationError = 'Consent, matched display conditions and matched ambient lighting must all be confirmed.';
      return;
    }
    const now = new Date().toISOString();
    const sourceSha256 = activePair.exactRun.provenance?.model.sourceSha256;
    const sceneId = activePair.exactRun.diagnostics.sceneId;
    if (!sourceSha256 || typeof sceneId !== 'string') {
      evaluationError = 'The selected pair no longer has complete source and scene identity.';
      return;
    }
    const evaluation: ArchitectEvaluation = {
      schemaVersion: 1,
      id: crypto.randomUUID(),
      protocolVersion: 'SIB-R1-ARCHITECT-AB-v1',
      consentVersion: ARCHITECT_CONSENT_VERSION,
      exactRunId: activePair.exactRun.id,
      visualRunId: activePair.visualRun.id,
      modelId: activePair.exactRun.modelId,
      sourceSha256,
      sceneId,
      evaluatorPseudonym,
      sessionId,
      professionalRole,
      experienceBand,
      consentGranted: true,
      consentAt: now,
      createdAt: now,
      randomization: activeAssignment,
      conditions: { sameDisplayConditions: true, sameAmbientLighting: true },
      ratingsA,
      ratingsB,
      preferences,
      comments
    };
    try {
      evaluations = saveArchitectEvaluation(evaluation);
      evaluationError = '';
      evaluationNotice = 'Blinded architect response saved in this browser.';
      cancelEvaluation();
    } catch (cause) {
      evaluationError = cause instanceof Error ? cause.message : 'The architect response could not be saved.';
    }
  }

  function exportEvaluationJson() {
    try {
      download('sibambo-architect-study-bundle.json', exportArchitectEvaluationBundleJson(evaluations, dataset?.runs ?? []), 'application/json');
      evaluationError = '';
    } catch (cause) {
      evaluationError = cause instanceof Error ? cause.message : 'Evaluation JSON export failed.';
    }
  }

  function exportEvaluationCsv() {
    try {
      download('sibambo-architect-evaluations.csv', exportArchitectEvaluationsCsv(evaluations), 'text/csv;charset=utf-8');
      evaluationError = '';
    } catch (cause) {
      evaluationError = cause instanceof Error ? cause.message : 'Evaluation CSV export failed.';
    }
  }
</script>

<section class="research-workspace" aria-label="Research 01 paper readiness tools">
  <section class="workspace-panel" aria-labelledby="size-package-title">
    <div class="section-heading">
      <div>
        <p class="eyebrow">SIZE EVIDENCE · BROWSER-LOCAL</p>
        <h2 id="size-package-title">Build a reproducible Exact size package</h2>
      </div>
      <p>Choose one original SKP and its BOMC 1.2 Exact output. The browser hashes both files and packages the exact bytes with a manifest and receipts.</p>
    </div>

    <p class="privacy-note"><strong>Local-only processing.</strong> The selected binaries are not uploaded to GitHub, Vercel or a server. The ZIP is assembled in this browser and downloaded to your device.</p>

    <form class="package-form" onsubmit={buildPackage}>
      <div class="field-grid">
        <label>Model ID
          <input bind:value={modelId} maxlength="160" required placeholder="e.g. RUMAH Y" />
        </label>
        <label>Original SketchUp source (.skp)
          <input type="file" accept=".skp,application/octet-stream" required onchange={selectSource} />
          <small>{sourceFile ? sourceFile.name + ' · ' + formatBytes(sourceFile.size) : 'No source file selected'}</small>
        </label>
        <label>BOMC 1.2 Exact output (.bomc)
          <input type="file" accept=".bomc,application/octet-stream" required onchange={selectBomc} />
          <small>{bomcFile ? bomcFile.name + ' · ' + formatBytes(bomcFile.size) : 'No output file selected'}</small>
        </label>
        <label>Research provenance sidecar (optional JSON)
          <input type="file" accept=".json,application/json" onchange={selectProvenance} />
          <small>{provenanceFile ? provenanceFile.name : 'No sidecar selected · package will label provenance NOT_PROVIDED'}</small>
        </label>
      </div>

      <details class="metadata-details">
        <summary>Producer and loaded-runtime identity</summary>
        <p class="muted">These fields are recorded as operator-attested metadata. They are not independently authenticated by this cloud tool.</p>
        <div class="field-grid">
          <label>Producer source-tree SHA-256
            <input bind:value={producerSourceTreeSha256} spellcheck="false" placeholder="64-character SHA-256" />
          </label>
          <label>Producer commit SHA
            <input bind:value={producerCommitSha} spellcheck="false" placeholder="40-character Git SHA" />
          </label>
          <label>Installed package / RBZ SHA-256
            <input bind:value={packageSha256} spellcheck="false" placeholder="64-character SHA-256" />
          </label>
          <label>Actually loaded runtime identity
            <input bind:value={loadedRuntimeIdentity} maxlength="256" placeholder="e.g. E4 candidate 013 · SketchUp 2026" />
          </label>
          <label>Host environment
            <input bind:value={hostEnvironment} maxlength="512" placeholder="OS, SketchUp version, device context" />
          </label>
          <label>Capture method
            <input bind:value={captureMethod} maxlength="160" placeholder="e.g. native UI export / Auto runner" />
          </label>
          <label>Capture timestamp
            <input bind:value={capturedAt} placeholder="ISO 8601; blank uses sidecar/current time" />
          </label>
        </div>
      </details>

      <label class="receipt-field">Additional raw receipts (up to 20 JSON / CSV / TXT / MD / LOG files)
        <input type="file" accept=".json,.csv,.txt,.md,.log" multiple onchange={selectReceipts} />
        <small>{receiptFiles.length ? receiptFiles.map((file) => file.name).join(' · ') : 'No additional receipts selected'}</small>
      </label>

      <div class="package-actions">
        <button class="primary" type="submit" disabled={packageBusy || !sourceFile || !bomcFile || !modelId.trim()}>{packageBusy ? 'Hashing and packaging…' : 'Build evidence ZIP'}</button>
        {#if generatedPackage}<button type="button" class="secondary" onclick={downloadPackage}>Download {generatedPackage.filename}</button>{/if}
      </div>
      {#if packageError}<p class="message error" role="alert">{packageError}</p>{/if}
      {#if packageNotice}<p class="message success" role="status">{packageNotice}</p>{/if}
      {#if generatedPackage}
        <div class="package-result" aria-live="polite">
          <div><span>Original SKP</span><strong>{formatBytes(generatedPackage.manifest.model.sourceBytes)}</strong><code>{generatedPackage.manifest.model.sourceSha256}</code></div>
          <div><span>BOMC Exact</span><strong>{formatBytes(generatedPackage.manifest.artifact.bytes)}</strong><code>{generatedPackage.manifest.artifact.sha256}</code></div>
          <div><span>Size delta</span><strong>{generatedPackage.manifest.comparison.savedBytes >= 0 ? '−' : '+'}{formatBytes(Math.abs(generatedPackage.manifest.comparison.savedBytes))}</strong><span>{generatedPackage.manifest.comparison.reductionPercent.toFixed(4)}% relative to source</span></div>
          <div><span>Consumer run</span><strong>{generatedPackage.manifest.benchmarkRun.status}</strong><span>{generatedPackage.manifest.benchmarkRun.id ?? 'No matching saved E4 Exact run'}</span></div>
          <div><span>Provenance</span><strong>{generatedPackage.manifest.provenance.status}</strong><span>Metadata: {generatedPackage.manifest.producer.metadataEvidence}</span></div>
          <div><span>Fidelity</span><strong>NOT_RUN</strong><span>certified=false · owner/Windows gate required</span></div>
        </div>
        <p class="muted">A smaller BOMC file does not prove Exact fidelity. Geometry, UV, materials, textures, hierarchy and consumer readback remain NOT_RUN in this package.</p>
      {/if}
    </form>
  </section>

  <section class="workspace-panel" aria-labelledby="architect-ab-title">
    <div class="section-heading">
      <div>
        <p class="eyebrow">HUMAN STUDY · CONTROLLED A/B</p>
        <h2 id="architect-ab-title">Architect evaluation: Exact versus Visual</h2>
      </div>
      <p>Eligible pairs are matched on source identity, scene, camera, viewport, display state, consumer build and recorded device/browser environment.</p>
    </div>

    <div class="protocol-note">
      <strong>Blinded presentation</strong>
      <p>The evaluator sees randomized Sample A and Sample B labels, not Exact/Visual profile names. The profile-to-side mapping is stored with the response for later analysis.</p>
    </div>

    {#if pairs.length}
      <div class="pair-picker">
        <label>Matched model / source
          <select bind:value={selectedPairKey}>
            {#each pairs as pair}
              <option value={pairKey(pair)}>{pair.exactRun.modelId} · {pair.exactRun.provenance?.model.sourceSha256?.slice(0, 12)}</option>
            {/each}
          </select>
        </label>
        <button type="button" class="primary" onclick={startEvaluation} disabled={Boolean(activeAssignment)}>Start blinded evaluation</button>
      </div>
    {:else}
      <div class="empty-pairs">
        <strong>No eligible Exact/Visual pair is available yet.</strong>
        <p>Capture and save both profiles with the same source SKP and matching provenance. Use the same active scene, camera, viewport, renderer display state, browser/device and consumer build. New observations record active scene identity; older observations without it are intentionally excluded.</p>
        <a href="/capture">Open E4 capture →</a>
      </div>
    {/if}

    {#if activePair && activeAssignment && sampleA && sampleB}
      <form class="evaluation-form" onsubmit={submitEvaluation}>
        <div class="sample-grid">
          <figure class="sample-card">
            <figcaption>Sample A</figcaption>
            <img src={sampleA.screenshot ?? ''} alt="Blinded architectural rendering sample A" />
          </figure>
          <figure class="sample-card">
            <figcaption>Sample B</figcaption>
            <img src={sampleB.screenshot ?? ''} alt="Blinded architectural rendering sample B" />
          </figure>
        </div>
        <p class="muted">Model: {activePair.exactRun.modelId} · Scene: {String(activePair.exactRun.diagnostics.sceneId)} · Source SHA-256: {activePair.exactRun.provenance?.model.sourceSha256}</p>

        <div class="field-grid">
          <label>Evaluator pseudonym (no real name)
            <input bind:value={evaluatorPseudonym} maxlength="80" minlength="2" pattern="[A-Za-z0-9._-]{2,80}" required autocomplete="off" placeholder="architect-01" />
          </label>
          <label>Session ID
            <input bind:value={sessionId} maxlength="80" minlength="2" pattern="[A-Za-z0-9._-]{2,80}" required autocomplete="off" placeholder="session-01" />
          </label>
          <label>Professional role
            <select bind:value={professionalRole}>
              <option value="architect">Architect</option>
              <option value="interior-designer">Interior designer</option>
              <option value="architectural-visualizer">Architectural visualizer</option>
              <option value="academic">Academic / educator</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label>Relevant professional experience
            <select bind:value={experienceBand}>
              <option value="0-2">0–2 years</option>
              <option value="3-5">3–5 years</option>
              <option value="6-10">6–10 years</option>
              <option value="11+">11+ years</option>
            </select>
          </label>
        </div>

        <div class="condition-checks">
          <label><input type="checkbox" bind:checked={sameDisplayConditions} /> Both samples were viewed on the same display with unchanged display settings.</label>
          <label><input type="checkbox" bind:checked={sameAmbientLighting} /> Both samples were viewed under the same ambient-lighting conditions.</label>
          <label><input type="checkbox" bind:checked={consent} /> I consent to the collection and research use of these pseudonymous responses (SIB-R1-CONSENT-v1). Do not enter a real name or email.</label>
        </div>

        <div class="rating-table-wrap">
          <table class="rating-table">
            <thead><tr><th>Criterion</th><th>Sample A (1–5 / N/A)</th><th>Sample B (1–5 / N/A)</th><th>Preference</th></tr></thead>
            <tbody>
              {#each ARCHITECT_CRITERIA as criterion}
                <tr>
                  <th scope="row">{criterion.label}</th>
                  <td><select aria-label="Sample A {criterion.label}" value={ratingsA[criterion.id] === null ? 'NA' : String(ratingsA[criterion.id])} onchange={(event) => setRating('A', criterion.id, (event.currentTarget as HTMLSelectElement).value)}><option value="NA">N/A</option>{#each [1,2,3,4,5] as score}<option value={score}>{score}</option>{/each}</select></td>
                  <td><select aria-label="Sample B {criterion.label}" value={ratingsB[criterion.id] === null ? 'NA' : String(ratingsB[criterion.id])} onchange={(event) => setRating('B', criterion.id, (event.currentTarget as HTMLSelectElement).value)}><option value="NA">N/A</option>{#each [1,2,3,4,5] as score}<option value={score}>{score}</option>{/each}</select></td>
                  <td><select aria-label="{criterion.label} preference" value={preferences[criterion.id]} onchange={(event) => setPreference(criterion.id, (event.currentTarget as HTMLSelectElement).value)}><option value="NA">N/A</option><option value="A">A</option><option value="B">B</option><option value="TIE">Tie</option></select></td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <label class="comments-field">Open-ended observations
          <textarea bind:value={comments} maxlength="4000" rows="4" placeholder="Describe visible differences, strengths, weaknesses, or professional implications."></textarea>
        </label>
        {#if evaluationError}<p class="message error" role="alert">{evaluationError}</p>{/if}
        <div class="package-actions">
          <button class="primary" type="submit">Save blinded response</button>
          <button class="secondary" type="button" onclick={cancelEvaluation}>Cancel session</button>
        </div>
      </form>
    {/if}

    {#if evaluationNotice}<p class="message success" role="status">{evaluationNotice}</p>{/if}
    {#if evaluationError && !activeAssignment}<p class="message error" role="alert">{evaluationError}</p>{/if}
    <div class="saved-responses">
      <div><strong>Saved architect responses</strong><span>{evaluations.length} locally stored</span></div>
      <div class="package-actions">
        <button type="button" class="secondary" onclick={exportEvaluationJson} disabled={!evaluations.length}>Export study bundle (JSON)</button>
        <button type="button" class="secondary" onclick={exportEvaluationCsv} disabled={!evaluations.length}>Export CSV</button>
      </div>
    </div>
    <p class="muted">Responses are stored in this browser only. The JSON study bundle includes the exact saved screenshots shown to evaluators and the corresponding run/source/profile metadata; the CSV retains the randomized mapping for analysis. Export before clearing site data or changing browser profiles.</p>
  </section>
</section>

<style>
  .research-workspace { display: grid; gap: 22px; }
  .workspace-panel { min-width: 0; padding: 18px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-surface); }
  .section-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; margin-bottom: 14px; }
  .section-heading h2 { margin: 2px 0 0; font-size: clamp(18px, 2vw, 22px); line-height: 1.25; }
  .section-heading > p { max-width: 440px; margin: 2px 0 0; color: var(--color-text-muted); font-size: 12px; line-height: 1.6; }
  .eyebrow { margin: 0; color: var(--color-text-muted); font-size: 10px; font-weight: 750; letter-spacing: .1em; }
  .privacy-note, .protocol-note { margin: 0 0 14px; padding: 12px 14px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface-muted); color: var(--color-text-secondary); font-size: 12px; line-height: 1.55; }
  .protocol-note p { margin: 4px 0 0; }
  .package-form, .evaluation-form { display: grid; gap: 14px; }
  .field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  label { display: grid; gap: 6px; color: var(--color-text-secondary); font-size: 11px; font-weight: 650; }
  input:not([type="checkbox"]), select, textarea { width: 100%; min-width: 0; min-height: 36px; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-surface); color: var(--color-text); font: inherit; font-size: 12px; }
  input[type="file"] { min-height: auto; padding: 7px; }
  input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--color-primary); }
  label small, .muted { color: var(--color-text-muted); font-size: 10px; line-height: 1.5; font-weight: 450; overflow-wrap: anywhere; }
  .metadata-details { padding: 12px; border: 1px solid var(--color-border); border-radius: 8px; }
  .metadata-details summary { color: var(--color-text-secondary); font-size: 11px; font-weight: 700; cursor: pointer; }
  .metadata-details > p { margin: 8px 0 12px; }
  .receipt-field { max-width: 100%; }
  .package-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  button { min-height: 34px; padding: 7px 12px; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-surface); color: var(--color-text-secondary); font-size: 11px; font-weight: 700; cursor: pointer; }
  button.primary { border-color: var(--color-primary); background: var(--color-primary); color: white; }
  button:disabled { opacity: .45; cursor: not-allowed; }
  .message { margin: 0; padding: 10px 12px; border-radius: 6px; font-size: 11px; line-height: 1.5; }
  .message.error { border: 1px solid var(--color-danger-border, var(--color-border)); color: var(--color-danger, var(--color-text)); }
  .message.success { border: 1px solid var(--color-border); color: var(--color-text-secondary); }
  .package-result { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .package-result > div { display: grid; gap: 4px; min-width: 0; padding: 10px; border: 1px solid var(--color-border); border-radius: 7px; }
  .package-result span { color: var(--color-text-muted); font-size: 10px; }
  .package-result strong { font-size: 14px; }
  .package-result code { overflow-wrap: anywhere; color: var(--color-text-muted); font-size: 9px; }
  .pair-picker { display: flex; align-items: end; gap: 10px; }
  .pair-picker label { flex: 1; }
  .empty-pairs { padding: 16px; border: 1px dashed var(--color-border); border-radius: 8px; color: var(--color-text-secondary); font-size: 12px; }
  .empty-pairs p { margin: 6px 0 8px; color: var(--color-text-muted); line-height: 1.6; }
  .empty-pairs a { color: var(--color-primary); font-weight: 700; }
  .sample-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .sample-card { min-width: 0; margin: 0; padding: 10px; border: 1px solid var(--color-border); border-radius: 8px; }
  .sample-card figcaption { margin-bottom: 8px; color: var(--color-text); font-size: 12px; font-weight: 750; }
  .sample-card img { display: block; width: 100%; max-height: 360px; aspect-ratio: 16 / 9; object-fit: contain; background: var(--color-surface-muted); }
  .condition-checks { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--color-border); border-radius: 8px; }
  .condition-checks label { display: flex; align-items: flex-start; gap: 8px; font-weight: 500; line-height: 1.5; }
  .rating-table-wrap { overflow-x: auto; border: 1px solid var(--color-border); border-radius: 8px; }
  .rating-table { width: 100%; min-width: 620px; border-collapse: collapse; font-size: 11px; }
  .rating-table th, .rating-table td { padding: 8px; border-bottom: 1px solid var(--color-border); text-align: left; }
  .rating-table thead th { color: var(--color-text-muted); font-size: 10px; }
  .rating-table tbody th { width: 30%; color: var(--color-text-secondary); font-weight: 650; }
  .rating-table select { min-width: 76px; }
  .comments-field textarea { resize: vertical; }
  .saved-responses { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--color-border); }
  .saved-responses > div:first-child { display: grid; gap: 3px; }
  .saved-responses strong { font-size: 12px; }
  .saved-responses span { color: var(--color-text-muted); font-size: 10px; }
  @media (max-width: 720px) {
    .workspace-panel { padding: 13px; }
    .section-heading { display: grid; gap: 6px; }
    .field-grid, .package-result, .sample-grid { grid-template-columns: 1fr; }
    .pair-picker, .saved-responses { align-items: stretch; flex-direction: column; }
    .pair-picker button { width: 100%; }
  }
</style>
