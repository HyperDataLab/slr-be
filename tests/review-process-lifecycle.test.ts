import { describe, expect, it } from 'vitest';
import { getLifecycleTransition } from '../src/modules/review-processes/review-process-lifecycle.types.js';

describe('review-process lifecycle', () => {
  it('allows only the documented state transitions', () => {
    expect(getLifecycleTransition('DRAFT', 'start')).toBe('ACTIVE');
    expect(getLifecycleTransition('ACTIVE', 'complete')).toBe('COMPLETED');
    expect(getLifecycleTransition('ACTIVE', 'cancel')).toBe('CANCELLED');
    expect(getLifecycleTransition('COMPLETED', 'reopen')).toBe('REOPENED');
    expect(getLifecycleTransition('DRAFT', 'complete')).toBeNull();
    expect(getLifecycleTransition('COMPLETED', 'complete')).toBeNull();
  });
});
