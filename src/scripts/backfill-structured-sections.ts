import axios from 'axios';
import { createHash } from 'node:crypto';
import { uploadToCloudinary } from '../config/cloudinary.js';
import { db } from '../config/firebase.js';
import { TEI_PARSER_VERSION } from '../modules/grobid/tei-parser.js';
import { paperArtifactDeliveryUrl } from '../modules/papers/paper-assets.js';
import { researchWorkProcessingFolder } from '../modules/papers/paper-storage-paths.js';
import { researchRepository } from '../modules/research-repository/research-repository.service.js';
import type { ArtifactRecord } from '../modules/research-repository/repository.types.js';
import { backfillWork, planBackfill, type BackfillDeps } from '../modules/structured-sections/structured-sections.backfill.js';

/**
 * Creates the STRUCTURED_SECTIONS artifact for Works that were processed before it existed, from the TEI and
 * Markdown already stored for the same processing run. Does not call GROBID. Dry-run unless --apply.
 * Safe to re-run: TEIs that already have a STRUCTURED_SECTIONS artifact are skipped.
 *
 *   npm run backfill:structured-sections                 # dry-run
 *   npm run backfill:structured-sections -- --apply      # write
 *   npm run backfill:structured-sections -- --work <id>  # one Work only
 *   npm run backfill:structured-sections -- --limit 20   # at most 20 Works
 */
const apply = process.argv.includes('--apply');
const option = (name: string) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const onlyWorkId = option('--work');
const limit = option('--limit') ? Number(option('--limit')) : undefined;

const extensionFor = (contentType: string) => contentType.includes('markdown') ? 'md' : contentType.includes('json') ? 'json' : contentType.includes('xml') ? 'xml' : 'bin';

const deps: BackfillDeps = {
  async fetchText(artifact) {
    const url = paperArtifactDeliveryUrl({ publicId: artifact.publicId, deliveryType: artifact.deliveryType, fileName: `artifact.${extensionFor(artifact.contentType)}` });
    const response = await axios.get<string>(url, { responseType: 'text', timeout: 60_000, maxRedirects: 3, transformResponse: (value) => value });
    return response.data;
  },
  async publish({ workId, artifactId, tei, content }) {
    const folder = researchWorkProcessingFolder(workId, tei.processingRunId!, await researchRepository.getStorageLocation(workId));
    const uploaded = await uploadToCloudinary(content, { folder, public_id: 'structured-sections', format: 'json', resource_type: 'raw', type: 'authenticated', overwrite: false });
    await researchRepository.registerArtifact({
      workId, kind: 'STRUCTURED_SECTIONS', artifactId, publicId: uploaded.public_id, contentType: 'application/json',
      sourceArtifactId: tei.artifactId, processingRunId: tei.processingRunId, checksum: createHash('sha256').update(content).digest('hex'),
      sizeBytes: content.byteLength, deliveryType: 'authenticated',
      provenance: {
        producer: { type: 'SYSTEM_DERIVED', name: 'slr-tei-parser', version: TEI_PARSER_VERSION, model: null, promptVersions: null },
        parserVersion: TEI_PARSER_VERSION,
      },
    });
  },
};

async function main() {
  console.log(`${apply ? 'APPLY' : 'DRY-RUN'} against ${process.env.FIRESTORE_EMULATOR_HOST ? `Firestore emulator ${process.env.FIRESTORE_EMULATOR_HOST}` : 'Firestore CLOUD'}; Cloudinary is always the configured account.`);
  const counts = { works: 0, candidates: 0, created: 0, partial: 0, failed: 0 };
  const workIds = onlyWorkId ? [onlyWorkId] : (await db.collection('researchWorks').select().get()).docs.map((doc) => doc.id).slice(0, limit);

  for (const workId of workIds) {
    counts.works++;
    const artifacts: ArtifactRecord[] = await researchRepository.listArtifacts(workId);
    const pending = planBackfill(artifacts).length;
    if (!pending) continue;
    counts.candidates += pending;
    for (const result of await backfillWork(workId, artifacts, deps, { apply })) {
      if (result.status === 'created') {
        counts.created++;
        if (result.alignment === 'PARTIAL') counts.partial++;
        console.log(`CREATED ${workId} ${result.artifactId} alignment=${result.alignment} unaligned=${result.unaligned}`);
      } else if (result.status === 'failed') {
        counts.failed++;
        console.error(`FAIL ${workId} ${result.teiArtifactId}: ${result.error}`);
      } else {
        console.log(`WOULD CREATE ${workId} from ${result.teiArtifactId}`);
      }
    }
  }
  console.log(JSON.stringify(counts));
  if (counts.failed) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exit(1); });
