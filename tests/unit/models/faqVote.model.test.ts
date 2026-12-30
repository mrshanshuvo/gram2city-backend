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

import { FAQVoteModel } from '../../../src/db/models';
import { ensureSupportIndexes } from '../../../src/db/db';

describe('FAQVoteModel schema & index deployment (in-memory / mocked)', () => {
  it('declares unique compound index on { faqId: 1, identifier: 1 } with default compatible name', () => {
    const indexes = FAQVoteModel.schema.indexes();

    expect(indexes).toEqual(
      expect.arrayContaining([
        [
          { faqId: 1, identifier: 1 },
          expect.objectContaining({
            unique: true,
          }),
        ],
      ]),
    );
  });

  it('reuses an existing equivalent unique index (e.g. faqId_1_identifier_1) without recreating it', async () => {
    const mockCollection = {
      indexes: vi.fn().mockResolvedValueOnce([
        { name: '_id_', key: { _id: 1 } },
        { name: 'faqId_1_identifier_1', key: { faqId: 1, identifier: 1 }, unique: true },
      ]),
      createIndex: vi.fn(),
    };

    await ensureSupportIndexes(mockCollection as never);

    expect(mockCollection.indexes).toHaveBeenCalledTimes(1);
    expect(mockCollection.createIndex).not.toHaveBeenCalled();
  });

  it('creates the unique compound index when missing', async () => {
    const mockCollection = {
      indexes: vi.fn().mockResolvedValueOnce([{ name: '_id_', key: { _id: 1 } }]),
      createIndex: vi.fn().mockResolvedValueOnce('faqId_1_identifier_1'),
    };

    await ensureSupportIndexes(mockCollection as never);

    expect(mockCollection.createIndex).toHaveBeenCalledWith(
      { faqId: 1, identifier: 1 },
      { unique: true },
    );
  });

  it('fails explicitly when an existing index on { faqId: 1, identifier: 1 } is non-unique or weakened', async () => {
    const nonUniqueCollection = {
      indexes: vi.fn().mockResolvedValueOnce([
        { name: '_id_', key: { _id: 1 } },
        { name: 'faqId_1_identifier_1', key: { faqId: 1, identifier: 1 }, unique: false },
      ]),
      createIndex: vi.fn(),
    };

    await expect(ensureSupportIndexes(nonUniqueCollection as never)).rejects.toThrow(
      /does not satisfy the required unique constraint/i,
    );
    expect(nonUniqueCollection.createIndex).not.toHaveBeenCalled();

    const sparseCollection = {
      indexes: vi.fn().mockResolvedValueOnce([
        { name: '_id_', key: { _id: 1 } },
        {
          name: 'faqId_1_identifier_1',
          key: { faqId: 1, identifier: 1 },
          unique: true,
          sparse: true,
        },
      ]),
      createIndex: vi.fn(),
    };

    await expect(ensureSupportIndexes(sparseCollection as never)).rejects.toThrow(
      /does not satisfy the required unique constraint/i,
    );
    expect(sparseCollection.createIndex).not.toHaveBeenCalled();
  });

  it('propagates duplicate-key errors during unique index creation', async () => {
    const duplicateKeyError = Object.assign(new Error('E11000 duplicate key error collection'), {
      code: 11000,
    });
    const mockCollection = {
      indexes: vi.fn().mockResolvedValueOnce([{ name: '_id_', key: { _id: 1 } }]),
      createIndex: vi.fn().mockRejectedValueOnce(duplicateKeyError),
    };

    await expect(ensureSupportIndexes(mockCollection as never)).rejects.toMatchObject({
      code: 11000,
    });
  });

  it('propagates unrelated MongoDB errors', async () => {
    const failingCollection = {
      indexes: vi.fn().mockRejectedValueOnce(new Error('MongoNetworkError: connection closed')),
      createIndex: vi.fn(),
    };

    await expect(ensureSupportIndexes(failingCollection as never)).rejects.toThrow(
      'MongoNetworkError: connection closed',
    );
  });
});
