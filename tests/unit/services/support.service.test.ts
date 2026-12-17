import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';

const mockSession = {
  withTransaction: vi.fn(async (fn: () => Promise<void>) => fn()),
  endSession: vi.fn().mockResolvedValue(undefined),
};

vi.mock('mongoose', () => ({
  default: {
    startSession: vi.fn(async () => mockSession),
  },
}));

vi.mock('../../../src/db/models', () => ({
  FAQModel: {
    find: vi.fn(),
    findOne: vi.fn(),
    countDocuments: vi.fn(),
    updateOne: vi.fn(),
    distinct: vi.fn(),
    create: vi.fn(),
    deleteOne: vi.fn(),
  },
  FAQVoteModel: {
    findOne: vi.fn(),
    create: vi.fn(),
    deleteOne: vi.fn(),
  },
  ReviewModel: {
    find: vi.fn(),
    create: vi.fn(),
  },
  FeedbackModel: {
    create: vi.fn(),
    find: vi.fn(),
  },
  NotificationModel: {
    find: vi.fn(),
    updateOne: vi.fn(),
    updateMany: vi.fn(),
  },
  MessageModel: {
    find: vi.fn(),
    aggregate: vi.fn(),
  },
  ParcelModel: {
    findOne: vi.fn(),
  },
}));

import { SupportService } from '../../../src/modules/support/support.service';
import {
  FAQModel,
  FAQVoteModel,
  ReviewModel,
  FeedbackModel,
  NotificationModel,
  MessageModel,
  ParcelModel,
} from '../../../src/db/models';

const createFindChain = (result: unknown) => {
  const chain = {
    sort: vi.fn().mockReturnThis(),
    skip: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValueOnce(result),
  };
  return chain;
};

describe('SupportService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('FAQs', () => {
    it('getFAQs applies active filter, category filter, order sort, pagination, and returns total', async () => {
      const mockFaqs = [{ question: 'Q1', answer: 'A1' }];
      const chain = createFindChain(mockFaqs);
      vi.mocked(FAQModel.find).mockReturnValueOnce(chain as never);
      vi.mocked(FAQModel.countDocuments).mockResolvedValueOnce(12 as never);

      const res = await SupportService.getFAQs(2, 5, 'Delivery', 'order');

      expect(FAQModel.find).toHaveBeenCalledWith({ isActive: true, category: 'Delivery' });
      expect(chain.sort).toHaveBeenCalledWith({ order: 1, createdAt: -1 });
      expect(chain.skip).toHaveBeenCalledWith(5);
      expect(chain.limit).toHaveBeenCalledWith(5);
      expect(FAQModel.countDocuments).toHaveBeenCalledWith({
        isActive: true,
        category: 'Delivery',
      });
      expect(res).toEqual({ faqs: mockFaqs, total: 12 });
    });

    it('getFAQs sorts by helpfulCount descending when sortBy is helpful', async () => {
      const chain = createFindChain([]);
      vi.mocked(FAQModel.find).mockReturnValueOnce(chain as never);
      vi.mocked(FAQModel.countDocuments).mockResolvedValueOnce(0 as never);

      await SupportService.getFAQs(1, 10, undefined, 'helpful');

      expect(FAQModel.find).toHaveBeenCalledWith({ isActive: true });
      expect(chain.sort).toHaveBeenCalledWith({ helpfulCount: -1 });
    });

    it('voteFAQHelpful rejects invalid FAQ ID with 400 without DB calls', async () => {
      const res = await SupportService.voteFAQHelpful('not-an-objectid', '127.0.0.1');

      expect(res).toEqual({ success: false, statusCode: 400, message: 'Invalid FAQ ID' });
      expect(FAQModel.findOne).not.toHaveBeenCalled();
      expect(FAQVoteModel.create).not.toHaveBeenCalled();
    });

    it('voteFAQHelpful returns 404 for nonexistent FAQ inside transaction without creating an orphan vote', async () => {
      const faqId = new ObjectId().toString();
      vi.mocked(FAQModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce(null),
        }),
      } as never);

      const res = await SupportService.voteFAQHelpful(faqId, 'user@gram2city.com');

      expect(res).toEqual({ success: false, statusCode: 404, message: 'FAQ not found' });
      expect(mockSession.withTransaction).toHaveBeenCalledTimes(1);
      expect(FAQVoteModel.create).not.toHaveBeenCalled();
      expect(FAQModel.updateOne).not.toHaveBeenCalled();
      expect(mockSession.endSession).toHaveBeenCalledTimes(1);
    });

    it('voteFAQHelpful rejects duplicate vote by same identifier with 409 without incrementing count', async () => {
      const faqId = new ObjectId().toString();
      vi.mocked(FAQModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({ _id: new ObjectId(faqId) }),
        }),
      } as never);
      vi.mocked(FAQVoteModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({ _id: new ObjectId(), identifier: '127.0.0.1' }),
        }),
      } as never);

      const res = await SupportService.voteFAQHelpful(faqId, '127.0.0.1');

      expect(res).toEqual({
        success: false,
        statusCode: 409,
        message: 'You have already voted for this question.',
      });
      expect(FAQVoteModel.create).not.toHaveBeenCalled();
      expect(FAQModel.updateOne).not.toHaveBeenCalled();
      expect(mockSession.endSession).toHaveBeenCalledTimes(1);
    });

    it('voteFAQHelpful handles duplicate-key (11000) concurrent vote inside transaction as 409', async () => {
      const faqId = new ObjectId().toString();
      vi.mocked(FAQModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({ _id: new ObjectId(faqId) }),
        }),
      } as never);
      vi.mocked(FAQVoteModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce(null),
        }),
      } as never);
      vi.mocked(FAQVoteModel.create).mockRejectedValueOnce({ code: 11000 });

      const res = await SupportService.voteFAQHelpful(faqId, 'user@gram2city.com');

      expect(res).toEqual({
        success: false,
        statusCode: 409,
        message: 'You have already voted for this question.',
      });
      expect(FAQModel.updateOne).not.toHaveBeenCalled();
      expect(mockSession.endSession).toHaveBeenCalledTimes(1);
    });

    it('voteFAQHelpful rolls back transaction and propagates error when counter update fails', async () => {
      const faqId = new ObjectId().toString();
      vi.mocked(FAQModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({ _id: new ObjectId(faqId) }),
        }),
      } as never);
      vi.mocked(FAQVoteModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce(null),
        }),
      } as never);
      vi.mocked(FAQVoteModel.create).mockResolvedValueOnce([{}] as never);
      vi.mocked(FAQModel.updateOne).mockRejectedValueOnce(new Error('Counter update failed'));

      await expect(SupportService.voteFAQHelpful(faqId, 'user@gram2city.com')).rejects.toThrow(
        'Counter update failed',
      );
      expect(mockSession.endSession).toHaveBeenCalledTimes(1);
    });

    it('voteFAQHelpful rolls back transaction when FAQ disappears before increment (matchedCount 0)', async () => {
      const faqId = new ObjectId().toString();
      vi.mocked(FAQModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({ _id: new ObjectId(faqId) }),
        }),
      } as never);
      vi.mocked(FAQVoteModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce(null),
        }),
      } as never);
      vi.mocked(FAQVoteModel.create).mockResolvedValueOnce([{}] as never);
      vi.mocked(FAQModel.updateOne).mockResolvedValueOnce({ matchedCount: 0 } as never);

      await expect(SupportService.voteFAQHelpful(faqId, 'user@gram2city.com')).rejects.toThrow(
        'FAQ not found during vote transaction',
      );
      expect(mockSession.endSession).toHaveBeenCalledTimes(1);
    });

    it('voteFAQHelpful records vote and increments helpfulCount exactly once inside transaction', async () => {
      const faqId = new ObjectId().toString();
      vi.mocked(FAQModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce({ _id: new ObjectId(faqId) }),
        }),
      } as never);
      vi.mocked(FAQVoteModel.findOne).mockReturnValueOnce({
        session: vi.fn().mockReturnValueOnce({
          lean: vi.fn().mockResolvedValueOnce(null),
        }),
      } as never);
      vi.mocked(FAQVoteModel.create).mockResolvedValueOnce([{}] as never);
      vi.mocked(FAQModel.updateOne).mockResolvedValueOnce({ matchedCount: 1 } as never);

      const res = await SupportService.voteFAQHelpful(faqId, '  User@Gram2City.com  ');

      expect(FAQVoteModel.create).toHaveBeenCalledTimes(1);
      expect(FAQVoteModel.create).toHaveBeenCalledWith(
        [
          {
            faqId: new ObjectId(faqId),
            identifier: 'user@gram2city.com',
            timestamp: expect.any(String),
          },
        ],
        { session: mockSession },
      );
      expect(FAQModel.updateOne).toHaveBeenCalledTimes(1);
      expect(FAQModel.updateOne).toHaveBeenCalledWith(
        { _id: new ObjectId(faqId) },
        { $inc: { helpfulCount: 1 } },
        { session: mockSession },
      );
      expect(mockSession.endSession).toHaveBeenCalledTimes(1);
      expect(res).toEqual({ success: true, message: 'Thank you for your feedback!' });
    });

    it('getFAQCategories returns distinct active categories', async () => {
      vi.mocked(FAQModel.distinct).mockResolvedValueOnce(['General', 'Pricing'] as never);

      const res = await SupportService.getFAQCategories();

      expect(FAQModel.distinct).toHaveBeenCalledWith('category', { isActive: true });
      expect(res).toEqual(['General', 'Pricing']);
    });

    it('getAllFAQsAdmin returns all FAQs sorted by order and createdAt', async () => {
      const chain = createFindChain([{ question: 'Admin Q' }]);
      vi.mocked(FAQModel.find).mockReturnValueOnce(chain as never);

      const res = await SupportService.getAllFAQsAdmin();

      expect(FAQModel.find).toHaveBeenCalledWith();
      expect(chain.sort).toHaveBeenCalledWith({ order: 1, createdAt: -1 });
      expect(res).toEqual([{ question: 'Admin Q' }]);
    });

    it('createFAQ, updateFAQ, and deleteFAQ validate ObjectId and delegate to FAQModel', async () => {
      const faqId = new ObjectId().toString();
      const faqPayload = {
        question: 'Q',
        answer: 'A',
        isActive: true,
        helpfulCount: 0,
        createdAt: '2026-12-03T00:00:00.000Z',
      };
      vi.mocked(FAQModel.create).mockResolvedValueOnce({ _id: faqId, ...faqPayload } as never);
      vi.mocked(FAQModel.updateOne).mockResolvedValueOnce({ matchedCount: 1 } as never);
      vi.mocked(FAQModel.deleteOne).mockResolvedValueOnce({ deletedCount: 1 } as never);

      await expect(SupportService.createFAQ(faqPayload)).resolves.toMatchObject({ _id: faqId });
      await expect(SupportService.updateFAQ('bad-id', { answer: 'B' })).resolves.toEqual({
        success: false,
        statusCode: 400,
        message: 'Invalid FAQ ID',
        matchedCount: 0,
      });
      await expect(SupportService.updateFAQ(faqId, { answer: 'B' })).resolves.toEqual({
        success: true,
        matchedCount: 1,
      });
      expect(FAQModel.updateOne).toHaveBeenCalledWith(
        { _id: new ObjectId(faqId) },
        { $set: { answer: 'B' } },
      );
      await expect(SupportService.deleteFAQ('bad-id')).resolves.toEqual({
        success: false,
        statusCode: 400,
        message: 'Invalid FAQ ID',
        deletedCount: 0,
      });
      await expect(SupportService.deleteFAQ(faqId)).resolves.toEqual({
        success: true,
        deletedCount: 1,
      });
      expect(FAQModel.deleteOne).toHaveBeenCalledWith({ _id: new ObjectId(faqId) });
    });
  });

  describe('Reviews & Feedback', () => {
    it('getRiderReviews and submitReview enforce delivered parcel eligibility', async () => {
      const chain = createFindChain([{ rider_email: 'rider@gram2city.com', rating: 5 }]);
      vi.mocked(ReviewModel.find).mockReturnValueOnce(chain as never);

      const reviews = await SupportService.getRiderReviews('rider@gram2city.com');
      expect(ReviewModel.find).toHaveBeenCalledWith({ rider_email: 'rider@gram2city.com' });
      expect(chain.sort).toHaveBeenCalledWith({ date: -1 });
      expect(reviews).toHaveLength(1);

      const invalidIdRes = await SupportService.submitReview({
        rider_email: 'rider@gram2city.com',
        user_email: 'u@gram2city.com',
        parcelId: 'bad-id',
        rating: 4,
      });
      expect(invalidIdRes).toEqual({ success: false, statusCode: 400, message: 'Invalid parcel ID' });

      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce(null),
      } as never);
      const ineligibleRes = await SupportService.submitReview({
        rider_email: 'rider@gram2city.com',
        user_email: 'u@gram2city.com',
        rating: 4,
      });
      expect(ineligibleRes).toEqual({
        success: false,
        statusCode: 403,
        message: 'You can only review a rider who delivered your parcel.',
      });
      expect(ReviewModel.create).not.toHaveBeenCalled();

      const parcelId = new ObjectId().toString();
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({
        lean: vi.fn().mockResolvedValueOnce({ _id: new ObjectId(parcelId), delivery_status: 'delivered' }),
      } as never);
      vi.mocked(ReviewModel.create).mockResolvedValueOnce({ _id: new ObjectId() } as never);

      const okRes = await SupportService.submitReview({
        rider_email: 'rider@gram2city.com',
        user_email: 'u@gram2city.com',
        parcelId,
        rating: 4,
      });
      expect(ParcelModel.findOne).toHaveBeenLastCalledWith({
        _id: new ObjectId(parcelId),
        created_by: 'u@gram2city.com',
        assigned_rider_email: 'rider@gram2city.com',
        delivery_status: 'delivered',
      });
      expect(okRes).toMatchObject({ success: true });
    });

    it('submitFeedback, submitContactMessage, and getAllFeedback work with FeedbackModel', async () => {
      vi.mocked(FeedbackModel.create).mockResolvedValue({ _id: new ObjectId() } as never);
      const chain = createFindChain([{ comment: 'Great' }]);
      vi.mocked(FeedbackModel.find).mockReturnValueOnce(chain as never);

      await SupportService.submitFeedback({
        userEmail: 'u@gram2city.com',
        userName: 'User',
        rating: 5,
        comment: 'Great service',
        category: 'service',
        timestamp: '2026-12-03T00:00:00.000Z',
      });
      expect(FeedbackModel.create).toHaveBeenCalledTimes(1);

      await SupportService.submitContactMessage({
        name: 'A',
        email: 'a@b.com',
        subject: 'Help',
        message: 'Need support',
      });
      expect(FeedbackModel.create).toHaveBeenLastCalledWith({
        name: 'A',
        email: 'a@b.com',
        subject: 'Help',
        message: 'Need support',
        type: 'contact_inquiry',
        timestamp: expect.any(String),
      });

      const all = await SupportService.getAllFeedback();
      expect(chain.sort).toHaveBeenCalledWith({ timestamp: -1 });
      expect(all).toEqual([{ comment: 'Great' }]);
    });
  });

  describe('Notifications & Messages', () => {
    it('getUnreadNotifications, markNotificationRead, and markAllNotificationsRead', async () => {
      const notifId = new ObjectId().toString();
      const chain = createFindChain([{ email: 'u@gram2city.com', isRead: false }]);
      vi.mocked(NotificationModel.find).mockReturnValueOnce(chain as never);
      vi.mocked(NotificationModel.updateMany).mockResolvedValueOnce({ modifiedCount: 3 } as never);

      const unread = await SupportService.getUnreadNotifications('u@gram2city.com');
      expect(NotificationModel.find).toHaveBeenCalledWith({
        email: 'u@gram2city.com',
        isRead: false,
      });
      expect(chain.sort).toHaveBeenCalledWith({ time: -1 });
      expect(unread).toHaveLength(1);

      await expect(SupportService.markNotificationRead('bad-id', 'u@gram2city.com')).resolves.toEqual({
        success: false,
        statusCode: 400,
        message: 'Invalid notification ID',
      });

      vi.mocked(NotificationModel.updateOne).mockResolvedValueOnce({
        matchedCount: 0,
        modifiedCount: 0,
      } as never);
      await expect(SupportService.markNotificationRead(notifId, 'other@gram2city.com')).resolves.toEqual({
        success: false,
        statusCode: 404,
        message: 'Notification not found',
      });

      vi.mocked(NotificationModel.updateOne).mockResolvedValueOnce({
        matchedCount: 1,
        modifiedCount: 1,
      } as never);
      await expect(SupportService.markNotificationRead(notifId, 'u@gram2city.com')).resolves.toEqual({
        success: true,
        modifiedCount: 1,
      });
      expect(NotificationModel.updateOne).toHaveBeenCalledWith(
        { _id: new ObjectId(notifId), email: 'u@gram2city.com' },
        { $set: { isRead: true } },
      );

      await SupportService.markAllNotificationsRead('u@gram2city.com');
      expect(NotificationModel.updateMany).toHaveBeenCalledWith(
        { email: 'u@gram2city.com', isRead: false },
        { $set: { isRead: true } },
      );
    });

    it('getChatHistory and getUserConversations query MessageModel', async () => {
      const chain = createFindChain([{ message: 'Hi' }]);
      vi.mocked(MessageModel.find).mockReturnValueOnce(chain as never);
      vi.mocked(MessageModel.aggregate).mockResolvedValueOnce([
        { _id: 'u@gram2city.com_admin@gram2city.com', unreadCount: 1 },
      ] as never);

      const history = await SupportService.getChatHistory('u@gram2city.com_admin@gram2city.com');
      expect(MessageModel.find).toHaveBeenCalledWith({
        conversationId: 'u@gram2city.com_admin@gram2city.com',
      });
      expect(chain.sort).toHaveBeenCalledWith({ timestamp: 1 });
      expect(history).toEqual([{ message: 'Hi' }]);

      const convs = await SupportService.getUserConversations('u@gram2city.com');
      expect(MessageModel.aggregate).toHaveBeenCalledWith(
        expect.arrayContaining([
          {
            $match: {
              $or: [{ senderEmail: 'u@gram2city.com' }, { receiverEmail: 'u@gram2city.com' }],
            },
          },
        ]),
      );
      expect(convs).toHaveLength(1);
    });
  });
});
