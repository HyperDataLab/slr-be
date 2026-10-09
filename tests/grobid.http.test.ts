import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

vi.mock('../src/config/env.js', () => ({
  env: {
    GROBID_URL: '',
    GROBID_FULLTEXT_TIMEOUT_MS: 5000,
    GROBID_CONSOLIDATE_HEADER: '1',
    GROBID_CONSOLIDATE_CITATIONS: '0',
    PDF_PROCESSING_MAX_BYTES: 1024 * 1024,
  },
}));

import { env } from '../src/config/env.js';
import { GrobidService } from '../src/modules/grobid/grobid.service.js';

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
  server = undefined;
});

describe('GROBID HTTP transport', () => {
  it('sends a real multipart PDF request to processFulltextDocument', async () => {
    let requestPath = '';
    let contentType = '';
    let requestBody = '';
    server = createServer((request, response) => {
      requestPath = request.url || '';
      contentType = request.headers['content-type'] || '';
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        requestBody = Buffer.concat(chunks).toString('latin1');
        response.writeHead(200, { 'Content-Type': 'application/xml' });
        response.end('<TEI><text><body><div><p>Full text.</p></div></body></text></TEI>');
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    env.GROBID_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const result = await new GrobidService().processFulltext(Buffer.from('%PDF-1.7\nlocal transport test'));
    expect(result).toContain('<p>Full text.</p>');
    expect(requestPath).toBe('/api/processFulltextDocument');
    expect(contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(requestBody).toContain('name="input"; filename="paper.pdf"');
    expect(requestBody).toContain('%PDF-1.7');
    expect(requestBody).toContain('name="includeRawCitations"');
  });
});
