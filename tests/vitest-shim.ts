// Vitest shim for Node 24 / Vitest 5 globals interop
export const describe = (globalThis as any).describe;
export const it = (globalThis as any).it;
export const test = (globalThis as any).test;
export const suite = (globalThis as any).suite;
export const expect = (globalThis as any).expect;
export const vi = (globalThis as any).vi;
export const vitest = (globalThis as any).vitest;
export const beforeAll = (globalThis as any).beforeAll;
export const beforeEach = (globalThis as any).beforeEach;
export const afterAll = (globalThis as any).afterAll;
export const afterEach = (globalThis as any).afterEach;

export default {
  describe,
  it,
  test,
  suite,
  expect,
  vi,
  vitest,
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
};
