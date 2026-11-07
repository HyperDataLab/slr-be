import axios from 'axios';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import type { DocumentReference, DocumentSnapshot } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { downloadPaperPdf } from '../pdf-processing/pdf-download.js';
import { hydratePaper, paperArtifactDeliveryUrl } from '../papers/paper-assets.js';
import { papersForProject } from '../papers/paper-collection.js';

interface SlrArchive extends Readable {
  append(source: Buffer | string, options: { name: string }): this;
  finalize(): Promise<void>;
}

const require = createRequire(import.meta.url);
const createArchive = require('archiver') as (
  format: 'zip', options: { zlib: { level: number } },
) => SlrArchive;

function serialize(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, entry) => {
    if (entry && typeof entry === 'object' && typeof entry.toDate === 'function') {
      return entry.toDate().toISOString();
    }
    return entry;
  }));
}

async function serializeSubcollections(reference: DocumentReference): Promise<Record<string, unknown[]>> {
  const result: Record<string, unknown[]> = {};
  for (const collection of await reference.listCollections()) {
    const snapshot = await collection.get();
    result[collection.id] = await Promise.all(snapshot.docs.map(async (document) => ({
      id: document.id,
      ...(serialize(document.data()) as Record<string, unknown>),
      subcollections: await serializeSubcollections(document.ref),
    })));
  }
  return result;
}

function safeFileName(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 140) || 'paper-file';
}

async function downloadMetadataAsset(asset: { publicId: string; deliveryType?: string; fileName: string }): Promise<Buffer> {
  const response = await axios.get<ArrayBuffer>(paperArtifactDeliveryUrl(asset), {
    responseType: 'arraybuffer', timeout: 30_000, maxContentLength: 20 * 1024 * 1024,
  });
  return Buffer.from(response.data);
}

function removeTemporaryUrls<T extends Record<string, unknown>>(paper: T): T {
  delete paper.pdfUrl;
  const pdf = paper.pdf;
  if (pdf && typeof pdf === 'object') delete (pdf as Record<string, unknown>).url;
  const metadataFile = paper.metadataFile;
  if (metadataFile && typeof metadataFile === 'object') delete (metadataFile as Record<string, unknown>).url;
  return paper;
}

/** Builds a versioned ZIP container with the .slr extension for a complete project snapshot. */
export async function createProjectSlrArchive(projectId: string): Promise<SlrArchive> {
  const projectReference = db.collection('projects').doc(projectId);
  const projectSnapshot: DocumentSnapshot = await projectReference.get();
  if (!projectSnapshot.exists) throw new NotFoundError('Project not found');

  const project = {
    id: projectSnapshot.id,
    ...(serialize(projectSnapshot.data() || {}) as Record<string, unknown>),
    subcollections: await serializeSubcollections(projectReference),
  };
  const paperSnapshot = await papersForProject(projectId).get();
  const fileEntries: Array<{ path: string; content: Buffer }> = [];
  const papers = await Promise.all(paperSnapshot.docs.map(async (document) => {
    const raw = { id: document.id, ...document.data() } as Record<string, unknown>;
    const hydrated = removeTemporaryUrls(await hydratePaper(raw) as Record<string, unknown>);
    const paperFolder = safeFileName(document.id);
    const pdf = hydrated.pdf as { storagePath?: string; fileName?: string; deliveryType?: string } | undefined;
    if (pdf?.storagePath) {
      const content = await downloadPaperPdf(pdf.storagePath, pdf.deliveryType || 'upload');
      fileEntries.push({
        path: `files/papers/${paperFolder}/${safeFileName(pdf.fileName || 'source.pdf')}`,
        content,
      });
    }
    const metadata = hydrated.metadataFile as { publicId?: string; deliveryType?: string; fileName?: string } | undefined;
    if (metadata?.publicId && metadata.fileName) {
      const content = await downloadMetadataAsset(metadata as { publicId: string; deliveryType?: string; fileName: string });
      fileEntries.push({
        path: `files/papers/${paperFolder}/${safeFileName(metadata.fileName)}`,
        content,
      });
    }
    return {
      ...hydrated,
      subcollections: await serializeSubcollections(document.ref),
    };
  }));

  const archive = createArchive('zip', { zlib: { level: 6 } });
  const createdAt = new Date().toISOString();
  archive.append(JSON.stringify({
    format: 'slr-project-package',
    schemaVersion: 1,
    createdAt,
    projectId,
    contents: ['project/project.json', 'papers/papers.json', ...fileEntries.map((entry) => entry.path)],
  }, null, 2), { name: 'manifest.json' });
  archive.append(JSON.stringify(project, null, 2), { name: 'project/project.json' });
  archive.append(JSON.stringify(papers, null, 2), { name: 'papers/papers.json' });
  for (const entry of fileEntries) archive.append(entry.content, { name: entry.path });
  return archive;
}