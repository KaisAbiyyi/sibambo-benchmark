/**
 * Colour handling in xeokit differs from three.js and hides what the XKT file stores: textures are converted to linear twice (by the GPU
 * texture format and again in the shader), and flat colours are never converted back for display. For equal lighting the served copy of the
 * SDK converts textures once and applies the sRGB curve to all surfaces. The installed SDK is not changed, and a changed SDK fails here.
 */
const REPLACEMENTS: Array<[string, string]> = [
	// Flat colours use the surface itself for lighting, as textured surfaces already do. The other program leaves some visible faces unlit.
	['"vertex": (surfaceHasNormals\n', '"vertex": ((surfaceHasNormals && false)\n'],
	[
		'const colorTexture = setupTexture(programVariables, "sampler2D", "uColorMap", sRGBEncoding,',
		'const colorTexture = setupTexture(programVariables, "sampler2D", "uColorMap", LinearEncoding,'
	],
	[
		'src.push("  return vec4(pow(value.xyz, vec3(1.0 / gammaFactor)), value.w);");',
		'src.push("  vec3 c = clamp(value.xyz, 0.0, 1.0); return vec4(mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))), value.w);");'
	],
	[
		'src.push(`${outColor} = ${sao ? `vec4(fragColor.rgb * ${sao.getAmbient(gl_FragCoord)}, fragColor.a)` : "fragColor"};`);',
		'src.push(`${outColor} = ${sao ? `vec4(fragColor.rgb * ${sao.getAmbient(gl_FragCoord)}, fragColor.a)` : "fragColor"};`); getGammaOutputExpression && src.push(`${outColor} = ${getGammaOutputExpression(outColor)};`);'
	]
];

export function patchSdk(source: string): string {
	return REPLACEMENTS.reduce((text, [from, to]) => {
		if (text.split(from).length !== 2) throw new Error(`xeokit SDK changed: expected exactly one "${from.slice(0, 60)}".`);
		return text.replace(from, () => to);
	}, source);
}
