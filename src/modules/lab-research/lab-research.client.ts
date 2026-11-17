import axios from 'axios';
import { z } from 'zod';
import { env } from '../../config/env.js';

export type LabResearchErrorCode =
  | 'LAB_RESEARCH_NOT_CONFIGURED' | 'LAB_RESEARCH_UNAUTHORIZED' | 'LAB_RESEARCH_INVALID_INPUT'
  | 'LAB_RESEARCH_RATE_LIMITED' | 'LAB_RESEARCH_UPSTREAM' | 'LAB_RESEARCH_TIMEOUT'
  | 'LAB_RESEARCH_UNAVAILABLE' | 'LAB_RESEARCH_MALFORMED_RESPONSE';

export class LabResearchError extends Error {
  constructor(
    readonly code: LabResearchErrorCode, message: string, readonly retryable: boolean,
    readonly status?: number, readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'LabResearchError';
  }
}

export type LabResearchTransport = (options: {
  method: 'GET' | 'POST'; url: string; data?: unknown; headers: Record<string, string>;
  timeout: number; maxRedirects: number; validateStatus: () => boolean;
}) => Promise<{ status: number; data: unknown; headers: Record<string, unknown> }>;

const defaultTransport: LabResearchTransport = async (options) => {
  const response = await axios.request<unknown>(options);
  return { status: response.status, data: response.data, headers: response.headers as Record<string, unknown> };
};

const envelope = z.union([
  z.object({ ok: z.literal(true), output: z.unknown() }).refine((value) => 'output' in value),
  z.object({ ok: z.literal(false), error: z.unknown() }).refine((value) => 'error' in value),
]);

export function createLabResearchClient(options: {
  baseUrl?: string; apiKey?: string; timeoutMs: number; transport?: LabResearchTransport;
}) {
  const baseUrl = options.baseUrl?.trim().replace(/\/+$/, '');
  const apiKey = options.apiKey?.trim();
  const transport = options.transport ?? defaultTransport;
  const isConfigured = () => Boolean(baseUrl && apiKey);

  async function request(method: 'GET' | 'POST', path: string, data?: unknown): Promise<unknown> {
    if (!isConfigured()) throw new LabResearchError('LAB_RESEARCH_NOT_CONFIGURED', 'Lab research service is not configured', false);
    for (let attempt = 0; attempt < 2; attempt++) {
      let response: Awaited<ReturnType<LabResearchTransport>>;
      try {
        response = await transport({ method, url: `${baseUrl}${path}`, ...(method === 'POST' ? { data } : {}),
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          timeout: options.timeoutMs, maxRedirects: 0, validateStatus: () => true });
      } catch (error) {
        if (attempt === 0) continue;
        const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
        const timeout = code === 'ECONNABORTED' || code === 'ETIMEDOUT' || code === 'ERR_TIMEOUT';
        throw new LabResearchError(timeout ? 'LAB_RESEARCH_TIMEOUT' : 'LAB_RESEARCH_UNAVAILABLE',
          timeout ? 'Lab research request timed out' : 'Lab research service is unavailable', true);
      }
      const { status } = response;
      if (status >= 500 && status <= 599 && attempt === 0) continue;
      if (status < 200 || status >= 300) {
        const code: LabResearchErrorCode = status === 401 || status === 403 ? 'LAB_RESEARCH_UNAUTHORIZED'
          : status === 429 ? 'LAB_RESEARCH_RATE_LIMITED'
            : status >= 400 && status < 500 ? 'LAB_RESEARCH_INVALID_INPUT' : 'LAB_RESEARCH_UPSTREAM';
        const value = response.data && typeof response.data === 'object' && 'error' in response.data ? response.data.error : undefined;
        const serverMessage = typeof value === 'string' ? value : value && typeof value === 'object' && 'message' in value && typeof value.message === 'string' ? value.message : undefined;
        const message = status === 400 && serverMessage ? serverMessage.split(apiKey!).join('[redacted]') : 'Lab research request failed';
        const header = Object.entries(response.headers ?? {}).find(([key]) => key.toLowerCase() === 'retry-after')?.[1];
        const seconds = typeof header === 'string' || typeof header === 'number' ? String(header).trim() : '';
        const retryAfterSeconds = /^\d+$/.test(seconds) && Number.isSafeInteger(Number(seconds)) ? Number(seconds) : undefined;
        throw new LabResearchError(code, message, status === 429 || status >= 500, status, status === 429 ? retryAfterSeconds : undefined);
      }
      return response.data;
    }
    throw new LabResearchError('LAB_RESEARCH_UNAVAILABLE', 'Lab research service is unavailable', true);
  }

  return {
    isConfigured,
    async callTool<T>(name: string, input: unknown, outputSchema: z.ZodType<T>): Promise<T> {
      const data = await request('POST', `/v1/tools/${encodeURIComponent(name)}`, input);
      const parsed = envelope.safeParse(data);
      if (!parsed.success) {
        throw new LabResearchError('LAB_RESEARCH_MALFORMED_RESPONSE', 'Lab research returned an invalid response', false);
      }
      if (!parsed.data.ok) throw new LabResearchError('LAB_RESEARCH_UPSTREAM', 'Lab research request failed', false);
      const output = outputSchema.safeParse(parsed.data.output);
      if (!output.success) throw new LabResearchError('LAB_RESEARCH_MALFORMED_RESPONSE', 'Lab research returned an invalid output', false);
      return output.data;
    },
    async listTools(): Promise<unknown> { return request('GET', '/v1/tools'); },
  };
}

let singleton: ReturnType<typeof createLabResearchClient> | undefined;
export function getLabResearchClient() {
  return singleton ??= createLabResearchClient({ baseUrl: env.LAB_RESEARCH_URL, apiKey: env.LAB_RESEARCH_API_KEY, timeoutMs: env.LAB_RESEARCH_TIMEOUT_MS });
}
