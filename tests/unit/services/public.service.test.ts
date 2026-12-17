import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';

vi.mock('../../../src/db/models', () => ({
  SettingsModel: { findOne: vi.fn() },
  TrackingModel: { find: vi.fn() },
  ProcessStepModel: { find: vi.fn(), create: vi.fn(), updateOne: vi.fn(), deleteOne: vi.fn() },
  LandingConfigModel: { findOne: vi.fn(), updateOne: vi.fn() },
  BannerModel: { find: vi.fn(), create: vi.fn(), updateOne: vi.fn(), deleteOne: vi.fn() },
  ServiceModel: { find: vi.fn(), create: vi.fn(), updateOne: vi.fn(), deleteOne: vi.fn() },
  FeatureModel: { find: vi.fn(), create: vi.fn(), updateOne: vi.fn(), deleteOne: vi.fn() },
  PartnerModel: { find: vi.fn(), create: vi.fn(), updateOne: vi.fn(), deleteOne: vi.fn() },
  TestimonialModel: { find: vi.fn(), create: vi.fn(), updateOne: vi.fn(), deleteOne: vi.fn() },
  WarehouseModel: { find: vi.fn() },
  NewsletterModel: { findOne: vi.fn(), create: vi.fn(), find: vi.fn() },
  RiderModel: { countDocuments: vi.fn() },
  MerchantModel: { findOne: vi.fn(), create: vi.fn() },
  UserModel: { findOne: vi.fn() },
  ParcelModel: { aggregate: vi.fn() },
}));

import { PublicService } from '../../../src/modules/public/public.service';
import {
  SettingsModel,
  TrackingModel,
  ProcessStepModel,
  LandingConfigModel,
  BannerModel,
  ServiceModel,
  FeatureModel,
  PartnerModel,
  TestimonialModel,
  WarehouseModel,
  NewsletterModel,
  RiderModel,
  MerchantModel,
  UserModel,
  ParcelModel,
} from '../../../src/db/models';

const createSortLeanChain = (result: unknown) => ({
  sort: vi.fn().mockReturnValueOnce({
    lean: vi.fn().mockResolvedValueOnce(result),
  }),
});

describe('PublicService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('getPublicSettings projects only public fields (omitting updated_by and _id) and getLandingConfig queries lean document', async () => {
    vi.mocked(SettingsModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({
        base_delivery_fee: 50,
        cost_per_kg: 20,
        rider_commission_percentage: 15,
        updated_at: '2026-12-03T00:00:00.000Z',
      }),
    } as never);
    await expect(PublicService.getPublicSettings()).resolves.toEqual({
      base_delivery_fee: 50,
      cost_per_kg: 20,
      rider_commission_percentage: 15,
      updated_at: '2026-12-03T00:00:00.000Z',
    });
    expect(SettingsModel.findOne).toHaveBeenCalledWith(
      {},
      {
        _id: 0,
        base_delivery_fee: 1,
        cost_per_kg: 1,
        rider_commission_percentage: 1,
        updated_at: 1,
      },
    );

    vi.mocked(LandingConfigModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ heroTitle: 'Fast' }),
    } as never);
    await expect(PublicService.getLandingConfig()).resolves.toEqual({ heroTitle: 'Fast' });
  });

  it('updateLandingConfig upserts configuration', async () => {
    vi.mocked(LandingConfigModel.updateOne).mockResolvedValueOnce({ modifiedCount: 1 } as never);
    await PublicService.updateLandingConfig({ heroTitle: 'Updated' } as never);
    expect(LandingConfigModel.updateOne).toHaveBeenCalledWith(
      {},
      { $set: { heroTitle: 'Updated' } },
      { upsert: true },
    );
  });

  it('getPublicTracking sorts tracking history newest first', async () => {
    const chain = createSortLeanChain([{ status: 'delivered' }]);
    vi.mocked(TrackingModel.find).mockReturnValueOnce(chain as never);

    const res = await PublicService.getPublicTracking('TRK-1');
    expect(TrackingModel.find).toHaveBeenCalledWith({ trackingId: 'TRK-1' });
    expect(chain.sort).toHaveBeenCalledWith({ time: -1 });
    expect(res).toEqual([{ status: 'delivered' }]);
  });

  it('landing collection getters filter active items by default and support showAll=true', async () => {
    vi.mocked(ProcessStepModel.find).mockReturnValueOnce(createSortLeanChain([{ step: 1 }]) as never);
    await expect(PublicService.getProcessSteps(false)).resolves.toEqual([{ step: 1 }]);
    expect(ProcessStepModel.find).toHaveBeenCalledWith({ isActive: true });

    vi.mocked(BannerModel.find).mockReturnValueOnce(createSortLeanChain([{ title: 'B1' }]) as never);
    await expect(PublicService.getBanners(true)).resolves.toEqual([{ title: 'B1' }]);
    expect(BannerModel.find).toHaveBeenCalledWith({});

    vi.mocked(ServiceModel.find).mockReturnValueOnce(createSortLeanChain([]) as never);
    await PublicService.getServices();
    expect(ServiceModel.find).toHaveBeenCalledWith({ isActive: true });

    vi.mocked(FeatureModel.find).mockReturnValueOnce(createSortLeanChain([]) as never);
    await PublicService.getFeatures(true);
    expect(FeatureModel.find).toHaveBeenCalledWith({});

    vi.mocked(PartnerModel.find).mockReturnValueOnce(createSortLeanChain([]) as never);
    await PublicService.getPartners();
    expect(PartnerModel.find).toHaveBeenCalledWith({ isActive: true });

    vi.mocked(TestimonialModel.find).mockReturnValueOnce(createSortLeanChain([]) as never);
    await PublicService.getTestimonials();
    expect(TestimonialModel.find).toHaveBeenCalledWith({ isActive: true });
  });

  it('getStats computes district, activeHub, expressZone, and approved rider counts with 64-district fallback', async () => {
    vi.mocked(WarehouseModel.find).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce([
        { district: 'Dhaka', status: 'active' },
        { district: 'Dhaka', status: 'limited' },
        { district: 'Chattogram', status: 'active' },
      ]),
    } as never);
    vi.mocked(RiderModel.countDocuments).mockResolvedValueOnce(18 as never);

    await expect(PublicService.getStats()).resolves.toEqual({
      districts: 2,
      activeHubs: 2,
      expressZones: 1,
      riders: 18,
    });
    expect(RiderModel.countDocuments).toHaveBeenCalledWith({ status: 'approved' });

    vi.mocked(WarehouseModel.find).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce([]),
    } as never);
    vi.mocked(RiderModel.countDocuments).mockResolvedValueOnce(0 as never);
    await expect(PublicService.getStats()).resolves.toEqual({
      districts: 64,
      activeHubs: 0,
      expressZones: 0,
      riders: 0,
    });
  });

  it('subscribeNewsletter prevents duplicates and inserts new subscribers; getNewsletterSubscribers sorts descending', async () => {
    vi.mocked(NewsletterModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ email: 'a@b.com' }),
    } as never);
    await expect(PublicService.subscribeNewsletter('a@b.com')).resolves.toEqual({
      success: false,
      message: 'Already subscribed!',
    });
    expect(NewsletterModel.create).not.toHaveBeenCalled();

    vi.mocked(NewsletterModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce(null),
    } as never);
    vi.mocked(NewsletterModel.create).mockResolvedValueOnce({} as never);
    await expect(PublicService.subscribeNewsletter('new@b.com')).resolves.toEqual({
      success: true,
      message: 'Welcome to the family!',
    });

    vi.mocked(NewsletterModel.find).mockReturnValueOnce(
      createSortLeanChain([{ email: 'new@b.com' }]) as never,
    );
    await expect(PublicService.getNewsletterSubscribers()).resolves.toEqual([{ email: 'new@b.com' }]);
  });

  it('getWarehouses applies escaped literal search, district, and status filters', async () => {
    vi.mocked(WarehouseModel.find).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce([{ district: 'Dhaka' }]),
    } as never);

    const res = await PublicService.getWarehouses({
      search: 'Dha.*+(test)?[1]',
      district: 'Dhaka',
      status: 'active',
    });

    const expectedEscaped = 'Dha\\.\\*\\+\\(test\\)\\?\\[1\\]';
    expect(WarehouseModel.find).toHaveBeenCalledWith({
      $or: [
        { district: { $regex: expectedEscaped, $options: 'i' } },
        { city: { $regex: expectedEscaped, $options: 'i' } },
        { region: { $regex: expectedEscaped, $options: 'i' } },
      ],
      district: 'Dhaka',
      status: 'active',
    });
    expect(res).toEqual([{ district: 'Dhaka' }]);
  });

  it('applyMerchant handles duplicate applications, missing users, and successful creation', async () => {
    const baseInput = {
      userId: undefined as never,
      email: 'm@g.com',
      businessName: 'Shop',
      address: 'Road 1',
      district: 'Dhaka',
      phone: '017',
      status: 'pending' as const,
      createdAt: '2026-12-03',
    };

    vi.mocked(MerchantModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ email: 'm@g.com' }),
    } as never);
    await expect(PublicService.applyMerchant(baseInput)).resolves.toEqual({
      success: false,
      message: 'A merchant application already exists for this email.',
    });

    vi.mocked(MerchantModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce(null),
    } as never);
    vi.mocked(UserModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce(null),
    } as never);
    await expect(PublicService.applyMerchant(baseInput)).resolves.toEqual({
      success: false,
      message: 'User not found in system.',
    });

    const userId = new ObjectId();
    const merchantId = new ObjectId();
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce(null),
    } as never);
    vi.mocked(UserModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ _id: userId, email: 'm@g.com' }),
    } as never);
    vi.mocked(MerchantModel.create).mockResolvedValueOnce({ _id: merchantId } as never);

    await expect(PublicService.applyMerchant(baseInput)).resolves.toEqual({
      success: true,
      message: 'Application submitted successfully and is pending approval.',
      merchantId,
    });
  });

  it('getMerchantProfile and getMerchantStats aggregate parcel COD metrics or return null for missing merchant', async () => {
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce(null),
    } as never);
    await expect(PublicService.getMerchantStats('missing@g.com')).resolves.toBeNull();

    const merchantId = new ObjectId();
    vi.mocked(MerchantModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ _id: merchantId, email: 'm@g.com' }),
    } as never);
    vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([] as never);
    await expect(PublicService.getMerchantStats('m@g.com')).resolves.toEqual({
      totalBookings: 0,
      totalCODCollected: 0,
      pendingCOD: 0,
      deliveredCount: 0,
    });

    vi.mocked(MerchantModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ _id: merchantId, email: 'm@g.com' }),
    } as never);
    vi.mocked(ParcelModel.aggregate).mockResolvedValueOnce([
      { totalBookings: 4, totalCODCollected: 1200, pendingCOD: 300, deliveredCount: 3 },
    ] as never);
    await expect(PublicService.getMerchantStats('m@g.com')).resolves.toEqual({
      totalBookings: 4,
      totalCODCollected: 1200,
      pendingCOD: 300,
      deliveredCount: 3,
    });
  });

  it('createLandingItem, updateLandingItem, and deleteLandingItem validate ObjectIds, dispatch to modelMap, and reject unknown modules', async () => {
    await expect(PublicService.createLandingItem('unknown', {})).rejects.toThrow(
      'Model not found for: unknown',
    );
    await expect(PublicService.updateLandingItem('unknown', new ObjectId().toString(), {})).rejects.toThrow(
      'Model not found for: unknown',
    );
    await expect(PublicService.deleteLandingItem('unknown', new ObjectId().toString())).rejects.toThrow(
      'Model not found for: unknown',
    );

    await expect(PublicService.updateLandingItem('partners', 'bad-id', { name: 'X' })).resolves.toEqual({
      success: false,
      statusCode: 400,
      message: 'Invalid item ID',
      matchedCount: 0,
    });
    expect(PartnerModel.updateOne).not.toHaveBeenCalled();

    await expect(PublicService.deleteLandingItem('process-steps', 'bad-id')).resolves.toEqual({
      success: false,
      statusCode: 400,
      message: 'Invalid item ID',
      deletedCount: 0,
    });
    expect(ProcessStepModel.deleteOne).not.toHaveBeenCalled();

    vi.mocked(BannerModel.create).mockResolvedValueOnce({ _id: 'b1' } as never);
    await expect(PublicService.createLandingItem('banners', { title: 'Hero' })).resolves.toEqual({
      _id: 'b1',
    });
    expect(BannerModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Hero', isActive: true, createdAt: expect.any(String) }),
    );

    const id = new ObjectId().toString();
    vi.mocked(PartnerModel.updateOne).mockResolvedValueOnce({ matchedCount: 1 } as never);
    await PublicService.updateLandingItem('partners', id, { name: 'P1' });
    expect(PartnerModel.updateOne).toHaveBeenCalledWith(
      { _id: new ObjectId(id) },
      { $set: { name: 'P1' } },
    );

    vi.mocked(ProcessStepModel.deleteOne).mockResolvedValueOnce({ deletedCount: 1 } as never);
    await PublicService.deleteLandingItem('process-steps', id);
    expect(ProcessStepModel.deleteOne).toHaveBeenCalledWith({ _id: new ObjectId(id) });
  });
});
