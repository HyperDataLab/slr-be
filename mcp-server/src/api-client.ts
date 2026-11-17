export interface ApiErrorPayload {
  code?: string;
  message?: string;
}

export class AgentApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly retryAfter?: string,
  ) {
    super(message);
    this.name = 'AgentApiError';
  }
}

export class AgentApiClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string, private readonly authorization: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.request(path, init);
    const body = await response.json() as {
      success?: boolean;
      data?: T;
      error?: ApiErrorPayload;
    };

    if (!response.ok || body.success !== true) {
      throw new AgentApiError(
        body.error?.message || `SLR API request failed with HTTP ${response.status}`,
        response.status,
        body.error?.code,
        response.headers.get('retry-after') || undefined,
      );
    }

    return body.data as T;
  }

  async markdown(path: string): Promise<{ text: string; retryAfter?: string }> {
    const response = await this.request(path, {
      headers: { Accept: 'text/markdown' },
    });
    if (response.status === 202) {
      return {
        text: (await response.text()).slice(0, 2000),
        retryAfter: response.headers.get('retry-after') || undefined,
      };
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: ApiErrorPayload };
      throw new AgentApiError(
        body.error?.message || `SLR API request failed with HTTP ${response.status}`,
        response.status,
        body.error?.code,
        response.headers.get('retry-after') || undefined,
      );
    }
    return { text: await response.text() };
  }

  private request(path: string, init: RequestInit): Promise<Response> {
    return fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        Authorization: this.authorization,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
      signal: AbortSignal.timeout(30_000),
    });
  }
}

export function apiClientFromAuthorization(baseUrl: string, value: string | null | undefined): AgentApiClient {
  if (!value || !/^Bearer\s+\S+$/i.test(value)) {
    throw new AgentApiError('A bearer agent token is required in the Authorization header.', 401, 'UNAUTHORIZED');
  }
  return new AgentApiClient(baseUrl, value);
}

export function errorPayload(error: unknown): Record<string, unknown> {
  if (error instanceof AgentApiError) {
    return {
      status: 'error',
      httpStatus: error.status,
      ...(error.code ? { code: error.code } : {}),
      ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
      message: error.message,
    };
  }
  return { status: 'error', message: error instanceof Error ? error.message : 'Unexpected MCP server error.' };
}
