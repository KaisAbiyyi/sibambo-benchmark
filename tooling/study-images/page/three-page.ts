import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { BomcLoader } from '../../../packages/e4-import/src/bomc-loader';
import { PreparedSceneViewport } from '../../../packages/viewport/src/index';
import { AMBIENT, BACKGROUND, FILL, HEIGHT, KEY, SUPERSAMPLE, WIDTH, lightDirections, type Shot } from '../src/shot';

type State = { status: 'loading' | 'ready' | 'failed'; error?: string; info?: unknown };
const state: State = ((window as unknown as { __study: State }).__study = { status: 'loading' });
const host = document.getElementById('host') as HTMLDivElement;

/** Keeps each loader's own materials, textures and normals, and replaces only the light calculation. */
function relight(root: THREE.Object3D, shot: Shot) {
	const { key, fill } = lightDirections(shot);
	const glsl = (v: readonly number[]) => `vec3(${v.map((n) => n.toFixed(8)).join(', ')})`;
	const seen = new Set<THREE.Material>();
	const other: string[] = [];
	root.traverse((object) => {
		const mesh = object as THREE.Mesh;
		if (!mesh.isMesh) return;
		for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
			if (seen.has(material)) continue;
			seen.add(material);
			if (!(material instanceof THREE.MeshStandardMaterial)) { other.push(material.type); continue; }
			material.onBeforeCompile = (shader) => {
				const marker = '#include <opaque_fragment>';
				if (shader.fragmentShader.split(marker).length !== 2) throw new Error('three.js shader changed.');
				shader.fragmentShader = shader.fragmentShader.replace(marker, `
					vec3 studyFace = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
					vec3 studyNormal = dot(normal, studyFace) < 0.0 ? -normal : normal;
					float studyLight = ${AMBIENT.toFixed(4)}
						+ ${KEY.toFixed(4)} * max(dot(studyNormal, normalize((viewMatrix * vec4(${glsl(key)}, 0.0)).xyz)), 0.0)
						+ ${FILL.toFixed(4)} * max(dot(studyNormal, normalize((viewMatrix * vec4(${glsl(fill)}, 0.0)).xyz)), 0.0);
					outgoingLight = diffuseColor.rgb * studyLight;
					${marker}`);
			};
			material.customProgramCacheKey = () => 'study-light';
			material.needsUpdate = true;
		}
	});
	return { materials: seen.size, otherMaterialTypes: other };
}

function present(scene: THREE.Scene, renderer: THREE.WebGLRenderer, shot: Shot) {
	renderer.setPixelRatio(SUPERSAMPLE);
	renderer.setSize(WIDTH, HEIGHT, false);
	renderer.domElement.style.cssText = `display:block;width:${WIDTH}px;height:${HEIGHT}px`;
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.NoToneMapping;
	scene.background = new THREE.Color().setRGB(...BACKGROUND, THREE.SRGBColorSpace);
	const camera = new THREE.PerspectiveCamera(shot.fovY, WIDTH / HEIGHT, shot.near, shot.far);
	camera.position.set(...shot.position);
	camera.up.set(...shot.up);
	camera.lookAt(...shot.target);
	camera.updateMatrixWorld(true);
	renderer.render(scene, camera);
	const draw = () => { renderer.render(scene, camera); requestAnimationFrame(draw); };
	requestAnimationFrame(draw);
}

async function showGlb(bytes: ArrayBuffer, shot: Shot) {
	const draco = new DRACOLoader().setDecoderPath('/draco/');
	const gltf = await new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
	const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
	host.append(renderer.domElement);
	const scene = new THREE.Scene();
	scene.add(gltf.scene);
	const info = relight(scene, shot);
	present(scene, renderer, shot);
	return info;
}

async function showBomc(bytes: ArrayBuffer, shot: Shot) {
	const model = await new BomcLoader().load(bytes, 'model.bomc', {});
	const viewport = await PreparedSceneViewport.mount(host, {
		scene: model.preparedRuntimeScene, appearance: model.appearance, scenes: model.scenes,
		clipPlanes: model.clipPlanes, encodingProfile: model.encodingContract?.profile
	}, '?renderer=webgl2');
	const observed = await new Promise<ReturnType<typeof viewport.observe>>((resolve) => viewport.setOnReady(resolve));
	const bad = [observed.appearance?.failedDecodePaths, observed.appearance?.missingAssetPaths, observed.appearance?.unsupportedTexturePaths].flatMap((paths) => paths ?? []);
	if (bad.length) throw new Error(`BOMC textures not shown: ${bad.length}.`);
	// The viewport has already applied the scene that was active at export; only its light, edge lines and axes are taken away.
	const owned = viewport as unknown as { scene3d: THREE.Scene; renderer: THREE.WebGLRenderer; rendererHost: { resizeObserver: ResizeObserver; requestRender: () => void; renderNow: () => void } };
	owned.rendererHost.resizeObserver.disconnect();
	owned.rendererHost.requestRender = owned.rendererHost.renderNow = () => {};
	const remove: THREE.Object3D[] = [];
	owned.scene3d.traverse((object) => { if ((object as THREE.Light).isLight || (object as THREE.Line).isLine) remove.push(object); });
	for (const object of remove) object.removeFromParent();
	const info = relight(owned.scene3d, shot);
	present(owned.scene3d, owned.renderer, shot);
	return { ...info, removed: remove.length };
}

try {
	const query = new URLSearchParams(location.search);
	const shot = JSON.parse(query.get('shot')!) as Shot;
	const response = await fetch(query.get('src')!);
	if (!response.ok) throw new Error(`Model HTTP ${response.status}.`);
	const bytes = await response.arrayBuffer();
	const info = query.get('kind') === 'bomc' ? await showBomc(bytes, shot) : await showGlb(bytes, shot);
	for (let frame = 0; frame < 5; frame += 1) await new Promise(requestAnimationFrame);
	Object.assign(state, { status: 'ready', info });
} catch (error) {
	Object.assign(state, { status: 'failed', error: error instanceof Error ? error.stack ?? error.message : String(error) });
}
