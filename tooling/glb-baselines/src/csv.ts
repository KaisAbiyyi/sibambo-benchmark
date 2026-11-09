/** RFC 4180 style CSV with spreadsheet-formula neutralization for text; finite numbers stay machine-readable. */
export function csvCell(value: unknown): string {
	if (value === null || value === undefined || value === '') return '"NOT_RUN"';
	const numeric = typeof value === 'number' && Number.isFinite(value);
	let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
	if (!numeric && /^[\s\u0000-\u001f]*[=+\-@]/.test(text)) text = `'${text}`;
	return `"${text.replaceAll('"', '""')}"`;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
	return [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
