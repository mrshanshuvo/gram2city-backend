import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { ObjectId } from 'mongodb';

vi.mock('firebase-admin', () => ({
  default: {
    auth: vi.fn().mockReturnValue({
      verifyIdToken: vi.fn(),
    }),
  },
}));

vi.mock('../../../src/db/db', () => ({
  usersCollection: {
    findOne: vi.fn(),
  },
}));

vi.mock('../../../src/utils/upload', () => ({
  uploadToCloudinary: vi.fn(),
}));

vi.mock('../../../src/modules/support/support.service', () => ({
  SupportService: {
    getFAQs: vi.fn(),
    voteFAQHelpful: vi.fn(),
    getFAQCategories: vi.fn(),
    getAllFAQsAdmin: vi.fn(),
    createFAQ: vi.fn(),
    updateFAQ: vi.fn(),
    deleteFAQ: vi.fn(),
    getRiderReviews: vi.fn(),
    submitReview: vi.fn(),
    submitFeedback: vi.fn(),
    submitContactMessage: vi.fn(),
    getAllFeedback: vi.fn(),
    getUnreadNotifications: vi.fn(),
    markNotificationRead: vi.fn(),
    markAllNotificationsRead: vi.fn(),
    getChatHistory: vi.fn(),
    getUserConversations: vi.fn(),
  },
}));

import admin from 'firebase-admin';
import { usersCollection } from '../../../src/db/db';
import { uploadToCloudinary } from '../../../src/utils/upload';
import { SupportService } from '../../../src/modules/support/support.service';
import { generateJWT } from '../../../src/utils/jwt';
import {
  feedbackSchema,
  reviewSchema,
  createFaqSchema,
  updateFaqSchema,
  contactMessageSchema,
} from '../../../src/modules/support/support.schema';
import {
  getFAQs,
  voteFAQHelpful,
  getFAQCategories,
  getAllFAQsAdmin,
  createFAQ,
  updateFAQ,
  deleteFAQ,
  getRiderReviews,
  submitReview,
  submitFeedback,
  submitContactMessage,
  getAllFeedback,
  getUnreadNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  getChatHistory,
  getUserConversations,
  uploadChatImage,
} from '../../../src/modules/support/support.controller';

const createMockRes = () => {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
};

describe('SupportController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Zod schemas', () => {
    it('feedbackSchema validates rating 1..5, comment >= 5, and enum category', () => {
      expect(
        feedbackSchema.safeParse({
          body: { rating: 5, comment: 'Very helpful', category: 'service' },
        }).success,
      ).toBe(true);
      expect(
        feedbackSchema.safeParse({
          body: { rating: 6, comment: 'Bad', category: 'invalid' },
        }).success,
      ).toBe(false);
    });

    it('reviewSchema validates rider_email and rating 1..5', () => {
      expect(
        reviewSchema.safeParse({
          body: { rider_email: 'rider@gram2city.com', rating: 4 },
        }).success,
      ).toBe(true);
      expect(
        reviewSchema.safeParse({
          body: { rider_email: 'not-an-email', rating: 0 },
        }).success,
      ).toBe(false);
    });

    it('createFaqSchema, updateFaqSchema, and contactMessageSchema enforce strict allowlists', () => {
      expect(
        createFaqSchema.safeParse({
          body: { question: 'How to track?', answer: 'Use tracking ID.' },
        }).success,
      ).toBe(true);
      expect(
        createFaqSchema.safeParse({
          body: { question: 'How?', answer: 'Yes.', helpfulCount: 999 },
        }).success,
      ).toBe(false);

      expect(updateFaqSchema.safeParse({ body: { answer: 'Updated answer' } }).success).toBe(true);
      expect(updateFaqSchema.safeParse({ body: {} }).success).toBe(false);
      expect(
        updateFaqSchema.safeParse({ body: { _id: 'evil', answer: 'Updated' } }).success,
      ).toBe(false);

      expect(
        contactMessageSchema.safeParse({
          body: { name: 'Ali', email: 'ali@example.com', message: 'Need parcel help' },
        }).success,
      ).toBe(true);
      expect(
        contactMessageSchema.safeParse({
          body: { name: 'A', email: 'bad', message: 'Hi' },
        }).success,
      ).toBe(false);
    });
  });

  describe('FAQs handlers', () => {
    it('getFAQs returns paginated FAQs and 500 on error', async () => {
      vi.mocked(SupportService.getFAQs).mockResolvedValueOnce({
        faqs: [{ question: 'Q1' }] as never,
        total: 25,
      });
      const res = createMockRes();

      await getFAQs(
        { query: { page: '2', limit: '10', category: 'General', sortBy: 'helpful' } } as unknown as Request,
        res,
      );

      expect(SupportService.getFAQs).toHaveBeenCalledWith(2, 10, 'General', 'helpful');
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        data: [{ question: 'Q1' }],
        pagination: { total: 25, page: 2, limit: 10, totalPages: 3 },
      });

      vi.mocked(SupportService.getFAQs).mockRejectedValueOnce(new Error('DB err'));
      const resErr = createMockRes();
      await getFAQs({ query: {} } as unknown as Request, resErr);
      expect(resErr.status).toHaveBeenCalledWith(500);
    });

    it('voteFAQHelpful uses custom JWT email without calling Firebase Admin, falls back to Firebase ID token, and falls back to IP for invalid/missing tokens', async () => {
      const customJwt = generateJWT({ email: 'jwt-voter@gram2city.com', role: 'user' });
      vi.mocked(SupportService.voteFAQHelpful).mockResolvedValueOnce({
        success: true,
        message: 'Thank you for your feedback!',
      });
      const resJwt = createMockRes();
      await voteFAQHelpful(
        {
          params: { id: 'faq-1' },
          ip: '10.0.0.10',
          headers: { authorization: `Bearer ${customJwt}` },
        } as unknown as Request,
        resJwt,
      );
      expect(SupportService.voteFAQHelpful).toHaveBeenCalledWith('faq-1', 'jwt-voter@gram2city.com');
      expect(admin.auth().verifyIdToken).not.toHaveBeenCalled();
      expect(resJwt.send).toHaveBeenCalledWith({
        success: true,
        message: 'Thank you for your feedback!',
      });

      vi.mocked(admin.auth().verifyIdToken).mockResolvedValueOnce({
        email: 'voter@gram2city.com',
      } as never);
      vi.mocked(SupportService.voteFAQHelpful).mockResolvedValueOnce({
        success: true,
        message: 'Thank you for your feedback!',
      });
      const resAuth = createMockRes();
      await voteFAQHelpful(
        {
          params: { id: 'faq-1' },
          ip: '10.0.0.1',
          headers: { authorization: 'Bearer valid-fb-token' },
        } as unknown as Request,
        resAuth,
      );
      expect(SupportService.voteFAQHelpful).toHaveBeenCalledWith('faq-1', 'voter@gram2city.com');
      expect(resAuth.send).toHaveBeenCalledWith({
        success: true,
        message: 'Thank you for your feedback!',
      });

      vi.mocked(admin.auth().verifyIdToken).mockRejectedValueOnce(new Error('bad token'));
      vi.mocked(SupportService.voteFAQHelpful).mockResolvedValueOnce({
        success: false,
        statusCode: 409,
        message: 'You have already voted for this question.',
      });
      const resDup = createMockRes();
      await voteFAQHelpful(
        {
          params: { id: 'faq-1' },
          ip: '10.0.0.2',
          headers: { authorization: 'Bearer invalid-token' },
        } as unknown as Request,
        resDup,
      );
      expect(SupportService.voteFAQHelpful).toHaveBeenCalledWith('faq-1', '10.0.0.2');
      expect(resDup.status).toHaveBeenCalledWith(409);

      vi.mocked(SupportService.voteFAQHelpful).mockResolvedValueOnce({
        success: true,
        message: 'Thank you for your feedback!',
      });
      const resAnon = createMockRes();
      await voteFAQHelpful(
        {
          params: { id: 'faq-1' },
          ip: '10.0.0.3',
          headers: {},
        } as unknown as Request,
        resAnon,
      );
      expect(SupportService.voteFAQHelpful).toHaveBeenCalledWith('faq-1', '10.0.0.3');

      vi.mocked(SupportService.voteFAQHelpful).mockRejectedValueOnce(new Error('DB fail'));
      const res500 = createMockRes();
      await voteFAQHelpful(
        { params: { id: 'faq-1' }, headers: {} } as unknown as Request,
        res500,
      );
      expect(res500.status).toHaveBeenCalledWith(500);
    });

    it('getFAQCategories and getAllFAQsAdmin return data and 500 on error', async () => {
      vi.mocked(SupportService.getFAQCategories).mockResolvedValueOnce(['General']);
      const resCat = createMockRes();
      await getFAQCategories({} as Request, resCat);
      expect(resCat.send).toHaveBeenCalledWith({ success: true, data: ['General'] });

      vi.mocked(SupportService.getFAQCategories).mockRejectedValueOnce(new Error('fail'));
      const resCatErr = createMockRes();
      await getFAQCategories({} as Request, resCatErr);
      expect(resCatErr.status).toHaveBeenCalledWith(500);

      vi.mocked(SupportService.getAllFAQsAdmin).mockResolvedValueOnce([] as never);
      const resAdm = createMockRes();
      await getAllFAQsAdmin({} as Request, resAdm);
      expect(resAdm.send).toHaveBeenCalledWith({ success: true, data: [] });

      vi.mocked(SupportService.getAllFAQsAdmin).mockRejectedValueOnce(new Error('fail'));
      const resAdmErr = createMockRes();
      await getAllFAQsAdmin({} as Request, resAdmErr);
      expect(resAdmErr.status).toHaveBeenCalledWith(500);
    });

    it('createFAQ returns 201 and 500 on error', async () => {
      const id = new ObjectId();
      vi.mocked(SupportService.createFAQ).mockResolvedValueOnce({ _id: id } as never);
      const res = createMockRes();

      await createFAQ(
        { body: { question: 'Q', answer: 'A', order: '2', category: 'Billing' } } as Request,
        res,
      );

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.send).toHaveBeenCalledWith({
        success: true,
        data: expect.objectContaining({
          _id: id,
          question: 'Q',
          answer: 'A',
          order: 2,
          category: 'Billing',
        }),
      });

      vi.mocked(SupportService.createFAQ).mockRejectedValueOnce(new Error('fail'));
      const resErr = createMockRes();
      await createFAQ({ body: {} } as Request, resErr);
      expect(resErr.status).toHaveBeenCalledWith(500);
    });

    it('updateFAQ allowlists fields and handles 400, 404, 200, and 500', async () => {
      vi.mocked(SupportService.updateFAQ).mockResolvedValueOnce({
        success: false,
        statusCode: 400,
        message: 'Invalid FAQ ID',
        matchedCount: 0,
      });
      const res400 = createMockRes();
      await updateFAQ(
        {
          params: { id: 'bad-id' },
          body: { _id: 'evil', helpfulCount: 999, answer: 'Updated' },
        } as unknown as Request,
        res400,
      );
      expect(SupportService.updateFAQ).toHaveBeenCalledWith('bad-id', { answer: 'Updated' });
      expect(res400.status).toHaveBeenCalledWith(400);

      vi.mocked(SupportService.updateFAQ).mockResolvedValueOnce({
        success: true,
        matchedCount: 0,
      });
      const res404 = createMockRes();
      await updateFAQ(
        { params: { id: 'faq-1' }, body: { answer: 'Updated' } } as unknown as Request,
        res404,
      );
      expect(res404.status).toHaveBeenCalledWith(404);

      vi.mocked(SupportService.updateFAQ).mockResolvedValueOnce({
        success: true,
        matchedCount: 1,
      });
      const resOk = createMockRes();
      await updateFAQ(
        { params: { id: 'faq-1' }, body: { answer: 'Updated' } } as unknown as Request,
        resOk,
      );
      expect(resOk.send).toHaveBeenCalledWith({ success: true, message: 'FAQ updated successfully' });

      vi.mocked(SupportService.updateFAQ).mockRejectedValueOnce(new Error('fail'));
      const res500 = createMockRes();
      await updateFAQ(
        { params: { id: 'faq-1' }, body: {} } as unknown as Request,
        res500,
      );
      expect(res500.status).toHaveBeenCalledWith(500);
    });

    it('deleteFAQ handles 400, 404, 200, and 500', async () => {
      vi.mocked(SupportService.deleteFAQ).mockResolvedValueOnce({
        success: false,
        statusCode: 400,
        message: 'Invalid FAQ ID',
        deletedCount: 0,
      });
      const res400 = createMockRes();
      await deleteFAQ({ params: { id: 'bad-id' } } as unknown as Request, res400);
      expect(res400.status).toHaveBeenCalledWith(400);

      vi.mocked(SupportService.deleteFAQ).mockResolvedValueOnce({
        success: true,
        deletedCount: 0,
      });
      const res404 = createMockRes();
      await deleteFAQ({ params: { id: 'faq-1' } } as unknown as Request, res404);
      expect(res404.status).toHaveBeenCalledWith(404);

      vi.mocked(SupportService.deleteFAQ).mockResolvedValueOnce({
        success: true,
        deletedCount: 1,
      });
      const resOk = createMockRes();
      await deleteFAQ({ params: { id: 'faq-1' } } as unknown as Request, resOk);
      expect(resOk.send).toHaveBeenCalledWith({ success: true, message: 'FAQ deleted successfully' });

      vi.mocked(SupportService.deleteFAQ).mockRejectedValueOnce(new Error('fail'));
      const res500 = createMockRes();
      await deleteFAQ({ params: { id: 'faq-1' } } as unknown as Request, res500);
      expect(res500.status).toHaveBeenCalledWith(500);
    });
  });

  describe('Reviews & Feedback handlers', () => {
    it('getRiderReviews and submitReview handle success and 500', async () => {
      vi.mocked(SupportService.getRiderReviews).mockResolvedValueOnce([{ rating: 5 }] as never);
      const resGet = createMockRes();
      await getRiderReviews(
        { params: { email: 'rider@gram2city.com' } } as unknown as Request,
        resGet,
      );
      expect(resGet.send).toHaveBeenCalledWith([{ rating: 5 }]);

      vi.mocked(SupportService.getRiderReviews).mockRejectedValueOnce(new Error('fail'));
      const resGetErr = createMockRes();
      await getRiderReviews(
        { params: { email: 'rider@gram2city.com' } } as unknown as Request,
        resGetErr,
      );
      expect(resGetErr.status).toHaveBeenCalledWith(500);

      const resNoAuth = createMockRes();
      await submitReview(
        { body: { rider_email: 'r@gram2city.com', rating: 5 } } as Request,
        resNoAuth,
      );
      expect(resNoAuth.status).toHaveBeenCalledWith(401);
      expect(SupportService.submitReview).not.toHaveBeenCalled();

      vi.mocked(SupportService.submitReview).mockResolvedValueOnce({
        success: false,
        statusCode: 403,
        message: 'You can only review a rider who delivered your parcel.',
      });
      const res403 = createMockRes();
      await submitReview(
        {
          user: { email: 'realuser@gram2city.com' },
          body: { rider_email: 'r@gram2city.com', rating: 5 },
        } as unknown as Request,
        res403,
      );
      expect(res403.status).toHaveBeenCalledWith(403);

      vi.mocked(SupportService.submitReview).mockResolvedValueOnce({
        success: true,
        data: { _id: 'rev-1' } as never,
      });
      const resSub = createMockRes();
      await submitReview(
        {
          user: { email: 'realuser@gram2city.com' },
          body: {
            rider_email: 'r@gram2city.com',
            parcel_id: '507f1f77bcf86cd799439011',
            rating: 5,
            user_email: 'spoofed@gram2city.com',
            extraField: 'ignored',
          },
        } as unknown as Request,
        resSub,
      );
      expect(SupportService.submitReview).toHaveBeenLastCalledWith(
        expect.objectContaining({
          rider_email: 'r@gram2city.com',
          parcelId: '507f1f77bcf86cd799439011',
          rating: 5,
          user_email: 'realuser@gram2city.com',
        }),
      );
      expect(
        (vi.mocked(SupportService.submitReview).mock.calls[1][0] as Record<string, unknown>)
          .extraField,
      ).toBeUndefined();
      expect(resSub.send).toHaveBeenCalledWith({ success: true, data: { _id: 'rev-1' } });

      vi.mocked(SupportService.submitReview).mockRejectedValueOnce(new Error('fail'));
      const resSubErr = createMockRes();
      await submitReview(
        { user: { email: 'realuser@gram2city.com' }, body: {} } as Request,
        resSubErr,
      );
      expect(resSubErr.status).toHaveBeenCalledWith(500);
    });

    it('submitFeedback, submitContactMessage, and getAllFeedback handle validation, 201, and 500', async () => {
      const fbId = new ObjectId();
      vi.mocked(SupportService.submitFeedback).mockResolvedValueOnce({ _id: fbId } as never);
      const resFb = createMockRes();
      await submitFeedback(
        { user: { email: 'u@gram2city.com' }, body: { rating: 5, comment: 'Nice' } } as Request,
        resFb,
      );
      expect(resFb.status).toHaveBeenCalledWith(201);
      expect(resFb.send).toHaveBeenCalledWith({ success: true, insertedId: fbId });

      vi.mocked(SupportService.submitFeedback).mockRejectedValueOnce(new Error('fail'));
      const resFbErr = createMockRes();
      await submitFeedback({ user: { email: 'u@gram2city.com' }, body: {} } as Request, resFbErr);
      expect(resFbErr.status).toHaveBeenCalledWith(500);

      const resBadContact = createMockRes();
      await submitContactMessage({ body: { name: 'A', email: '' } } as Request, resBadContact);
      expect(resBadContact.status).toHaveBeenCalledWith(400);
      expect(SupportService.submitContactMessage).not.toHaveBeenCalled();

      vi.mocked(SupportService.submitContactMessage).mockResolvedValueOnce({
        insertedId: 'c-1',
      } as never);
      const resContact = createMockRes();
      await submitContactMessage(
        { body: { name: 'A', email: 'a@b.com', subject: 'Hi', message: 'Hello' } } as Request,
        resContact,
      );
      expect(resContact.status).toHaveBeenCalledWith(201);
      expect(resContact.send).toHaveBeenCalledWith({ success: true, insertedId: 'c-1' });

      vi.mocked(SupportService.submitContactMessage).mockRejectedValueOnce(new Error('fail'));
      const resContactErr = createMockRes();
      await submitContactMessage(
        { body: { name: 'A', email: 'a@b.com', message: 'Hello' } } as Request,
        resContactErr,
      );
      expect(resContactErr.status).toHaveBeenCalledWith(500);

      vi.mocked(SupportService.getAllFeedback).mockResolvedValueOnce([] as never);
      const resAll = createMockRes();
      await getAllFeedback({} as Request, resAll);
      expect(resAll.send).toHaveBeenCalledWith({ success: true, data: [] });

      vi.mocked(SupportService.getAllFeedback).mockRejectedValueOnce(new Error('fail'));
      const resAllErr = createMockRes();
      await getAllFeedback({} as Request, resAllErr);
      expect(resAllErr.status).toHaveBeenCalledWith(500);
    });
  });

  describe('Notifications & Chat handlers', () => {
    it('getUnreadNotifications enforces email ownership (403) and handles 200/500', async () => {
      const res403 = createMockRes();
      await getUnreadNotifications(
        { params: { email: 'victim@gram2city.com' }, user: { email: 'attacker@gram2city.com' } } as unknown as Request,
        res403,
      );
      expect(res403.status).toHaveBeenCalledWith(403);
      expect(SupportService.getUnreadNotifications).not.toHaveBeenCalled();

      vi.mocked(SupportService.getUnreadNotifications).mockResolvedValueOnce([{ message: 'Hi' }] as never);
      const res200 = createMockRes();
      await getUnreadNotifications(
        { params: { email: 'u@gram2city.com' }, user: { email: 'u@gram2city.com' } } as unknown as Request,
        res200,
      );
      expect(res200.send).toHaveBeenCalledWith([{ message: 'Hi' }]);

      vi.mocked(SupportService.getUnreadNotifications).mockRejectedValueOnce(new Error('fail'));
      const res500 = createMockRes();
      await getUnreadNotifications(
        { params: { email: 'u@gram2city.com' }, user: { email: 'u@gram2city.com' } } as unknown as Request,
        res500,
      );
      expect(res500.status).toHaveBeenCalledWith(500);
    });

    it('markNotificationRead enforces auth, ownership (404), ID validation (400), and handles 200/500', async () => {
      const resNoAuth = createMockRes();
      await markNotificationRead({ params: { id: 'n-1' } } as unknown as Request, resNoAuth);
      expect(resNoAuth.status).toHaveBeenCalledWith(401);

      vi.mocked(SupportService.markNotificationRead).mockResolvedValueOnce({
        success: false,
        statusCode: 400,
        message: 'Invalid notification ID',
      });
      const res400 = createMockRes();
      await markNotificationRead(
        { params: { id: 'bad-id' }, user: { email: 'u@gram2city.com' } } as unknown as Request,
        res400,
      );
      expect(res400.status).toHaveBeenCalledWith(400);

      vi.mocked(SupportService.markNotificationRead).mockResolvedValueOnce({
        success: false,
        statusCode: 404,
        message: 'Notification not found',
      });
      const res404 = createMockRes();
      await markNotificationRead(
        { params: { id: new ObjectId().toString() }, user: { email: 'intruder@gram2city.com' } } as unknown as Request,
        res404,
      );
      expect(res404.status).toHaveBeenCalledWith(404);

      vi.mocked(SupportService.markNotificationRead).mockResolvedValueOnce({
        success: true,
        modifiedCount: 1,
      });
      const resOne = createMockRes();
      await markNotificationRead(
        { params: { id: 'n-1' }, user: { email: 'u@gram2city.com' } } as unknown as Request,
        resOne,
      );
      expect(SupportService.markNotificationRead).toHaveBeenLastCalledWith('n-1', 'u@gram2city.com');
      expect(resOne.send).toHaveBeenCalledWith({ success: true, modifiedCount: 1 });

      vi.mocked(SupportService.markNotificationRead).mockRejectedValueOnce(new Error('fail'));
      const resOneErr = createMockRes();
      await markNotificationRead(
        { params: { id: 'n-1' }, user: { email: 'u@gram2city.com' } } as unknown as Request,
        resOneErr,
      );
      expect(resOneErr.status).toHaveBeenCalledWith(500);

      const resAll403 = createMockRes();
      await markAllNotificationsRead(
        { params: { email: 'victim@gram2city.com' }, user: { email: 'other@gram2city.com' } } as unknown as Request,
        resAll403,
      );
      expect(resAll403.status).toHaveBeenCalledWith(403);

      vi.mocked(SupportService.markAllNotificationsRead).mockResolvedValueOnce({
        modifiedCount: 2,
      } as never);
      const resAll200 = createMockRes();
      await markAllNotificationsRead(
        { params: { email: 'u@gram2city.com' }, user: { email: 'u@gram2city.com' } } as unknown as Request,
        resAll200,
      );
      expect(resAll200.send).toHaveBeenCalledWith({ modifiedCount: 2 });

      vi.mocked(SupportService.markAllNotificationsRead).mockRejectedValueOnce(new Error('fail'));
      const resAll500 = createMockRes();
      await markAllNotificationsRead(
        { params: { email: 'u@gram2city.com' }, user: { email: 'u@gram2city.com' } } as unknown as Request,
        resAll500,
      );
      expect(resAll500.status).toHaveBeenCalledWith(500);
    });

    it('getChatHistory rejects malformed IDs (400), substring collisions (403), and non-participants (403), while allowing exact participants and admins', async () => {
      const resNoAuth = createMockRes();
      await getChatHistory(
        { params: { conversationId: 'u@gram2city.com_admin@gram2city.com' } } as unknown as Request,
        resNoAuth,
      );
      expect(resNoAuth.status).toHaveBeenCalledWith(401);

      for (const badId of ['', 'not-a-conv', 'a@b.com_', 'a@b.com_c@d.com_e@f.com']) {
        const resBad = createMockRes();
        await getChatHistory(
          { params: { conversationId: badId }, user: { email: 'u@gram2city.com' } } as unknown as Request,
          resBad,
        );
        expect(resBad.status).toHaveBeenCalledWith(400);
      }

      // Substring collision attack: 'a@b.com' is a substring of 'victim_a@b.com', but not an exact participant
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'user' } as never);
      const resSubstring = createMockRes();
      await getChatHistory(
        {
          params: { conversationId: 'victim_a@b.com_admin@gram2city.com' },
          user: { email: 'a@b.com' },
        } as unknown as Request,
        resSubstring,
      );
      expect(resSubstring.status).toHaveBeenCalledWith(403);
      expect(SupportService.getChatHistory).not.toHaveBeenCalled();

      vi.mocked(SupportService.getChatHistory).mockResolvedValueOnce([{ message: 'hi' }] as never);
      const resPart = createMockRes();
      await getChatHistory(
        {
          params: { conversationId: 'john_doe@gmail.com_admin@gram2city.com' },
          user: { email: 'john_doe@gmail.com' },
        } as unknown as Request,
        resPart,
      );
      expect(resPart.send).toHaveBeenCalledWith({ success: true, data: [{ message: 'hi' }] });

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'user' } as never);
      const res403 = createMockRes();
      await getChatHistory(
        {
          params: { conversationId: 'victim@gram2city.com_admin@gram2city.com' },
          user: { email: 'intruder@gram2city.com' },
        } as unknown as Request,
        res403,
      );
      expect(res403.status).toHaveBeenCalledWith(403);

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'superAdmin' } as never);
      vi.mocked(SupportService.getChatHistory).mockResolvedValueOnce([] as never);
      const resAdmin = createMockRes();
      await getChatHistory(
        {
          params: { conversationId: 'victim@gram2city.com_admin@gram2city.com' },
          user: { email: 'super@gram2city.com' },
        } as unknown as Request,
        resAdmin,
      );
      expect(resAdmin.send).toHaveBeenCalledWith({ success: true, data: [] });

      vi.mocked(SupportService.getChatHistory).mockRejectedValueOnce(new Error('fail'));
      const res500 = createMockRes();
      await getChatHistory(
        {
          params: { conversationId: 'u@gram2city.com_admin@gram2city.com' },
          user: { email: 'u@gram2city.com' },
        } as unknown as Request,
        res500,
      );
      expect(res500.status).toHaveBeenCalledWith(500);
    });

    it('getUserConversations queries userEmail for regular users, admin@gram2city.com for admins, and handles 500', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'user' } as never);
      vi.mocked(SupportService.getUserConversations).mockResolvedValueOnce([]);
      const resUser = createMockRes();
      await getUserConversations({ user: { email: 'u@gram2city.com' } } as Request, resUser);
      expect(SupportService.getUserConversations).toHaveBeenCalledWith('u@gram2city.com');
      expect(resUser.send).toHaveBeenCalledWith({ success: true, data: [] });

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'admin' } as never);
      vi.mocked(SupportService.getUserConversations).mockResolvedValueOnce([]);
      const resAdmin = createMockRes();
      await getUserConversations({ user: { email: 'staff@gram2city.com' } } as Request, resAdmin);
      expect(SupportService.getUserConversations).toHaveBeenCalledWith('admin@gram2city.com');

      vi.mocked(usersCollection.findOne).mockRejectedValueOnce(new Error('DB fail'));
      const res500 = createMockRes();
      await getUserConversations({ user: { email: 'u@gram2city.com' } } as Request, res500);
      expect(res500.status).toHaveBeenCalledWith(500);
    });

    it('uploadChatImage rejects missing file (400), uploads to Cloudinary (200), and handles 500', async () => {
      const res400 = createMockRes();
      await uploadChatImage({} as Request, res400);
      expect(res400.status).toHaveBeenCalledWith(400);

      vi.mocked(uploadToCloudinary).mockResolvedValueOnce('https://cdn.example.com/chat.png');
      const mockFile = { buffer: Buffer.from('img') } as Express.Multer.File;
      const res200 = createMockRes();
      await uploadChatImage({ file: mockFile } as Request, res200);
      expect(uploadToCloudinary).toHaveBeenCalledWith(mockFile, 'gram2city/chat');
      expect(res200.send).toHaveBeenCalledWith({
        success: true,
        url: 'https://cdn.example.com/chat.png',
      });

      vi.mocked(uploadToCloudinary).mockRejectedValueOnce(new Error('Cloudinary fail'));
      const res500 = createMockRes();
      await uploadChatImage({ file: mockFile } as Request, res500);
      expect(res500.status).toHaveBeenCalledWith(500);
    });
  });
});
