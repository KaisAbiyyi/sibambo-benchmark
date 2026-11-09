// Generates public browser-loader fixtures. The BOMC triangle and GLB wavy surface
// are deliberately different synthetic scenes: never a same-SKP fidelity dataset.
import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFixtureGlb } from '../glb-baselines/src/synthetic-fixture';
import { convertStandard } from '../glb-baselines/src/convert';
import { sha256Hex } from '../glb-baselines/src/hash';
import { buildBomc } from './bomc-fixture';
const out=resolve(import.meta.dir,'../../apps/benchmark/static/five-way-demo');mkdirSync(out,{recursive:true});
const standard=resolve(out,'standard.glb');writeFileSync(standard,await buildFixtureGlb());
const receipt=await convertStandard({standardPath:standard,outDir:resolve(out,"derived"),force:true});
const records:Record<string,unknown>={};
records['glb-standard']={file:'standard.glb',sha256:receipt.input.sha256,producer:'glTF-Transform synthetic fixture',version:'4.5.1',options:{synthetic:true,sourceSKP:null}};
for(const step of receipt.steps.filter(s=>s.step!=='copy')){const file=step.step+'.glb';const src=resolve(out,"derived",step.output!.fileName);if(src!==resolve(out,file))copyFileSync(src,resolve(out,file));records['glb-'+step.step]={file,sha256:sha256Hex(new Uint8Array(readFileSync(resolve(out,file)))),parentSha256:receipt.input.sha256,producer:'glTF-Transform',version:'4.5.1',options:step};}
for(const [id,profile] of [['bomc-exact',1],['bomc-visual',3]] as const){const bytes=new Uint8Array(buildBomc(profile));const file=id+'.bomc';writeFileSync(resolve(out,file),bytes);records[id]={file,sha256:sha256Hex(bytes),producer:'Importer synthetic triangle fixture',version:'1',options:{synthetic:true,profile,sourceSKP:null}};}
writeFileSync(resolve(out,'dataset.json'),JSON.stringify(records,null,2));
const decoders=resolve(out,'../five-way-decoders');mkdirSync(decoders,{recursive:true});
for(const file of ['draco_wasm_wrapper.js','draco_decoder.wasm','draco_decoder.js'])copyFileSync(resolve(import.meta.dir,'../../node_modules/three/examples/jsm/libs/draco/gltf',file),resolve(decoders,file));
