<script lang="ts">
  import { page } from '$app/state';
  import HistoricalCapture from '../../historical/[engine]/+page.svelte';
  import E4Capture from '../../capture/+page.svelte';
  import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';
  import { ACTIVE_ENGINES, ACTIVE_PROFILES, type ActiveEngine, type ActiveProfile } from '$lib/research/dual-profile';
  const engine = $derived(page.params.engine as ActiveEngine);
  const profile = $derived((page.url.searchParams.get('profile') ?? 'exact') as ActiveProfile);
  const valid = $derived(ACTIVE_ENGINES.includes(engine) && ACTIVE_PROFILES.includes(profile));
</script>
{#if !valid}
  <BenchmarkHeader current="compare" /><main><p role="alert">Choose E2, E3, or E4 with Exact or Visual.</p><a href="/#engine-workspaces">Choose a current comparison</a></main>
{:else if engine === 'e4'}
  <E4Capture active comparisonProfile={profile} />
{:else}
  <HistoricalCapture active comparisonProfile={profile} />
{/if}
