import { createHash } from 'node:crypto';
import type { ReplicaImage } from './windows-replica.ts';

export const replicaHash = (image: ReplicaImage) => createHash('sha256').update(JSON.stringify(image)).digest('hex');
