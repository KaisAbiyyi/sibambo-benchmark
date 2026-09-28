export function responsiveToolbar(node: HTMLDetailsElement) {
	const desktop = window.matchMedia('(min-width: 701px)');
	const sync = () => { node.open = desktop.matches; };
	sync();
	desktop.addEventListener('change', sync);
	return { destroy: () => desktop.removeEventListener('change', sync) };
}
