// Materialize checked public synthetic bytes and the installed Three.js decoder.
import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fixtures from './public-fixtures.json';
const root=resolve(import.meta.dir,'../../apps/benchmark/static');
mkdirSync(resolve(root,'five-way-demo'),{recursive:true});mkdirSync(resolve(root,'five-way-decoders'),{recursive:true});
for(const [name,bytes] of Object.entries(fixtures))writeFileSync(resolve(root,'five-way-demo',name),Buffer.from(bytes,'base64'));
for(const file of ['draco_wasm_wrapper.js','draco_decoder.wasm','draco_decoder.js'])copyFileSync(resolve(import.meta.dir,'../../node_modules/three/examples/jsm/libs/draco/gltf',file),resolve(root,'five-way-decoders',file));
