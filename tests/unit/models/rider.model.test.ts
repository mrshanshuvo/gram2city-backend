import { describe, it, expect } from 'vitest';
import { RiderModel } from '../../../src/db/models';

describe('RiderModel schema (lease fields removed)', () => {
  it('does not declare legacy payout_lock_token or payout_lock_expires_at fields on riderSchema', () => {
    expect(RiderModel.schema.path('payout_lock_token')).toBeUndefined();
    expect(RiderModel.schema.path('payout_lock_expires_at')).toBeUndefined();
  });
});
