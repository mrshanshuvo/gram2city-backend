import { describe, it, expect } from 'vitest';
import {
  parcelSchema,
  updateParcelSchema,
  trackingSchema,
} from '../../../src/modules/parcel/parcel.schema';

describe('parcel Zod schemas', () => {
  describe('parcelSchema', () => {
    const validParcel = {
      parcelName: 'Winter Jacket',
      weight: '2.5',
      receiverName: 'Rahim Uddin',
      receiverPhone: '01712345678',
      deliveryAddress: 'House 12, Road 4, Dhanmondi',
      receiverDistrict: 'Dhaka',
    };

    it('accepts valid parcel payload and coerces numeric weight', () => {
      const result = parcelSchema.safeParse({ body: validParcel });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.body.weight).toBe(2.5);
      }
    });

    it('rejects invalid Bangladeshi phone numbers', () => {
      const result = parcelSchema.safeParse({
        body: { ...validParcel, receiverPhone: '02123456789' },
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe('Invalid Bangladeshi phone number');
      }
    });

    it('rejects non-positive weight and too-short deliveryAddress', () => {
      const result = parcelSchema.safeParse({
        body: { ...validParcel, weight: 0, deliveryAddress: '123' },
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const messages = result.error.issues.map((i) => i.message);
        expect(messages).toContain('Weight must be a positive number');
        expect(messages).toContain('Delivery address must be at least 5 characters');
      }
    });
  });

  describe('updateParcelSchema', () => {
    it('allows partial updates including empty body', () => {
      expect(updateParcelSchema.safeParse({ body: {} }).success).toBe(true);
      expect(
        updateParcelSchema.safeParse({
          body: { parcelName: 'Updated Box', senderPhone: '01812345678' },
        }).success,
      ).toBe(true);
    });

    it('rejects invalid optional fields when provided', () => {
      const result = updateParcelSchema.safeParse({
        body: { weight: -3, senderPhone: '12345' },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('trackingSchema', () => {
    it('accepts valid tracking update', () => {
      const result = trackingSchema.safeParse({
        body: {
          trackingId: 'TRK-1001',
          status: 'in_transit',
          details: 'Arrived at Dhaka hub',
          location: 'Dhaka',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects missing required tracking fields', () => {
      const result = trackingSchema.safeParse({
        body: { trackingId: '', status: '', details: '' },
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues).toHaveLength(3);
      }
    });
  });
});
