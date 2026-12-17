import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';

vi.mock('../../../src/db/models', () => ({
  ParcelModel: {
    find: vi.fn(),
    findOne: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
    insertMany: vi.fn(),
  },
  TrackingModel: {
    find: vi.fn(),
    create: vi.fn(),
  },
  SettingsModel: {
    findOne: vi.fn(),
  },
  AuditModel: {
    create: vi.fn(),
  },
}));

import { ParcelService } from '../../../src/modules/parcel/parcel.service';
import { ParcelModel, TrackingModel, SettingsModel, AuditModel } from '../../../src/db/models';
import type { Parcel } from '../../../src/modules/parcel/parcel.interface';

describe('ParcelService', () => {
  const validId = new ObjectId().toHexString();
  const ownerEmail = 'sender@gram2city.com';

  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('getMyParcels', () => {
    it('queries parcels by created_by sorted by createdAt descending', async () => {
      const parcels = [{ trackingId: 'G2C-1' }];
      const lean = vi.fn().mockResolvedValueOnce(parcels);
      const sort = vi.fn().mockReturnValueOnce({ lean });
      vi.mocked(ParcelModel.find).mockReturnValueOnce({ sort } as never);

      const res = await ParcelService.getMyParcels(ownerEmail);

      expect(ParcelModel.find).toHaveBeenCalledWith({ created_by: ownerEmail });
      expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
      expect(res).toEqual(parcels);
    });

    it('applies optional payment_status and delivery_status filters when provided', async () => {
      const lean = vi.fn().mockResolvedValueOnce([]);
      const sort = vi.fn().mockReturnValueOnce({ lean });
      vi.mocked(ParcelModel.find).mockReturnValueOnce({ sort } as never);

      await ParcelService.getMyParcels(ownerEmail, 'paid', 'delivered');

      expect(ParcelModel.find).toHaveBeenCalledWith({
        created_by: ownerEmail,
        payment_status: 'paid',
        delivery_status: 'delivered',
      });
    });
  });

  describe('getMyParcelStats', () => {
    it('returns aggregated parcel stats and defaults to zeros when empty', async () => {
      vi.mocked(ParcelModel.aggregate)
        .mockResolvedValueOnce([
          { totalSpent: 500, totalParcels: 5, delivered: 3, pending: 1, on_the_way: 1 },
        ] as never)
        .mockResolvedValueOnce([] as never);

      await expect(ParcelService.getMyParcelStats(ownerEmail)).resolves.toEqual({
        totalSpent: 500,
        totalParcels: 5,
        delivered: 3,
        pending: 1,
        on_the_way: 1,
      });

      await expect(ParcelService.getMyParcelStats('new@gram2city.com')).resolves.toEqual({
        totalSpent: 0,
        totalParcels: 0,
        delivered: 0,
        pending: 0,
        on_the_way: 0,
      });
    });
  });

  describe('calculateCost', () => {
    it('uses default pricing when settings are absent and handles weight <= 1kg', async () => {
      const lean = vi.fn().mockResolvedValueOnce(null);
      vi.mocked(SettingsModel.findOne).mockReturnValueOnce({ lean } as never);

      const res = await ParcelService.calculateCost(1, 'bike');

      // baseFee=50, multiplier=1, riderCommission=15%
      expect(res).toEqual({
        totalCost: 50,
        riderEarning: 7.5,
        adminProfit: 42.5,
      });
    });

    it('uses DB settings and vehicle multiplier for weight > 1kg', async () => {
      const lean = vi.fn().mockResolvedValueOnce({
        base_delivery_fee: 60,
        cost_per_kg: 25,
        rider_commission_percentage: 20,
      });
      vi.mocked(SettingsModel.findOne).mockReturnValueOnce({ lean } as never);

      const res = await ParcelService.calculateCost(3, 'car');

      // baseCost = 60 + (3 - 1) * 25 = 110; totalCost = 110 * 1.5 = 165
      expect(res).toEqual({
        totalCost: 165,
        riderEarning: 33,
        adminProfit: 132,
      });
    });

    it('falls back to multiplier 1 for unknown vehicle types', async () => {
      const lean = vi.fn().mockResolvedValueOnce(null);
      vi.mocked(SettingsModel.findOne).mockReturnValueOnce({ lean } as never);

      const res = await ParcelService.calculateCost(2, 'helicopter');

      // baseCost = 50 + 20 = 70
      expect(res.totalCost).toBe(70);
    });
  });

  describe('bookParcel', () => {
    it('creates parcel and initial booked tracking entry and returns insertedId', async () => {
      const createdId = new ObjectId();
      const parcelPayload = {
        trackingId: 'G2C-ABC123',
        parcelName: 'Laptop',
        created_by: ownerEmail,
        weight: 2,
        receiverName: 'Karim',
        receiverPhone: '01712345678',
        deliveryAddress: 'Dhaka',
        cost: 70,
      };
      vi.mocked(ParcelModel.create).mockResolvedValueOnce({ _id: createdId } as never);
      vi.mocked(TrackingModel.create).mockResolvedValueOnce({} as never);

      const res = await ParcelService.bookParcel(parcelPayload);

      expect(ParcelModel.create).toHaveBeenCalledWith(parcelPayload);
      expect(TrackingModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          trackingId: 'G2C-ABC123',
          status: 'booked',
          location: 'Primary Hub',
        }),
      );
      expect(res).toEqual({ insertedId: createdId });
    });

    it('propagates DB errors and does not create tracking if ParcelModel.create fails', async () => {
      vi.mocked(ParcelModel.create).mockRejectedValueOnce(new Error('Insert failed'));

      await expect(
        ParcelService.bookParcel({
          trackingId: 'G2C-ERR',
          parcelName: 'Box',
          created_by: ownerEmail,
          weight: 1,
          receiverName: 'A',
          receiverPhone: '01712345678',
          deliveryAddress: 'Dhaka',
          cost: 50,
        }),
      ).rejects.toThrow('Insert failed');

      expect(TrackingModel.create).not.toHaveBeenCalled();
    });
  });

  describe('getParcelById, updateParcel & deleteParcel', () => {
    it('getParcelById queries by ObjectId and returns null when missing', async () => {
      const lean = vi.fn().mockResolvedValueOnce(null);
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);

      const res = await ParcelService.getParcelById(validId);

      expect(ParcelModel.findOne).toHaveBeenCalledWith({ _id: new ObjectId(validId) });
      expect(res).toBeNull();
    });

    it('throws on invalid ObjectId without querying DB', async () => {
      await expect(ParcelService.getParcelById('bad-id')).rejects.toThrow();
      await expect(ParcelService.updateParcel('bad-id', {})).rejects.toThrow();
      await expect(ParcelService.deleteParcel('bad-id')).rejects.toThrow();

      expect(ParcelModel.findOne).not.toHaveBeenCalled();
      expect(ParcelModel.updateOne).not.toHaveBeenCalled();
      expect(ParcelModel.deleteOne).not.toHaveBeenCalled();
    });

    it('updateParcel and deleteParcel delegate to ParcelModel with ObjectId', async () => {
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      vi.mocked(ParcelModel.deleteOne).mockResolvedValueOnce({ deletedCount: 1 } as never);

      await expect(ParcelService.updateParcel(validId, { parcelName: 'Updated' })).resolves.toEqual({
        modifiedCount: 1,
      });
      await expect(ParcelService.deleteParcel(validId)).resolves.toEqual({ deletedCount: 1 });
    });
  });

  describe('markPicked & markDelivered', () => {
    it('markPicked updates status with atomic assigned filter and riderScope, then creates tracking', async () => {
      const riderId = new ObjectId();
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      const lean = vi.fn().mockResolvedValueOnce({ trackingId: 'G2C-1' });
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);
      vi.mocked(TrackingModel.create).mockResolvedValueOnce({} as never);

      const res = await ParcelService.markPicked(validId, {
        email: 'rider1@gram2city.com',
        riderId,
      });

      expect(ParcelModel.updateOne).toHaveBeenCalledWith(
        {
          _id: new ObjectId(validId),
          delivery_status: 'assigned',
          $or: [{ assigned_rider_email: 'rider1@gram2city.com' }, { assigned_rider_id: riderId }],
        },
        { $set: expect.objectContaining({ delivery_status: 'on_the_way' }) },
      );
      expect(TrackingModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ trackingId: 'G2C-1', status: 'on_the_way' }),
      );
      expect(res).toEqual({ modifiedCount: 1 });
    });

    it('markPicked skips getParcelById and TrackingModel.create when conditional update returns modifiedCount=0', async () => {
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 0 } as never);

      const res = await ParcelService.markPicked(validId);

      expect(res).toEqual({ modifiedCount: 0 });
      expect(ParcelModel.findOne).not.toHaveBeenCalled();
      expect(TrackingModel.create).not.toHaveBeenCalled();
    });

    it('markDelivered updates status with atomic on_the_way filter and skips tracking on modifiedCount=0', async () => {
      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 0 } as never);
      const resZero = await ParcelService.markDelivered(validId);
      expect(resZero).toEqual({ modifiedCount: 0 });
      expect(TrackingModel.create).not.toHaveBeenCalled();

      vi.mocked(ParcelModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
      const lean = vi.fn().mockResolvedValueOnce({ trackingId: 'G2C-2', receiverDistrict: 'Sylhet' });
      vi.mocked(ParcelModel.findOne).mockReturnValueOnce({ lean } as never);
      vi.mocked(TrackingModel.create).mockResolvedValueOnce({} as never);

      await ParcelService.markDelivered(validId);

      expect(ParcelModel.updateOne).toHaveBeenLastCalledWith(
        { _id: new ObjectId(validId), delivery_status: 'on_the_way' },
        { $set: expect.objectContaining({ delivery_status: 'delivered' }) },
      );
      expect(TrackingModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          trackingId: 'G2C-2',
          status: 'delivered',
          location: 'Sylhet',
        }),
      );
    });
  });

  describe('bulkIngestParcels & Tracking queries', () => {
    it('bulkIngestParcels inserts parcels and records an audit log', async () => {
      const parcels = [{ trackingId: 'G2C-B-1' }, { trackingId: 'G2C-B-2' }] as Parcel[];
      vi.mocked(ParcelModel.insertMany).mockResolvedValueOnce(parcels as never);
      vi.mocked(AuditModel.create).mockResolvedValueOnce({} as never);

      await ParcelService.bulkIngestParcels(parcels, 'merchant@gram2city.com');

      expect(ParcelModel.insertMany).toHaveBeenCalledWith(parcels);
      expect(AuditModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          admin_email: 'merchant@gram2city.com',
          action: 'BULK_PARCEL_INGEST',
          details: 'Merchant merchant@gram2city.com uploaded 2 parcels.',
        }),
      );
    });

    it('getTrackingHistory, getRecentTrackings, and addManualTrackingUpdate delegate to TrackingModel', async () => {
      const leanHist = vi.fn().mockResolvedValueOnce([{ status: 'booked' }]);
      const sortHist = vi.fn().mockReturnValueOnce({ lean: leanHist });
      vi.mocked(TrackingModel.find).mockReturnValueOnce({ sort: sortHist } as never);

      await expect(ParcelService.getTrackingHistory('G2C-1')).resolves.toEqual([
        { status: 'booked' },
      ]);

      const leanRecent = vi.fn().mockResolvedValueOnce([{ status: 'delivered' }]);
      const limitRecent = vi.fn().mockReturnValueOnce({ lean: leanRecent });
      const sortRecent = vi.fn().mockReturnValueOnce({ limit: limitRecent });
      vi.mocked(TrackingModel.find).mockReturnValueOnce({ sort: sortRecent } as never);

      await expect(ParcelService.getRecentTrackings()).resolves.toEqual([{ status: 'delivered' }]);
      expect(limitRecent).toHaveBeenCalledWith(10);

      vi.mocked(TrackingModel.create).mockResolvedValueOnce({ _id: validId } as never);
      await ParcelService.addManualTrackingUpdate('G2C-1', 'in_hub', 'Sorted at hub');
      expect(TrackingModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          trackingId: 'G2C-1',
          status: 'in_hub',
          details: 'Sorted at hub',
          location: 'Processing Center',
        }),
      );
    });
  });
});
