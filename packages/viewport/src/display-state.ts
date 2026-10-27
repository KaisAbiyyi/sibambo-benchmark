import type { DisplayState, ViewMode } from '@sibambo/contracts';

/** Pure UI projection, safe to load before the viewport runtime. */
export function legacyViewModeFromDisplayState(state: DisplayState): ViewMode {
	if (state.faceStyle === 'wireframe') return 'wireframe';
	if (state.effects.xray) return 'xray';
	return 'solid';
}
