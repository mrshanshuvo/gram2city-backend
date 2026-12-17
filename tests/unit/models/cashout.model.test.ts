import { describe, it, expect, vi } from 'vitest';

vi.mock('mongodb', () => ({
  MongoClient: class MongoClient {
    db() {
      return {
        collection: () => ({}),
      };
    }
  },
  ServerApiVersion: { v1: '1' },
  ObjectId: class ObjectId {},
}));

import { CashoutModel } from '../../../src/db/models';
import { ensureCashoutIndexes } from '../../../src/db/db';

describe('CashoutModel schema & index deployment (in-memory / mocked)', () => {
  it('declares initializing/aborted statuses and reservation fields on cashoutSchema', () => {
    const statusPath = CashoutModel.schema.path('status') as unknown as {
      enumValues: string[];
    };
    const tokenPath = CashoutModel.schema.path('reservation_token');
    const expiresPath = CashoutModel.schema.path('reservation_expires_at');
    const idempPath = CashoutModel.schema.path('idempotency_key');

    expect(statusPath.enumValues).toEqual([
      'initializing',
      'pending',
      'approved',
      'rejected',
      'aborted',
    ]);
    expect(tokenPath).toBeDefined();
    expect(tokenPath.instance).toBe('String');
    expect(expiresPath).toBeDefined();
    expect(expiresPath.instance).toBe('Date');
    expect(idempPath).toBeDefined();
    expect(idempPath.instance).toBe('String');
  });

  it('declares partial unique index for initializing reservations and unique sparse reservation_token index', () => {
    const indexes = CashoutModel.schema.indexes();

    expect(indexes).toEqual(
      expect.arrayContaining([
        [
          { rider_email: 1 },
          expect.objectContaining({
            name: 'uniq_rider_initializing_cashout',
            unique: true,
            partialFilterExpression: { status: 'initializing' },
          }),
        ],
        [
          { reservation_token: 1 },
          expect.objectContaining({
            name: 'uniq_cashout_reservation_token',
            unique: true,
            sparse: true,
          }),
        ],
        [
          { rider_email: 1, idempotency_key: 1 },
          expect.objectContaining({
            name: 'uniq_rider_cashout_idempotency_key',
            unique: true,
            partialFilterExpression: { idempotency_key: { $type: 'string' } },
          }),
        ],
      ]),
    );
    const idempIndex = indexes.find(([, opts]) => opts.name === 'uniq_rider_cashout_idempotency_key');
    expect(idempIndex?.[1].sparse).toBeUndefined();
  });

  it('ensureCashoutIndexes creates required indexes and propagates index creation failures', async () => {
    const mockCollection = {
      createIndex: vi.fn().mockResolvedValue('ok'),
    };

    await ensureCashoutIndexes(mockCollection as never);

    expect(mockCollection.createIndex).toHaveBeenCalledWith({ rider_email: 1, status: 1 });
    expect(mockCollection.createIndex).toHaveBeenCalledWith(
      { rider_email: 1 },
      {
        name: 'uniq_rider_initializing_cashout',
        unique: true,
        partialFilterExpression: { status: 'initializing' },
      },
    );
    expect(mockCollection.createIndex).toHaveBeenCalledWith(
      { reservation_token: 1 },
      {
        name: 'uniq_cashout_reservation_token',
        unique: true,
        sparse: true,
      },
    );
    expect(mockCollection.createIndex).toHaveBeenCalledWith(
      { rider_email: 1, idempotency_key: 1 },
      {
        name: 'uniq_rider_cashout_idempotency_key',
        unique: true,
        partialFilterExpression: { idempotency_key: { $type: 'string' } },
      },
    );

    const failingCollection = {
      createIndex: vi
        .fn()
        .mockResolvedValueOnce('ok')
        .mockRejectedValueOnce(new Error('Index build failed')),
    };

    await expect(ensureCashoutIndexes(failingCollection as never)).rejects.toThrow(
      'Index build failed',
    );
  });
});
