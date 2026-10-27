<script lang="ts">
  import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';
</script>
<BenchmarkHeader current="historical" />
<main class="panel">
  <h1>Historical artifacts · read-only</h1>
  <p>Open existing E1 and Research artifacts or inspect earlier producer records. Historical observations are excluded from the new 30-row native acceptance. The E1 reader retains its 256 MiB limit.</p>
  {#each ['e1', 'e2', 'e3', 'e4'] as engine}<p><a href={`/historical/${engine}`}>Open historical {engine.toUpperCase()}</a></p>{/each}
</main>
