import { createHash } from 'node:crypto';

export const SHA256_PATTERN = /^[0-9a-f]{64}$/;

export function sha256Hex(bytes: NodeJS.ArrayBufferView | string): string {
	return createHash('sha256').update(bytes).digest('hex');
}
