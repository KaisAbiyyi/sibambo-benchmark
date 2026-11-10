import { CONDITION_IDS, validateManifest, type ConditionId, type Manifest } from '../../../../../tooling/glb-baselines/src/manifest';
export { CONDITION_IDS, validateManifest };
export type { ConditionId, Manifest };
export type Binding = { sha256: string; sourceSha256: string; parentSha256: string; producer: string; version: string; options: string };
export type Entry = { id: ConditionId; name: string; bytes: number; sha256: string; binding: Binding; issues: string[] };
export type Trial = { id: string; family: string; dataset: string; variant: ConditionId; order: number; mode: string; status: 'PASS'|'FAIL'|'NOT_RUN'; reason: string|null; firstMeaningfulFrameMs: number|null; fullyReadyMs: number|null; pipeline: string; synthetic: boolean; createdAt: string; camera: unknown; runtime: unknown; artifact: Entry|null; review: { reviewer: string; notes: string; rating: number|null }; inspection?: unknown; semantics: 'NOT_RUN'; /** Single-form Benchmark only: the operator-selected original SketchUp file, identified by hash. */ source?: { name: string; bytes: number; sha256: string } | null; screenshot?: string | null };
export const blankBinding = (): Binding => ({ sha256:'', sourceSha256:'', parentSha256:'', producer:'', version:'', options:'' });
export async function hash(data: ArrayBuffer) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(x=>x.toString(16).padStart(2,'0')).join(''); }
export function bindingIssues(id: ConditionId, actual: string, binding: Binding, source: string, standard: string) {
 const issues: string[] = [];
 if (!/^[a-f0-9]{64}$/.test(source)) issues.push('Source SHA missing or invalid');
 if (binding.sourceSha256 !== source) issues.push('Source SHA mismatch');
 if (binding.sha256 !== actual) issues.push('Artifact SHA mismatch or missing expected hash');
 if (!binding.producer.trim() || !binding.version.trim()) issues.push('Producer/exporter version missing');
 try { const options = JSON.parse(binding.options); if (!options || Array.isArray(options) || typeof options !== 'object') throw Error(); } catch { issues.push('Options must be a JSON object'); }
 if ((id==='glb-meshopt'||id==='glb-draco') && (!standard || binding.parentSha256!==standard)) issues.push('Derivative parent must match selected Standard GLB SHA');
 return issues;
}
export function csv(trials: Trial[]) {
 const keys = ['id','family','dataset','variant','order','mode','status','reason','firstMeaningfulFrameMs','fullyReadyMs','pipeline','synthetic','createdAt','camera','runtime','artifact','review','inspection','semantics'] as const;
 const cell = (v: unknown) => { let s = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? ''); if (/^[=+@\-\t\r]/.test(s) && typeof v !== 'number') s="'"+s; return '"'+s.replaceAll('"','""')+'"'; };
 return [keys.join(','),...trials.map(row=>keys.map(k=>cell(row[k])).join(','))].join('\r\n');
}
export function glbIssues(buffer: ArrayBuffer, id: ConditionId): string[] {
 try {
  const view=new DataView(buffer);if(view.byteLength<20||view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||view.getUint32(8,true)!==buffer.byteLength||view.getUint32(16,true)!==0x4e4f534a)throw Error();
  const length=view.getUint32(12,true);if(length>buffer.byteLength-20)throw Error();const json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));const used=json.extensionsUsed??[];const mesh=used.includes('EXT_meshopt_compression');const draco=used.includes('KHR_draco_mesh_compression');
  if(id==='glb-standard'&&(mesh||draco))return ['Standard GLB must not declare Meshopt/Draco'];
  if(id==='glb-meshopt'&&(!mesh||draco))return ['Meshopt extension missing or mixed codec'];
  if(id==='glb-draco'&&(!draco||mesh))return ['Draco extension missing or mixed codec'];
  return [];
 } catch{return ['Invalid GLB header / JSON chunk'];}
}
