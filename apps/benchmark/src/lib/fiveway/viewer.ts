import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadBenchmark } from '$lib/research/simple-benchmark';
import { PreparedSceneViewport } from '@sibambo/viewport';
import type { ConditionId } from './model';

export type Pose = { position: number[]; target: number[] };
export type OpenViewerCondition = ConditionId | 'glb-meshopt-gt';
export type OpenViewerOptions = {
	timeoutMs?: number;
	onDecodeStart?: (atMs: number) => void;
};
export type Viewer = {
	dispose(): void;
	pose(): Pose;
	apply(pose: Pose): void;
	screenshot(): string;
	first: number;
	ready: number;
	presentedReadyAtMs?: number;
	decodeStartAtMs?: number;
	rendererName?: string;
	pipeline: string;
	inspection: unknown;
};

function nextAnimationFrame(signal: AbortSignal): Promise<void> {
	signal.throwIfAborted();
	return new Promise<void>((resolve, reject) => {
		const onAbort = () => reject(signal.reason instanceof Error ? signal.reason : Error('Aborted'));
		signal.addEventListener('abort', onAbort, { once: true });
		requestAnimationFrame(() => {
			signal.removeEventListener('abort', onAbort);
			if (signal.aborted) reject(signal.reason instanceof Error ? signal.reason : Error('Aborted'));
			else resolve();
		});
	});
}

function withBudget<T>(promise: Promise<T>, remainingMs: () => number, timeoutMessage: string, signal: AbortSignal): Promise<T> {
	signal.throwIfAborted();
	const budget = remainingMs();
	if (budget <= 0) return Promise.reject(Error(timeoutMessage));
	return new Promise<T>((resolve, reject) => {
		let settled = false;
		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			signal.removeEventListener('abort', onAbort);
			reject(Error(timeoutMessage));
		}, budget);
		const onAbort = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			reject(signal.reason instanceof Error ? signal.reason : Error('Aborted'));
		};
		signal.addEventListener('abort', onAbort, { once: true });
		promise.then(
			(value) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				signal.removeEventListener('abort', onAbort);
				resolve(value);
			},
			(error) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				signal.removeEventListener('abort', onAbort);
				reject(error);
			}
		);
	});
}

function readRendererNameFromContext(gl: WebGLRenderingContext | WebGL2RenderingContext | null): string | undefined {
	if (!gl) return undefined;
	try {
		const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
		const unmasked = debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : null;
		const renderer = typeof unmasked === 'string' && unmasked.trim() ? unmasked : gl.getParameter(gl.RENDERER);
		return typeof renderer === 'string' && renderer.trim() ? renderer.trim() : undefined;
	} catch {
		return undefined;
	}
}

function readCanvasRendererName(host: HTMLElement): string | undefined {
	const canvas = host.querySelector('canvas');
	if (!canvas) return undefined;
	const gl =
		(canvas.getContext('webgl2') as WebGL2RenderingContext | null) ??
		(canvas.getContext('webgl') as WebGLRenderingContext | null);
	return readRendererNameFromContext(gl);
}

function collectUniqueTextures(root: THREE.Object3D): THREE.Texture[] {
	const seen = new Set<THREE.Texture>();
	root.traverse((obj) => {
		const mesh = obj as THREE.Mesh;
		const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
		for (const mat of materials) {
			if (!mat || typeof mat !== 'object') continue;
			for (const value of Object.values(mat)) {
				if (value instanceof THREE.Texture) seen.add(value);
			}
		}
	});
	return [...seen];
}

async function decodeTextures(textures: THREE.Texture[], signal: AbortSignal): Promise<void> {
	const tasks: Array<Promise<void>> = [];
	for (const texture of textures) {
		const image = texture.image as { complete?: boolean; naturalWidth?: number; decode?: () => Promise<void> } | undefined;
		if (!image || typeof image !== 'object') continue;
		if (typeof image.decode === 'function' && image.complete !== true) {
			tasks.push(
				image.decode().catch((error) => {
					throw Error(`Texture decode failed: ${error instanceof Error ? error.message : String(error)}`);
				})
			);
		}
	}
	if (tasks.length > 0) {
		await Promise.all(tasks);
		signal.throwIfAborted();
	}
}

export async function openViewer(
	host: HTMLDivElement,
	file: File,
	id: OpenViewerCondition,
	signal: AbortSignal,
	pose?: Pose,
	options?: OpenViewerOptions
): Promise<Viewer> {
	const timeoutMs = options?.timeoutMs ?? 30_000;
	if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
		throw Error('Invalid timeoutMs option');
	}
	const startedAt = performance.now();
	const remainingMs = () => timeoutMs - (performance.now() - startedAt);

	if (id.startsWith('bomc')) {
		const decodeStartAtMs = performance.now();
		options?.onDecodeStart?.(decodeStartAtMs);
		const loaded = await withBudget(
			loadBenchmark('e4', id === 'bomc-exact' ? 'exact' : 'visual', file, null, signal, () => {}),
			remainingMs,
			'BOMC loader ready timeout',
			signal
		);
		const viewport = await withBudget(
			PreparedSceneViewport.mount(host, {
				scene: loaded.model.preparedRuntimeScene,
				appearance: loaded.model.appearance,
				scenes: loaded.model.scenes,
				encodingProfile: 'bounds' in loaded.model ? loaded.model.encodingContract?.profile : undefined
			}),
			remainingMs,
			'Viewport mount timeout',
			signal
		);
		try {
			if (pose) {
				viewport.setCameraPose({ position: new THREE.Vector3(...pose.position), target: new THREE.Vector3(...pose.target) });
			}
			const obs = await withBudget(
				new Promise<ReturnType<typeof viewport.observe>>((resolve) => {
					viewport.setOnReady((o) => resolve(o));
				}),
				remainingMs,
				'Viewport ready timeout',
				signal
			);
			signal.throwIfAborted();
			if (
				obs.appearance &&
				[obs.appearance.failedDecodePaths, obs.appearance.missingAssetPaths, obs.appearance.unsupportedTexturePaths].some(
					(paths) => paths?.length
				)
			) {
				throw Error('Viewport settled with failed, missing or unsupported textures');
			}
			await withBudget(nextAnimationFrame(signal), remainingMs, 'Viewport presentation timeout', signal);
			const presentedReadyAtMs = performance.now();
			return {
				dispose: () => viewport.dispose(),
				pose: () => {
					const p = viewport.getCameraPose();
					return { position: p.position.toArray(), target: p.target.toArray() };
				},
				apply: (p) => viewport.setCameraPose({ position: new THREE.Vector3(...p.position), target: new THREE.Vector3(...p.target) }),
				screenshot: () => host.querySelector('canvas')!.toDataURL('image/png'),
				first: obs.firstFrameAtMs!,
				ready: obs.readyAtMs!,
				presentedReadyAtMs,
				decodeStartAtMs,
				rendererName: readCanvasRendererName(host),
				inspection: obs,
				pipeline: 'BOMC worker + PreparedSceneViewport (product pipeline)'
			};
		} catch (e) {
			viewport.dispose();
			throw e;
		}
	}

	const manager = new THREE.LoadingManager();
	// GLB is self-contained: disallow external textures/buffers and use only local decoder assets.
	manager.setURLModifier((url) => {
		if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('/five-way-decoders/')) return url;
		throw Error('External GLB resource refused: embed resources in GLB');
	});
	const draco = new DRACOLoader(manager).setDecoderPath('/five-way-decoders/');
	const loader = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
	let renderer: THREE.WebGLRenderer | null = null;
	let controls: OrbitControls | null = null;
	let root: THREE.Object3D | null = null;
	let raf = 0;
	const dispose = () => {
		cancelAnimationFrame(raf);
		controls?.dispose();
		root?.traverse((o) => {
			const m = o as THREE.Mesh;
			m.geometry?.dispose();
			for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
				for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
				mat.dispose();
			}
		});
		renderer?.dispose();
		renderer?.domElement.remove();
		draco.dispose();
	};
	try {
		const decodeStartAtMs = performance.now();
		options?.onDecodeStart?.(decodeStartAtMs);
		const gltf = await withBudget(
			(async () => loader.parseAsync(await file.arrayBuffer(), ''))(),
			remainingMs,
			'GLB decoder ready timeout',
			signal
		);
		signal.throwIfAborted();
		root = gltf.scene;
		renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
		renderer.setSize(host.clientWidth, host.clientHeight);
		renderer.setPixelRatio(window.devicePixelRatio);
		host.append(renderer.domElement);
		const rendererName = readRendererNameFromContext(renderer.getContext());
		const scene = new THREE.Scene();
		scene.background = new THREE.Color('#e5e7eb');
		scene.add(root, new THREE.HemisphereLight(0xffffff, 0x444444, 3));
		const box = new THREE.Box3().setFromObject(root);
		if (box.isEmpty()) throw Error('No renderable geometry');
		const center = box.getCenter(new THREE.Vector3());
		const radius = box.getSize(new THREE.Vector3()).length() || 1;
		const camera = new THREE.PerspectiveCamera(45, host.clientWidth / host.clientHeight, 0.001, Math.max(1000, radius * 100));
		camera.position.copy(center).add(new THREE.Vector3(radius, radius, radius));
		controls = new OrbitControls(camera, renderer.domElement);
		controls.target.copy(center);
		if (pose) {
			camera.position.fromArray(pose.position);
			controls.target.fromArray(pose.target);
		}
		controls.update();

		const textures = collectUniqueTextures(root);
		await withBudget(decodeTextures(textures, signal), remainingMs, 'GLB texture decode timeout', signal);
		for (const texture of textures) {
			renderer.initTexture(texture);
		}

		renderer.render(scene, camera);
		await withBudget(nextAnimationFrame(signal), remainingMs, 'GLB first frame timeout', signal);
		const first = performance.now();

		renderer.render(scene, camera);
		await withBudget(nextAnimationFrame(signal), remainingMs, 'GLB ready frame timeout', signal);
		const ready = performance.now();

		const draw = () => {
			raf = requestAnimationFrame(draw);
			renderer!.render(scene, camera);
		};
		draw();
		return {
			dispose,
			pose: () => ({ position: camera.position.toArray(), target: controls!.target.toArray() }),
			apply: (p) => {
				camera.position.fromArray(p.position);
				controls!.target.fromArray(p.target);
				controls!.update();
			},
			screenshot: () => renderer!.domElement.toDataURL('image/png'),
			first,
			ready,
			presentedReadyAtMs: ready,
			decodeStartAtMs,
			rendererName,
			inspection: {
				nodes: (() => {
					let n = 0;
					root!.traverse(() => n++);
					return n;
				})(),
				texturesInitialized: textures.length,
				renderer: renderer.info.render,
				memory: renderer.info.memory,
				sourcePreservation: 'NOT_RUN'
			},
			pipeline: 'Three GLTFLoader + Meshopt/Draco + PBR (GLB pipeline)'
		};
	} catch (e) {
		dispose();
		throw e;
	}
}
