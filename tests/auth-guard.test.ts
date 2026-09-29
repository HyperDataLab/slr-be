import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

describe('development authentication guard', () => {
  let AuthService: typeof import('../src/modules/auth/auth.service.js').AuthService;
  let requireAuth: typeof import('../src/middleware/auth.middleware.js').requireAuth;
  let createApp: typeof import('../src/app.js').createApp;

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_AUTH_ENABLED', 'false');
    vi.stubEnv('ENABLE_COMPATIBILITY_ROUTES', 'false');

    ({ AuthService } = await import('../src/modules/auth/auth.service.js'));
    ({ requireAuth } = await import('../src/middleware/auth.middleware.js'));
    ({ createApp } = await import('../src/app.js'));
  });

  it('rejects password login unless development auth is explicitly enabled', async () => {
    const service = new AuthService();

    await expect(service.login('admin', 'any-password')).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('rejects requests without credentials when development auth is disabled', async () => {
    const next = vi.fn();

    await requireAuth({ headers: {} } as never, {} as never, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401 }));
  });

  it('does not expose legacy compatibility routes by default', async () => {
    const response = await request(createApp()).post('/hubs/notification/negotiate');

    expect(response.status).toBe(404);
  });
});
