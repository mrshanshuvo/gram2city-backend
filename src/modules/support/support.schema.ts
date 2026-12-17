import { z } from 'zod';

export const feedbackSchema = z.object({
  body: z.object({
    rating: z.coerce.number().min(1).max(5),
    comment: z.string().min(5, 'Feedback must be at least 5 characters'),
    category: z.enum(['service', 'app', 'rider', 'other']),
    userName: z.string().optional(),
  }),
});

export const reviewSchema = z.object({
  body: z.object({
    rider_email: z.string().trim().email(),
    rating: z.coerce.number().min(1).max(5),
    comment: z.string().trim().max(1000).optional(),
    parcelId: z.string().trim().min(1).optional(),
    parcel_id: z.string().trim().min(1).optional(),
  }),
});

export const createFaqSchema = z.object({
  body: z
    .object({
      question: z.string().trim().min(3, 'Question must be at least 3 characters'),
      answer: z.string().trim().min(3, 'Answer must be at least 3 characters'),
      order: z.coerce.number().int().min(0).optional(),
      category: z.string().trim().min(1).optional(),
      isActive: z.boolean().optional(),
    })
    .strict(),
});

export const updateFaqSchema = z.object({
  body: z
    .object({
      question: z.string().trim().min(3, 'Question must be at least 3 characters').optional(),
      answer: z.string().trim().min(3, 'Answer must be at least 3 characters').optional(),
      order: z.coerce.number().int().min(0).optional(),
      category: z.string().trim().min(1).optional(),
      isActive: z.boolean().optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one valid FAQ field must be provided',
    }),
});

export const contactMessageSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2, 'Name must be at least 2 characters'),
      email: z.string().trim().email('Invalid email address'),
      subject: z.string().trim().max(200).optional(),
      message: z.string().trim().min(5, 'Message must be at least 5 characters').max(5000),
    })
    .strict(),
});
