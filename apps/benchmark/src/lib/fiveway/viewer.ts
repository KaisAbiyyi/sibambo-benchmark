import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadBenchmark } from '$lib/research/simple-benchmark';
import { PreparedSceneViewport } from '@sibambo/viewport';
import type { ConditionId } from './model';
export type Pose = { position: number[]; target: number[] };
export type Viewer = { dispose(): void; pose(): Pose; apply(pose: Pose): void; screenshot(): string; first: number; ready: number; pipeline: string; inspection: unknown };
export async function openViewer(host: HTMLDivElement, file: File, id: ConditionId, signal: AbortSignal, pose?: Pose): Promise<Viewer> {
 if (id.startsWith('bomc')) {
  const loaded = await loadBenchmark('e4', id==='bomc-exact'?'exact':'visual', file, null, signal, ()=>{});
  const viewport = await PreparedSceneViewport.mount(host,{ scene: loaded.model.preparedRuntimeScene, appearance:loaded.model.appearance, scenes:loaded.model.scenes, encodingProfile:'bounds' in loaded.model ? loaded.model.encodingContract?.profile:undefined });
  try {
   if(pose) viewport.setCameraPose({position:new THREE.Vector3(...pose.position),target:new THREE.Vector3(...pose.target)});
   const obs = await new Promise<ReturnType<typeof viewport.observe>>((resolve,reject)=>{ const timer=setTimeout(()=>reject(Error('Viewport ready timeout')),30000); viewport.setOnReady(o=>{ clearTimeout(timer);resolve(o); }); });
   signal.throwIfAborted();
   if (obs.appearance && [obs.appearance.failedDecodePaths,obs.appearance.missingAssetPaths,obs.appearance.unsupportedTexturePaths].some(paths=>paths?.length)) throw Error('Viewport settled with failed, missing or unsupported textures');
   return { dispose:()=>viewport.dispose(), pose:()=>{const p=viewport.getCameraPose();return {position:p.position.toArray(),target:p.target.toArray()};},apply:p=>viewport.setCameraPose({position:new THREE.Vector3(...p.position),target:new THREE.Vector3(...p.target)}),screenshot:()=>host.querySelector('canvas')!.toDataURL('image/png'), first:obs.firstFrameAtMs!,ready:obs.readyAtMs!, inspection:obs, pipeline:'BOMC worker + PreparedSceneViewport (product pipeline)' };
  } catch(e) { viewport.dispose();throw e; }
 }
 const manager = new THREE.LoadingManager();
 // GLB is self-contained: disallow external textures/buffers and use only local decoder assets.
 manager.setURLModifier(url=>{ if(url.startsWith('data:')||url.startsWith('blob:')||url.startsWith('/five-way-decoders/')) return url; throw Error('External GLB resource refused: embed resources in GLB'); });
 const draco = new DRACOLoader(manager).setDecoderPath('/five-way-decoders/');
 const loader = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
 let renderer: THREE.WebGLRenderer|null=null; let controls: OrbitControls|null=null; let root: THREE.Object3D|null=null; let raf=0;
 const dispose=()=>{cancelAnimationFrame(raf);controls?.dispose();root?.traverse(o=>{const m=o as THREE.Mesh;m.geometry?.dispose();for(const mat of Array.isArray(m.material)?m.material:m.material?[m.material]:[]){ for(const v of Object.values(mat)) if(v instanceof THREE.Texture)v.dispose();mat.dispose();}});renderer?.dispose();renderer?.domElement.remove();draco.dispose();};
 try {
  let timer:ReturnType<typeof setTimeout>|undefined;
  const gltf=await Promise.race([loader.parseAsync(await file.arrayBuffer(),''),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('GLB decoder ready timeout')),30000);})]).finally(()=>clearTimeout(timer)); signal.throwIfAborted();root=gltf.scene;
  renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(host.clientWidth,host.clientHeight);renderer.setPixelRatio(window.devicePixelRatio);host.append(renderer.domElement);
  const scene=new THREE.Scene();scene.background=new THREE.Color('#e5e7eb');scene.add(root,new THREE.HemisphereLight(0xffffff,0x444444,3));
  const box=new THREE.Box3().setFromObject(root);if(box.isEmpty())throw Error('No renderable geometry');const center=box.getCenter(new THREE.Vector3());const radius=box.getSize(new THREE.Vector3()).length()||1;
  const camera=new THREE.PerspectiveCamera(45,host.clientWidth/host.clientHeight,0.001,Math.max(1000,radius*100));camera.position.copy(center).add(new THREE.Vector3(radius,radius,radius));
  controls=new OrbitControls(camera,renderer.domElement);controls.target.copy(center);if(pose){camera.position.fromArray(pose.position);controls.target.fromArray(pose.target);}controls.update();
  renderer.render(scene,camera);const first=performance.now(); await new Promise<void>(r=>requestAnimationFrame(()=>r()));signal.throwIfAborted();renderer.render(scene,camera);const ready=performance.now();
  const draw=()=>{raf=requestAnimationFrame(draw);renderer!.render(scene,camera);};draw();
  return {dispose,pose:()=>({position:camera.position.toArray(),target:controls!.target.toArray()}),apply:p=>{camera.position.fromArray(p.position);controls!.target.fromArray(p.target);controls!.update();},screenshot:()=>renderer!.domElement.toDataURL('image/png'), first,ready,inspection:{nodes:(()=>{let n=0;root!.traverse(()=>n++);return n;})(),renderer:renderer.info.render,memory:renderer.info.memory,sourcePreservation:'NOT_RUN'},pipeline:'Three GLTFLoader + Meshopt/Draco + PBR (GLB pipeline)'};
 } catch(e){dispose();throw e;}
}
