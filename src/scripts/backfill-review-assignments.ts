import { env } from '../config/env.js';
import { ReviewAssignmentsService } from '../modules/review-assignments/review-assignments.service.js';

function readFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value.toLowerCase() === 'true';
}

const projectId = process.argv[2];
const phase = process.argv[3] || '1';
const dryRun = readFlag(process.argv[4], true);

if (!projectId) {
  throw new Error('Usage: tsx src/scripts/backfill-review-assignments.ts <projectId> [phase] [dryRun]');
}

async function main() {
  const service = new ReviewAssignmentsService();
  const result = await service.backfill(projectId, phase, env.DEV_AUTH_UID || 'migration-script', dryRun);
  console.log(JSON.stringify(result, null, 2));
}

void main();
