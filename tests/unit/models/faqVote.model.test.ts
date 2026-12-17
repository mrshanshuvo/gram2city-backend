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
  it('declares unique compound index on { faqId: 1, identifier: 1 }', () => {
    const indexes = FAQVoteModel.schema.indexes();

    expect(indexes).toEqual(
      expect.arrayContaining([
        [
          { faqId: 1, identifier: 1 },
          expect.objectContaining({
            name: 'uniq_faq_vote_identifier',
            unique: true,
          }),
        ],
      ]),
    );
  });

  it('ensureSupportIndexes creates unique faq_votes index and propagates failures', async () => {
    const mockCollection = {
      createIndex: vi.fn().mockResolvedValueOnce('ok'),
    };

    await ensureSupportIndexes(mockCollection as never);

    expect(mockCollection.createIndex).toHaveBeenCalledWith(
      { faqId: 1, identifier: 1 },
      { name: 'uniq_faq_vote_identifier', unique: true },
    );

    const failingCollection = {
      createIndex: vi.fn().mockRejectedValueOnce(new Error('FAQVote index build failed')),
    };

    await expect(ensureSupportIndexes(failingCollection as never)).rejects.toThrow(
      'FAQVote index build failed',
    );
  });
});
