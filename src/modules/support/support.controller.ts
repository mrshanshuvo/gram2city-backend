import { Request, Response } from 'express';
import admin from 'firebase-admin';
import { SupportService } from './support.service';
import { verifyJWT } from '../../utils/jwt';
import { FAQ, Review } from './support.interface';
import { usersCollection } from '../../db/db';
import { uploadToCloudinary } from '../../utils/upload';
import { parseConversationParticipants } from '../../utils/conversation';

// ─── FAQS CONTROLLERS ────────────────────────────────────────────────────────

export const getFAQs = async (req: Request, res: Response) => {
  try {
    const { page = 1, limit = 10, category, sortBy = 'order' } = req.query;
    const { faqs, total } = await SupportService.getFAQs(
      Number(page),
      Number(limit),
      category as string,
      sortBy as string,
    );

    res.send({
      success: true,
      data: faqs,
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch FAQs' });
  }
};

export const voteFAQHelpful = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    let identifier: string = req.ip || 'unknown';

    const authHeader = req.headers.authorization;
    if (authHeader) {
      const token = authHeader
        .replace(/^Bearer\s+/i, '')
        .replace(/^Bearer\s+/i, '')
        .trim();
      if (token) {
        try {
          const decodedJwt = verifyJWT(token);
          if (decodedJwt.email) identifier = decodedJwt.email;
        } catch {
          try {
            const decoded = await admin.auth().verifyIdToken(token);
            if (decoded.email) identifier = decoded.email as string;
          } catch {
            // Fallback to IP for anonymous voting when token verification fails
          }
        }
      }
    }

    const result = await SupportService.voteFAQHelpful(id as string, identifier);
    if (!result.success) {
      return res.status(result.statusCode || 400).send({
        success: false,
        message: result.message,
      });
    }
    res.send(result);
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to process feedback' });
  }
};

export const getFAQCategories = async (_req: Request, res: Response) => {
  try {
    const categories = await SupportService.getFAQCategories();
    res.send({ success: true, data: categories });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch categories' });
  }
};

export const getAllFAQsAdmin = async (_req: Request, res: Response) => {
  try {
    const faqs = await SupportService.getAllFAQsAdmin();
    res.send({ success: true, data: faqs });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch FAQs' });
  }
};

export const createFAQ = async (req: Request, res: Response) => {
  try {
    const { question, answer, order, category } = req.body;
    const newFAQ: FAQ = {
      question,
      answer,
      order: order ? Number(order) : 0,
      category: category || 'General',
      isActive: true,
      helpfulCount: 0,
      createdAt: new Date().toISOString(),
    };
    const result = await SupportService.createFAQ(newFAQ);
    res
      .status(201)
      .send({
        success: true,
        data: { ...newFAQ, _id: (result as any)._id || (result as any).insertedId },
      });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to create FAQ' });
  }
};

export const updateFAQ = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { question, answer, order, category, isActive } = req.body;
    const updates: Partial<FAQ> = {};
    if (question !== undefined) updates.question = question;
    if (answer !== undefined) updates.answer = answer;
    if (order !== undefined) updates.order = Number(order);
    if (category !== undefined) updates.category = category;
    if (isActive !== undefined) updates.isActive = isActive;

    const result = await SupportService.updateFAQ(id as string, updates);
    if (!result.success) {
      return res.status(result.statusCode || 400).send({
        success: false,
        message: result.message,
      });
    }
    if (result.matchedCount === 0) {
      return res.status(404).send({ success: false, message: 'FAQ not found' });
    }
    res.send({ success: true, message: 'FAQ updated successfully' });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to update FAQ' });
  }
};

export const deleteFAQ = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const result = await SupportService.deleteFAQ(id as string);
    if (!result.success) {
      return res.status(result.statusCode || 400).send({
        success: false,
        message: result.message,
      });
    }
    if (result.deletedCount === 0) {
      return res.status(404).send({ success: false, message: 'FAQ not found' });
    }
    res.send({ success: true, message: 'FAQ deleted successfully' });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to delete FAQ' });
  }
};

// ─── REVIEWS CONTROLLERS ─────────────────────────────────────────────────────

export const getRiderReviews = async (req: Request, res: Response) => {
  const { email } = req.params;
  try {
    const reviews = await SupportService.getRiderReviews(email as string);
    res.send(reviews);
  } catch {
    res.status(500).send({ error: 'Failed to fetch reviews' });
  }
};

export const submitReview = async (req: Request, res: Response) => {
  const userEmail = req.user?.email;
  if (!userEmail) {
    return res.status(401).send({ success: false, message: 'Unauthorized' });
  }

  const { rider_email, rating, comment, parcelId, parcel_id } = req.body as Review & {
    parcel_id?: string;
  };
  const review: Review = {
    rider_email,
    rating: Number(rating),
    comment,
    parcelId: parcelId || parcel_id,
    user_email: userEmail,
    date: new Date().toISOString(),
  };

  try {
    const result = await SupportService.submitReview(review);
    if (!result.success) {
      return res.status(result.statusCode || 400).send({
        success: false,
        message: result.message,
      });
    }
    res.send({ success: true, data: result.data });
  } catch {
    res.status(500).send({ error: 'Failed to submit review' });
  }
};

// ─── FEEDBACK CONTROLLERS ────────────────────────────────────────────────────

export const submitFeedback = async (req: Request, res: Response) => {
  try {
    const feedback = {
      ...req.body,
      userEmail: req.user?.email as string,
      timestamp: new Date().toISOString(),
      isResolved: false,
    };

    const result = await SupportService.submitFeedback(feedback);
    res
      .status(201)
      .send({ success: true, insertedId: (result as any)._id || (result as any).insertedId });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to submit feedback' });
  }
};

export const submitContactMessage = async (req: Request, res: Response) => {
  try {
    const { name, email, subject, message } = req.body;
    if (!name || !email || !message) {
      return res
        .status(400)
        .send({ success: false, message: 'Name, email and message are required' });
    }
    const result = await SupportService.submitContactMessage({ name, email, subject, message });
    res
      .status(201)
      .send({ success: true, insertedId: (result as any)._id || (result as any).insertedId });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to send message' });
  }
};

export const getAllFeedback = async (_req: Request, res: Response) => {
  try {
    const feedback = await SupportService.getAllFeedback();
    res.send({ success: true, data: feedback });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch feedback' });
  }
};

// ─── NOTIFICATIONS CONTROLLERS ───────────────────────────────────────────────

export const getUnreadNotifications = async (req: Request, res: Response) => {
  const { email } = req.params;
  if (req.user?.email !== email)
    return res.status(403).send({ success: false, message: 'Unauthorized' });
  try {
    const notifications = await SupportService.getUnreadNotifications(email as string);
    res.send(notifications);
  } catch {
    res.status(500).send({ error: 'Failed to fetch notifications' });
  }
};

export const markNotificationRead = async (req: Request, res: Response) => {
  const email = req.user?.email;
  if (!email) {
    return res.status(401).send({ success: false, message: 'Unauthorized' });
  }

  const { id } = req.params;
  try {
    const result = await SupportService.markNotificationRead(id as string, email);
    if (!result.success) {
      return res.status(result.statusCode || 400).send({
        success: false,
        message: result.message,
      });
    }
    res.send(result);
  } catch {
    res.status(500).send({ error: 'Failed to mark as read' });
  }
};

export const markAllNotificationsRead = async (req: Request, res: Response) => {
  const { email } = req.params;
  if ((req.user as any)?.email !== email)
    return res.status(403).send({ success: false, message: 'Unauthorized' });
  try {
    const result = await SupportService.markAllNotificationsRead(email as string);
    res.send(result);
  } catch {
    res.status(500).send({ error: 'Failed to mark all as read' });
  }
};

// ─── MESSAGES/CHAT CONTROLLERS ───────────────────────────────────────────────

export const getChatHistory = async (req: Request, res: Response) => {
  try {
    const userEmail = req.user?.email;
    if (!userEmail) {
      return res.status(401).send({ success: false, message: 'Unauthorized' });
    }

    const { conversationId } = req.params;
    const participants = parseConversationParticipants(conversationId);
    if (!participants) {
      return res.status(400).send({
        success: false,
        message: 'Invalid conversation ID',
      });
    }

    const normalizedUser = userEmail.trim().toLowerCase();
    const isParticipant = participants.some((p) => p.trim().toLowerCase() === normalizedUser);

    if (!isParticipant) {
      const user = await usersCollection.findOne({ email: userEmail });
      if (user?.role !== 'admin' && user?.role !== 'superAdmin') {
        return res.status(403).send({
          success: false,
          message: 'Unauthorized to view this conversation',
        });
      }
    }

    const messages = await SupportService.getChatHistory(conversationId as string);
    res.send({ success: true, data: messages });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to fetch messages' });
  }
};

export const getUserConversations = async (req: Request, res: Response) => {
  try {
    const userEmail = req.user?.email as string;
    const user = await usersCollection.findOne({ email: userEmail });
    const isAdmin = user?.role === 'admin' || user?.role === 'superAdmin';
    const queryEmail = isAdmin ? 'admin@gram2city.com' : userEmail;

    const conversations = await SupportService.getUserConversations(queryEmail);
    res.send({ success: true, data: conversations });
  } catch {
    res.status(500).send({ success: false, message: 'Failed to fetch conversations' });
  }
};

// ─── CHAT IMAGE UPLOAD ───────────────────────────────────────────────────────

export const uploadChatImage = async (req: Request, res: Response) => {
  if (!req.file) {
    return res.status(400).send({
      success: false,
      message: 'No file uploaded or file type not supported',
    });
  }

  try {
    const url = await uploadToCloudinary(req.file, 'gram2city/chat');
    res.send({ success: true, url });
  } catch (error) {
    res.status(500).send({ success: false, message: 'Failed to upload image' });
  }
};
