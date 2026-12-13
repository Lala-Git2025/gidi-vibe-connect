import { describe, it, expect } from 'vitest';
import { expectChanged } from './write';

describe('expectChanged', () => {
  it('passes when a row came back', async () => {
    expect(await expectChanged(Promise.resolve({ data: [{ id: 'a' }], error: null }))).toBeNull();
  });

  // The case ADM-05 is about: RLS filtered the UPDATE out, PostgREST answered
  // success with zero rows, and the old handlers logged it as done.
  it('fails when nothing changed and there was no error', async () => {
    const problem = await expectChanged(Promise.resolve({ data: [], error: null }));
    expect(problem).toMatch(/nothing was changed/);
  });

  it('fails when data is null', async () => {
    expect(await expectChanged(Promise.resolve({ data: null, error: null }))).toMatch(/nothing was changed/);
  });

  it('passes the database error through', async () => {
    const problem = await expectChanged(Promise.resolve({ data: null, error: { message: 'permission denied' } }));
    expect(problem).toBe('permission denied');
  });
});
