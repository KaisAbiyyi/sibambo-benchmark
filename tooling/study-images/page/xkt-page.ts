import { AMBIENT, BACKGROUND, FILL, HEIGHT, KEY, SUPERSAMPLE, WIDTH, lightDirections, type Shot } from '../src/shot';

type State = { status: 'loading' | 'ready' | 'failed'; error?: string; info?: unknown };
const state: State = ((window as unknown as { __study: State }).__study = { status: 'loading' });
const fail = (error: unknown) => { if (state.status !== 'ready') Object.assign(state, { status: 'failed', error: String(error) }); };

try {
	const sdkUrl = '/xeokit/xeokit-sdk.es.js';
	const { Viewer, XKTLoaderPlugin, KTX2TextureTranscoder, AmbientLight, DirLight } = await import(/* @vite-ignore */ sdkUrl);
	const query = new URLSearchParams(location.search);
	const shot = JSON.parse(query.get('shot')!) as Shot;
	const canvas = document.createElement('canvas');
	canvas.id = 'model';
	canvas.style.cssText = `display:block;width:${WIDTH}px;height:${HEIGHT}px`;
	document.getElementById('host')!.append(canvas);

	const viewer = new Viewer({ canvasId: 'model', transparent: false, dtxEnabled: true, antialias: true });
	const { scene, camera } = viewer;
	// The Viewer constructor ignores its gammaOutput option, so it is set on the scene before any program is compiled.
	scene.gammaOutput = true;
	scene.canvas.resolutionScale = SUPERSAMPLE;
	scene.canvas.backgroundColorFromAmbientLight = false;
	scene.canvas.backgroundColor = [...BACKGROUND];
	scene.clearLights();
	const { key, fill } = lightDirections(shot);
	new AmbientLight(scene, { color: [1, 1, 1], intensity: AMBIENT });
	new DirLight(scene, { dir: key.map((v) => -v), color: [1, 1, 1], intensity: KEY, space: 'world' });
	new DirLight(scene, { dir: fill.map((v) => -v), color: [1, 1, 1], intensity: FILL, space: 'world' });

	let pending = 0, transcoded = 0;
	const transcoder = new KTX2TextureTranscoder({ viewer, transcoderPath: '/xeokit/basis/' });
	const transcode = transcoder.transcode.bind(transcoder);
	transcoder.transcode = async (...args: unknown[]) => {
		pending += 1;
		try { await transcode(...args); transcoded += 1; } catch (error) { fail(error); } finally { pending -= 1; }
	};
	const response = await fetch(query.get('src')!);
	if (!response.ok) throw new Error(`Model HTTP ${response.status}.`);
	const xkt = await response.arrayBuffer();
	const model = new XKTLoaderPlugin(viewer, { textureTranscoder: transcoder }).load({ id: 'm', xkt, edges: false, saoEnabled: false });
	await new Promise((resolve, reject) => { model.on('loaded', resolve); model.on('error', reject); });
	camera.projection = 'perspective';
	camera.perspective.fovAxis = 'y';
	camera.perspective.fov = shot.fovY;
	camera.perspective.near = shot.near;
	camera.perspective.far = shot.far;
	camera.eye = shot.position;
	camera.look = shot.target;
	camera.up = shot.up;
	for (let frame = 0; frame < 10 || pending > 0; frame += 1) { scene.glRedraw(); await new Promise(requestAnimationFrame); }
	for (let frame = 0; frame < 10; frame += 1) { scene.glRedraw(); await new Promise(requestAnimationFrame); }
	if (state.status === 'loading') Object.assign(state, { status: 'ready', info: { objects: scene.numObjects, transcoded, buffer: [canvas.width, canvas.height], eye: [...camera.eye], up: [...camera.up] } });
} catch (error) {
	fail(error instanceof Error ? error.stack : error);
}
