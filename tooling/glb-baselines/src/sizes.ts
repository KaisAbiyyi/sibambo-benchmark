import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { sha256Hex } from './hash';

/** Transfer-size metrics. Raw bytes are the artifact identity; gzip/brotli are deployment metrics at fixed, recorded levels. */
export type SizeMetrics = { fileName: string; sha256: string; rawBytes: number; gzipLevel9Bytes: number; brotliQuality11Bytes: number; gzipRatio: number; brotliRatio: number };

export function measureSizes(path: string): SizeMetrics {
	const bytes = new Uint8Array(readFileSync(path));
	if (!bytes.byteLength) throw new Error(`${path} is empty.`);
	const gzip = gzipSync(bytes, { level: 9 }).byteLength;
	const brotli = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength } }).byteLength;
	return { fileName: basename(path), sha256: sha256Hex(bytes), rawBytes: bytes.byteLength, gzipLevel9Bytes: gzip, brotliQuality11Bytes: brotli, gzipRatio: gzip / bytes.byteLength, brotliRatio: brotli / bytes.byteLength };
}
