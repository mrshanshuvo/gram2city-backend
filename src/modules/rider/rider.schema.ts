import { z } from 'zod';

export const riderApplicationSchema = z.object({
  body: z.object({
    name: z.string().min(2, 'Name must be at least 2 characters'),
    email: z.string().email('Invalid email address'),
    phone: z.string().regex(/^01[3-9]\d{8}$/, 'Invalid Bangladeshi phone number'),
    nid: z.string().regex(/^(?:\d{10}|\d{13}|\d{17})$/, 'NID must be 10, 13 or 17 digits'),
    age: z.coerce.number().min(18, 'Must be at least 18').max(70, 'Must be under 70'),
    bikeBrand: z.string().min(2, 'Brand name too short'),
    bikeRegNo: z.string().min(5, 'Invalid registration number'),
    region: z.string().min(1, 'Region is required'),
    district: z.string().min(1, 'District is required'),
    additionalInfo: z.string().optional(),
  }),
});

export const updateRiderStatusSchema = z.object({
  body: z.object({
    status: z.enum(['pending', 'approved', 'rejected']),
  }),
});

export const updateParcelDeliveryStatusSchema = z.object({
  body: z.object({
    delivery_status: z.enum(['on_the_way', 'delivered']),
  }),
});

export const requestPayoutSchema = z.object({
  headers: z.object({
    'idempotency-key': z
      .string({ message: 'Idempotency-Key header is required' })
      .trim()
      .min(8, 'Idempotency-Key must be at least 8 characters')
      .max(128, 'Idempotency-Key must be at most 128 characters'),
  }),
  body: z.object({
    amount: z
      .number({ message: 'Amount must be a number' })
      .finite('Amount must be a finite number')
      .min(500, 'Minimum payout is 500 BDT.')
      .refine((val) => Math.abs(val * 100 - Math.round(val * 100)) < 1e-9, {
        message: 'Amount must have at most 2 decimal places',
      }),
  }),
});
