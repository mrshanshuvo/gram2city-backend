import mongoose from 'mongoose';
import { ObjectId } from 'mongodb';
import {
  FAQModel,
  FAQVoteModel,
  ReviewModel,
  FeedbackModel,
  NotificationModel,
  MessageModel,
  ParcelModel,
} from '../../db/models';
import { FAQ, Review, Feedback, Notification, ChatMessage } from './support.interface';

export class SupportService {
  // FAQs
  static async getFAQs(page: number, limit: number, category?: string, sortBy: string = 'order') {
    const skip = (page - 1) * limit;
    const query: any = { isActive: true };
    if (category) query.category = category;

    const sortObj: any = {};
    if (sortBy === 'helpful') {
      sortObj.helpfulCount = -1;
    } else {
      sortObj.order = 1;
      sortObj.createdAt = -1;
    }

    const faqs = (await FAQModel.find(query)
      .sort(sortObj)
      .skip(skip)
      .limit(limit)
      .lean()) as unknown as FAQ[];

    const total = await FAQModel.countDocuments(query);
    return { faqs, total };
  }

  static async voteFAQHelpful(faqId: string, identifier: string) {
    if (!ObjectId.isValid(String(faqId))) {
      return { success: false, statusCode: 400, message: 'Invalid FAQ ID' };
    }

    const normalizedIdentifier = String(identifier).trim().toLowerCase();
    if (!normalizedIdentifier) {
      return { success: false, statusCode: 400, message: 'Invalid voter identifier' };
    }

    const faqObjectId = new ObjectId(String(faqId));
    const session = await mongoose.startSession();
    let outcome: { success: boolean; statusCode?: number; message: string } = {
      success: false,
      statusCode: 500,
      message: 'Failed to process feedback',
    };

    try {
      await session.withTransaction(async () => {
        const existingFaq = await FAQModel.findOne({ _id: faqObjectId }).session(session).lean();
        if (!existingFaq) {
          outcome = { success: false, statusCode: 404, message: 'FAQ not found' };
          return;
        }

        const existingVote = await FAQVoteModel.findOne({
          faqId: faqObjectId,
          identifier: normalizedIdentifier,
        })
          .session(session)
          .lean();

        if (existingVote) {
          outcome = {
            success: false,
            statusCode: 409,
            message: 'You have already voted for this question.',
          };
          return;
        }

        await FAQVoteModel.create(
          [
            {
              faqId: faqObjectId,
              identifier: normalizedIdentifier,
              timestamp: new Date().toISOString(),
            },
          ],
          { session },
        );

        const result = await FAQModel.updateOne(
          { _id: faqObjectId },
          { $inc: { helpfulCount: 1 } },
          { session },
        );

        if (result.matchedCount === 0) {
          throw new Error('FAQ not found during vote transaction');
        }

        outcome = { success: true, message: 'Thank you for your feedback!' };
      });

      return outcome;
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000) {
        return {
          success: false,
          statusCode: 409,
          message: 'You have already voted for this question.',
        };
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  static async getFAQCategories(): Promise<string[]> {
    return FAQModel.distinct('category', { isActive: true });
  }

  static async getAllFAQsAdmin(): Promise<FAQ[]> {
    return FAQModel.find().sort({ order: 1, createdAt: -1 }).lean() as unknown as FAQ[];
  }

  static async createFAQ(faq: Omit<FAQ, '_id'>) {
    return FAQModel.create(faq);
  }

  static async updateFAQ(faqId: string, updates: Partial<FAQ>) {
    if (!ObjectId.isValid(String(faqId))) {
      return { success: false, statusCode: 400, message: 'Invalid FAQ ID', matchedCount: 0 };
    }
    const result = await FAQModel.updateOne({ _id: new ObjectId(String(faqId)) }, { $set: updates });
    return { success: true, matchedCount: result.matchedCount };
  }

  static async deleteFAQ(faqId: string) {
    if (!ObjectId.isValid(String(faqId))) {
      return { success: false, statusCode: 400, message: 'Invalid FAQ ID', deletedCount: 0 };
    }
    const result = await FAQModel.deleteOne({ _id: new ObjectId(String(faqId)) });
    return { success: true, deletedCount: result.deletedCount };
  }

  // Reviews
  static async getRiderReviews(email: string): Promise<Review[]> {
    return ReviewModel.find({ rider_email: email })
      .sort({ date: -1 })
      .lean() as unknown as Review[];
  }

  static async submitReview(review: Review) {
    const parcelFilter: Record<string, unknown> = {
      created_by: review.user_email,
      assigned_rider_email: review.rider_email,
      delivery_status: 'delivered',
    };

    if (review.parcelId) {
      if (!ObjectId.isValid(String(review.parcelId))) {
        return { success: false, statusCode: 400, message: 'Invalid parcel ID' };
      }
      parcelFilter._id = new ObjectId(String(review.parcelId));
    }

    const deliveredParcel = await ParcelModel.findOne(parcelFilter).lean();
    if (!deliveredParcel) {
      return {
        success: false,
        statusCode: 403,
        message: 'You can only review a rider who delivered your parcel.',
      };
    }

    const created = await ReviewModel.create(review);
    return { success: true, data: created };
  }

  // Feedback
  static async submitFeedback(feedback: Omit<Feedback, '_id'>) {
    return FeedbackModel.create(feedback);
  }

  static async submitContactMessage(data: {
    name: string;
    email: string;
    subject: string;
    message: string;
  }) {
    return FeedbackModel.create({
      ...data,
      type: 'contact_inquiry',
      timestamp: new Date().toISOString(),
    } as any);
  }

  static async getAllFeedback(): Promise<Feedback[]> {
    return FeedbackModel.find().sort({ timestamp: -1 }).lean() as unknown as Feedback[];
  }

  // Notifications
  static async getUnreadNotifications(email: string): Promise<Notification[]> {
    return NotificationModel.find({ email, isRead: false })
      .sort({ time: -1 })
      .lean() as unknown as Notification[];
  }

  static async markNotificationRead(id: string, email: string) {
    if (!ObjectId.isValid(String(id))) {
      return { success: false, statusCode: 400, message: 'Invalid notification ID' };
    }

    const result = await NotificationModel.updateOne(
      { _id: new ObjectId(String(id)), email },
      { $set: { isRead: true } },
    );

    if (result.matchedCount === 0) {
      return { success: false, statusCode: 404, message: 'Notification not found' };
    }

    return { success: true, modifiedCount: result.modifiedCount };
  }

  static async markAllNotificationsRead(email: string) {
    return NotificationModel.updateMany({ email, isRead: false }, { $set: { isRead: true } });
  }

  // Messages
  static async getChatHistory(conversationId: string): Promise<ChatMessage[]> {
    return MessageModel.find({ conversationId })
      .sort({ timestamp: 1 })
      .lean() as unknown as ChatMessage[];
  }

  static async getUserConversations(email: string): Promise<any[]> {
    return MessageModel.aggregate([
      {
        $match: {
          $or: [{ senderEmail: email }, { receiverEmail: email }],
        },
      },
      { $sort: { timestamp: -1 } },
      {
        $group: {
          _id: '$conversationId',
          lastMessage: { $first: '$$ROOT' },
          unreadCount: {
            $sum: {
              $cond: [
                {
                  $and: [{ $eq: ['$receiverEmail', email] }, { $eq: ['$isRead', false] }],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      { $sort: { 'lastMessage.timestamp': -1 } },
    ]);
  }
}
