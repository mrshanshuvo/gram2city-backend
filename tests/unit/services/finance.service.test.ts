import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';

const { mockCreatePaymentIntent } = vi.hoisted(() => ({
  mockCreatePaymentIntent: vi.fn(),
}));

vi.mock('stripe', () => ({
  default: vi.fn(function () {
    return {
      paymentIntents: {
        create: mockCreatePaymentIntent,
      },
    };
  }),
}));

vi.mock('../../../src/db/models', () => ({
  ParcelModel: {
    findOne: vi.fn(),
    updateOne: vi.fn(),
  },
  PaymentModel: {
    find: vi.fn(),
    create: vi.fn(),
  },
  CashoutModel: {
    find: vi.fn(),
  },
  TrackingModel: {
    create: vi.fn(),
  },
  NotificationModel: {
    create: vi.fn(),
  },
}));

import { FinanceService } from '../../../src/modules/finance/finance.service';
import {
  ParcelModel,
  PaymentModel,
  CashoutModel,
  TrackingModel,
  NotificationModel,
} from '../../../src/db/models';

describe('FinanceService', () => {
  const validParcelId = new ObjectId().toHexString();
  const ownerEmail = 'sender@gram2city.com';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getPaymentHistory', () => {
    it('queries payments by email sorted by payment_time descending', async () => {
      const mockPayments = [
        { transactionId: 'pi_2', amount: 50, email: ownerEmail },
        { transactionId: 'pi_1', amount: 25, email: ownerEmail },
      ];
      const lean = vi.fn().mockResolvedValueOnce(mockPayments);
      const sort = vi.fn().mockReturnValue({ lean });
      vi.mocked(PaymentModel.find).mockReturnValueOnce({ sort } as never);

      const result = await FinanceService.getPaymentHistory(ownerEmail);

      expect(PaymentModel.find).toHaveBeenCalledWith({ email: ownerEmail });
      expect(sort).toHaveBeenCalledWith({ payment_time: -1 });
      expect(lean).toHaveBeenCalledTimes(1);
      expect(result).toEqual(mockPayments);
    });

    it('propagates database errors from PaymentModel.find', async () => {
      const lean = vi.fn().mockRejectedValueOnce(new Error('DB read failed'));
      const sort = vi.fn().mockReturnValue({ lean });
      vi.mocked(PaymentModel.find).mockReturnValueOnce({ sort } as never);

      await expect(FinanceService.getPaymentHistory(ownerEmail)).rejects.toThrow('DB read failed');
    });
  });

  describe('createPaymentIntent', () => {
    it('creates a Stripe PaymentIntent in minor units and returns client_secret for owned parcel', async () => {
      const lean = vi.fn().mockResolvedValueOnce({
        _id: new ObjectId(validParcelId),
        created_by: ownerEmail,
      });
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);
      mockCreatePaymentIntent.mockResolvedValueOnce({
        client_secret: 'pi_test_secret_123',
      });

      const secret = await FinanceService.createPaymentIntent(19.99, validParcelId, ownerEmail);

      expect(ParcelModel.findOne).toHaveBeenCalledWith({
        _id: new ObjectId(validParcelId),
        created_by: ownerEmail,
      });
      expect(mockCreatePaymentIntent).toHaveBeenCalledWith({
        amount: 1999,
        currency: 'usd',
        payment_method_types: ['card'],
        metadata: {
          parcelId: validParcelId,
          userEmail: ownerEmail,
        },
      });
      expect(secret).toBe('pi_test_secret_123');
    });

    it('throws unauthorized error and skips Stripe when parcel is not found or not owned', async () => {
      const lean = vi.fn().mockResolvedValueOnce(null);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);

      await expect(
        FinanceService.createPaymentIntent(50, validParcelId, 'other@gram2city.com'),
      ).rejects.toThrow('Unauthorized: You do not own this parcel.');

      expect(mockCreatePaymentIntent).not.toHaveBeenCalled();
    });

    it('throws when parcelId is an invalid ObjectId and skips DB and Stripe', async () => {
      await expect(
        FinanceService.createPaymentIntent(50, 'invalid-object-id', ownerEmail),
      ).rejects.toThrow();

      expect(ParcelModel.findOne).not.toHaveBeenCalled();
      expect(mockCreatePaymentIntent).not.toHaveBeenCalled();
    });

    it('throws when Stripe returns a PaymentIntent without client_secret', async () => {
      const lean = vi.fn().mockResolvedValueOnce({
        _id: new ObjectId(validParcelId),
        created_by: ownerEmail,
      });
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);
      mockCreatePaymentIntent.mockResolvedValueOnce({ client_secret: null });

      await expect(
        FinanceService.createPaymentIntent(25, validParcelId, ownerEmail),
      ).rejects.toThrow('Failed to create client secret');
    });

    it('propagates Stripe API errors', async () => {
      const lean = vi.fn().mockResolvedValueOnce({
        _id: new ObjectId(validParcelId),
        created_by: ownerEmail,
      });
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);
      mockCreatePaymentIntent.mockRejectedValueOnce(new Error('Stripe rate limit exceeded'));

      await expect(
        FinanceService.createPaymentIntent(25, validParcelId, ownerEmail),
      ).rejects.toThrow('Stripe rate limit exceeded');
    });
  });

  describe('recordPayment', () => {
    const unpaidParcel = {
      _id: new ObjectId(validParcelId),
      created_by: ownerEmail,
      payment_status: 'unpaid',
      trackingId: 'TRK-9001',
      parcelName: 'Electronics Box',
    };

    it('marks parcel paid and creates payment, tracking, and notification records', async () => {
      const lean = vi.fn().mockResolvedValueOnce(unpaidParcel);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(PaymentModel.create).mockResolvedValueOnce({} as never);
      vi.mocked(TrackingModel.create).mockResolvedValueOnce({} as never);
      vi.mocked(NotificationModel.create).mockResolvedValueOnce({} as never);

      const result = await FinanceService.recordPayment(
        {
          parcelId: validParcelId,
          transactionId: 'txn_abc_123',
          amount: 2500,
        },
        ownerEmail,
      );

      expect(result).toEqual({ success: true, message: 'Payment recorded successfully.' });
      expect(ParcelModel.updateOne).toHaveBeenCalledWith(
        { _id: new ObjectId(validParcelId) },
        { $set: { payment_status: 'paid' } },
      );
      expect(PaymentModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          parcelId: new ObjectId(validParcelId),
          email: ownerEmail,
          transactionId: 'txn_abc_123',
          amount: 25,
          paymentMethod: 'card',
        }),
      );
      expect(TrackingModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          trackingId: 'TRK-9001',
          status: 'paid',
          details: 'Payment received. Transaction ID: txn_abc_123',
          location: 'Primary Hub',
        }),
      );
      expect(NotificationModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: ownerEmail,
          message:
            'Payment Successful: Your parcel "Electronics Box" is now confirmed for delivery!',
          isRead: false,
          type: 'payment',
        }),
      );
    });

    it('preserves explicit paymentMethod when provided', async () => {
      const lean = vi.fn().mockResolvedValueOnce(unpaidParcel);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(PaymentModel.create).mockResolvedValueOnce({} as never);
      vi.mocked(TrackingModel.create).mockResolvedValueOnce({} as never);
      vi.mocked(NotificationModel.create).mockResolvedValueOnce({} as never);

      await FinanceService.recordPayment(
        {
          parcelId: validParcelId,
          transactionId: 'txn_bkash_1',
          amount: 1000,
          paymentMethod: 'bkash',
        },
        ownerEmail,
      );

      expect(PaymentModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ paymentMethod: 'bkash', amount: 10 }),
      );
    });

    it('returns failure and performs no DB writes when parcel is missing or not owned', async () => {
      const lean = vi.fn().mockResolvedValueOnce(null);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);

      const result = await FinanceService.recordPayment(
        { parcelId: validParcelId, transactionId: 'txn_1', amount: 1000 },
        'stranger@gram2city.com',
      );

      expect(result).toEqual({
        success: false,
        message: 'Unauthorized: Parcel not found or not yours.',
      });
      expect(ParcelModel.updateOne).not.toHaveBeenCalled();
      expect(PaymentModel.create).not.toHaveBeenCalled();
      expect(TrackingModel.create).not.toHaveBeenCalled();
      expect(NotificationModel.create).not.toHaveBeenCalled();
    });

    it('prevents duplicate payments and performs no DB writes when parcel is already paid', async () => {
      const lean = vi.fn().mockResolvedValueOnce({ ...unpaidParcel, payment_status: 'paid' });
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);

      const result = await FinanceService.recordPayment(
        { parcelId: validParcelId, transactionId: 'txn_dup', amount: 2500 },
        ownerEmail,
      );

      expect(result).toEqual({ success: false, message: 'Parcel is already paid.' });
      expect(ParcelModel.updateOne).not.toHaveBeenCalled();
      expect(PaymentModel.create).not.toHaveBeenCalled();
      expect(TrackingModel.create).not.toHaveBeenCalled();
      expect(NotificationModel.create).not.toHaveBeenCalled();
    });

    it('throws when parcelId is an invalid ObjectId without performing DB writes', async () => {
      await expect(
        FinanceService.recordPayment(
          { parcelId: 'bad-id', transactionId: 'txn_1', amount: 1000 },
          ownerEmail,
        ),
      ).rejects.toThrow();

      expect(ParcelModel.findOne).not.toHaveBeenCalled();
      expect(ParcelModel.updateOne).not.toHaveBeenCalled();
      expect(PaymentModel.create).not.toHaveBeenCalled();
    });

    it('propagates database write errors and halts subsequent writes', async () => {
      const lean = vi.fn().mockResolvedValueOnce(unpaidParcel);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(PaymentModel.create).mockRejectedValueOnce(new Error('Payment insert failed'));

      await expect(
        FinanceService.recordPayment(
          { parcelId: validParcelId, transactionId: 'txn_err', amount: 2500 },
          ownerEmail,
        ),
      ).rejects.toThrow('Payment insert failed');

      expect(TrackingModel.create).not.toHaveBeenCalled();
      expect(NotificationModel.create).not.toHaveBeenCalled();
    });
  });

  describe('getCashoutHistory', () => {
    it('queries cashouts by rider_email with projected fields', async () => {
      const mockCashouts = [{ trackingId: 'TRK-1', earning: 120 }];
      const lean = vi.fn().mockResolvedValueOnce(mockCashouts);
      const select = vi.fn().mockReturnValue({ lean });
      vi.mocked(CashoutModel.find).mockReturnValueOnce({ select } as never);

      const result = await FinanceService.getCashoutHistory('rider@gram2city.com');

      expect(CashoutModel.find).toHaveBeenCalledWith({ rider_email: 'rider@gram2city.com' });
      expect(select).toHaveBeenCalledWith('parcel_id trackingId earning cashed_out_at parcel_name');
      expect(lean).toHaveBeenCalledTimes(1);
      expect(result).toEqual(mockCashouts);
    });

    it('propagates database errors from CashoutModel.find', async () => {
      const lean = vi.fn().mockRejectedValueOnce(new Error('Cashout query failed'));
      const select = vi.fn().mockReturnValue({ lean });
      vi.mocked(CashoutModel.find).mockReturnValueOnce({ select } as never);

      await expect(FinanceService.getCashoutHistory('rider@gram2city.com')).rejects.toThrow(
        'Cashout query failed',
      );
    });
  });
});
