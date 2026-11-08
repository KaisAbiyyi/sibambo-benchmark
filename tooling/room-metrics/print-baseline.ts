import { evaluateF3D } from './evaluate';
import { F3A_SYNTHETIC_DATASET } from './upstream/sib-f3a-synthetic-fixtures';

// Deterministic machine-readable research receipt; neither source models nor
// browser data are accessed. No external network request is performed.
process.stdout.write(JSON.stringify(evaluateF3D(F3A_SYNTHETIC_DATASET), null, 2) + '\n');
