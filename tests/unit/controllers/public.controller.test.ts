import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Request, Response } from 'express';

vi.mock('../../../src/modules/public/public.service', () => ({
  PublicService: {
    getPublicSettings: vi.fn(),
    getPublicTracking: vi.fn(),
    getProcessSteps: vi.fn(),
    getLandingConfig: vi.fn(),
    updateLandingConfig: vi.fn(),
    getBanners: vi.fn(),
    getServices: vi.fn(),
    getFeatures: vi.fn(),
    getPartners: vi.fn(),
    getTestimonials: vi.fn(),
    getStats: vi.fn(),
    subscribeNewsletter: vi.fn(),
    getNewsletterSubscribers: vi.fn(),
    getWarehouses: vi.fn(),
    applyMerchant: vi.fn(),
    getMerchantProfile: vi.fn(),
    getMerchantStats: vi.fn(),
    createLandingItem: vi.fn(),
    updateLandingItem: vi.fn(),
    deleteLandingItem: vi.fn(),
  },
}));

vi.mock('../../../src/utils/upload', () => ({
  uploadToCloudinary: vi.fn(),
}));

vi.mock('../../../src/middleware/auth', () => ({
  verifyFBToken: vi.fn((req: Request, res: Response, next: () => void) => {
    if (!req.headers?.authorization) {
      res.status(401).send({ success: false, message: 'Unauthorized' });
      return;
    }
    next();
  }),
  verifyAdmin: vi.fn((req: Request, res: Response, next: () => void) => {
    if ((req as any).user?.role !== 'admin' && (req as any).user?.role !== 'superAdmin') {
      res.status(403).send({ success: false, message: 'Forbidden' });
      return;
    }
    next();
  }),
}));

import { PublicService } from '../../../src/modules/public/public.service';
import { uploadToCloudinary } from '../../../src/utils/upload';
import { merchantApplicationSchema } from '../../../src/modules/public/public.schema';
import { requireAdminForShowAll } from '../../../src/modules/public/public.routes';
import {
  getPublicSettings,
  getPublicTracking,
  getProcessSteps,
  getLandingConfig,
  updateLandingConfig,
  getBanners,
  getServices,
  getFeatures,
  getPartners,
  getTestimonials,
  getStats,
  subscribeNewsletter,
  getNewsletterSubscribers,
  getWarehouses,
  applyMerchant,
  getMerchantProfile,
  getMerchantStats,
  createLandingItem,
  updateLandingItem,
  deleteLandingItem,
} from '../../../src/modules/public/public.controller';

const createMockRes = () => {
  const res: Partial<Response> = { locals: {} };
  res.status = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  return res as Response;
};

describe('PublicController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('public read endpoints return data and 500 on error', async () => {
    vi.mocked(PublicService.getPublicSettings).mockResolvedValueOnce({ base_delivery_fee: 50 } as never);
    const resSettings = createMockRes();
    await getPublicSettings({} as Request, resSettings);
    expect(resSettings.send).toHaveBeenCalledWith({
      success: true,
      settings: { base_delivery_fee: 50 },
    });
    vi.mocked(PublicService.getPublicSettings).mockRejectedValueOnce(new Error('fail'));
    const resSettingsErr = createMockRes();
    await getPublicSettings({} as Request, resSettingsErr);
    expect(resSettingsErr.status).toHaveBeenCalledWith(500);

    vi.mocked(PublicService.getPublicTracking).mockResolvedValueOnce([{ status: 'assigned' }] as never);
    const resTrack = createMockRes();
    await getPublicTracking({ params: { trackingId: 'TRK-1' } } as unknown as Request, resTrack);
    expect(resTrack.send).toHaveBeenCalledWith({ success: true, history: [{ status: 'assigned' }] });
    vi.mocked(PublicService.getPublicTracking).mockRejectedValueOnce(new Error('fail'));
    const resTrackErr = createMockRes();
    await getPublicTracking({ params: { trackingId: 'TRK-1' } } as unknown as Request, resTrackErr);
    expect(resTrackErr.status).toHaveBeenCalledWith(500);

    vi.mocked(PublicService.getStats).mockResolvedValueOnce({ districts: 64 } as never);
    const resStats = createMockRes();
    await getStats({} as Request, resStats);
    expect(resStats.send).toHaveBeenCalledWith({ success: true, data: { districts: 64 } });
    vi.mocked(PublicService.getStats).mockRejectedValueOnce(new Error('fail'));
    const resStatsErr = createMockRes();
    await getStats({} as Request, resStatsErr);
    expect(resStatsErr.status).toHaveBeenCalledWith(500);

    vi.mocked(PublicService.getWarehouses).mockResolvedValueOnce([{ district: 'Dhaka' }] as never);
    const resWh = createMockRes();
    await getWarehouses(
      { query: { search: 'Dh', district: 'Dhaka', status: 'active' } } as unknown as Request,
      resWh,
    );
    expect(resWh.send).toHaveBeenCalledWith({ success: true, data: [{ district: 'Dhaka' }] });
    vi.mocked(PublicService.getWarehouses).mockRejectedValueOnce(new Error('fail'));
    const resWhErr = createMockRes();
    await getWarehouses({ query: {} } as Request, resWhErr);
    expect(resWhErr.status).toHaveBeenCalledWith(500);
  });

  it('landing collection getters require allowShowAll from admin middleware and ignore ?all=true otherwise', async () => {
    const cases = [
      { handler: getProcessSteps, mock: PublicService.getProcessSteps },
      { handler: getBanners, mock: PublicService.getBanners },
      { handler: getServices, mock: PublicService.getServices },
      { handler: getFeatures, mock: PublicService.getFeatures },
      { handler: getPartners, mock: PublicService.getPartners },
      { handler: getTestimonials, mock: PublicService.getTestimonials },
    ];

    for (const c of cases) {
      // Public ?all=true without middleware authorization -> showAll stays false
      vi.mocked(c.mock).mockResolvedValueOnce([{ id: 1 }] as never);
      const resPublic = createMockRes();
      await c.handler({ query: { all: 'true' } } as unknown as Request, resPublic);
      expect(c.mock).toHaveBeenCalledWith(false);
      expect(resPublic.send).toHaveBeenCalledWith({ success: true, data: [{ id: 1 }] });

      // Authorized admin (?all=true with res.locals.allowShowAll = true) -> showAll is true
      vi.mocked(c.mock).mockResolvedValueOnce([{ id: 2 }] as never);
      const resAdmin = createMockRes();
      resAdmin.locals.allowShowAll = true;
      await c.handler({ query: { all: 'true' } } as unknown as Request, resAdmin);
      expect(c.mock).toHaveBeenCalledWith(true);

      vi.mocked(c.mock).mockRejectedValueOnce(new Error('fail'));
      const resErr = createMockRes();
      await c.handler({ query: {} } as Request, resErr);
      expect(resErr.status).toHaveBeenCalledWith(500);
    }
  });

  it('requireAdminForShowAll blocks unauthenticated and non-admin ?all=true requests and allows admins', async () => {
    const nextPublic = vi.fn();
    const resPublic = createMockRes();
    await requireAdminForShowAll({ query: {} } as unknown as Request, resPublic, nextPublic);
    expect(nextPublic).toHaveBeenCalled();
    expect(resPublic.locals.allowShowAll).toBeUndefined();

    const nextUnauth = vi.fn();
    const resUnauth = createMockRes();
    await requireAdminForShowAll(
      { query: { all: 'true' }, headers: {} } as unknown as Request,
      resUnauth,
      nextUnauth,
    );
    expect(resUnauth.status).toHaveBeenCalledWith(401);
    expect(nextUnauth).not.toHaveBeenCalled();

    const nextUser = vi.fn();
    const resUser = createMockRes();
    await requireAdminForShowAll(
      {
        query: { all: 'true' },
        headers: { authorization: 'Bearer tok' },
        user: { email: 'u@g.com', role: 'user' },
      } as unknown as Request,
      resUser,
      nextUser,
    );
    expect(resUser.status).toHaveBeenCalledWith(403);
    expect(nextUser).not.toHaveBeenCalled();

    const nextAdmin = vi.fn();
    const resAdmin = createMockRes();
    await requireAdminForShowAll(
      {
        query: { all: 'true' },
        headers: { authorization: 'Bearer tok' },
        user: { email: 'admin@g.com', role: 'admin' },
      } as unknown as Request,
      resAdmin,
      nextAdmin,
    );
    expect(resAdmin.locals.allowShowAll).toBe(true);
    expect(nextAdmin).toHaveBeenCalled();
  });

  it('getLandingConfig and updateLandingConfig handle config retrieval, image upload, and 500', async () => {
    vi.mocked(PublicService.getLandingConfig).mockResolvedValueOnce({ heroTitle: 'Hi' } as never);
    const resGet = createMockRes();
    await getLandingConfig({} as Request, resGet);
    expect(resGet.send).toHaveBeenCalledWith({ success: true, data: { heroTitle: 'Hi' } });
    vi.mocked(PublicService.getLandingConfig).mockRejectedValueOnce(new Error('fail'));
    const resGetErr = createMockRes();
    await getLandingConfig({} as Request, resGetErr);
    expect(resGetErr.status).toHaveBeenCalledWith(500);

    vi.mocked(uploadToCloudinary).mockResolvedValueOnce('https://cdn.example/og.png');
    vi.mocked(PublicService.updateLandingConfig).mockResolvedValueOnce(undefined);
    const resUpd = createMockRes();
    await updateLandingConfig(
      {
        body: { _id: 'strip-me', heroTitle: 'New' },
        file: { buffer: Buffer.from('img') },
      } as unknown as Request,
      resUpd,
    );
    expect(uploadToCloudinary).toHaveBeenCalledWith(expect.any(Object), 'gram2city/config');
    expect(PublicService.updateLandingConfig).toHaveBeenCalledWith({
      heroTitle: 'New',
      seo: { image: 'https://cdn.example/og.png' },
    });
    expect(resUpd.send).toHaveBeenCalledWith({ success: true, message: 'Configuration updated' });

    vi.mocked(PublicService.updateLandingConfig).mockRejectedValueOnce(new Error('fail'));
    const resUpdErr = createMockRes();
    await updateLandingConfig({ body: {} } as Request, resUpdErr);
    expect(resUpdErr.status).toHaveBeenCalledWith(500);
  });

  it('subscribeNewsletter and getNewsletterSubscribers handle validation, duplicates, success, and 500', async () => {
    const resBad = createMockRes();
    await subscribeNewsletter({ body: { email: 'invalid' } } as Request, resBad);
    expect(resBad.status).toHaveBeenCalledWith(400);

    vi.mocked(PublicService.subscribeNewsletter).mockResolvedValueOnce({
      success: false,
      message: 'Already subscribed!',
    });
    const resDup = createMockRes();
    await subscribeNewsletter({ body: { email: 'a@b.com' } } as Request, resDup);
    expect(resDup.status).toHaveBeenCalledWith(400);

    vi.mocked(PublicService.subscribeNewsletter).mockResolvedValueOnce({
      success: true,
      message: 'Welcome to the family!',
    });
    const resOk = createMockRes();
    await subscribeNewsletter({ body: { email: 'a@b.com' } } as Request, resOk);
    expect(resOk.send).toHaveBeenCalledWith({
      success: true,
      message: 'Welcome to the family!',
    });

    vi.mocked(PublicService.subscribeNewsletter).mockRejectedValueOnce(new Error('fail'));
    const resErr = createMockRes();
    await subscribeNewsletter({ body: { email: 'a@b.com' } } as Request, resErr);
    expect(resErr.status).toHaveBeenCalledWith(500);

    vi.mocked(PublicService.getNewsletterSubscribers).mockResolvedValueOnce([{ email: 'a@b.com' }]);
    const resList = createMockRes();
    await getNewsletterSubscribers({} as Request, resList);
    expect(resList.send).toHaveBeenCalledWith({ success: true, data: [{ email: 'a@b.com' }] });
    vi.mocked(PublicService.getNewsletterSubscribers).mockRejectedValueOnce(new Error('fail'));
    const resListErr = createMockRes();
    await getNewsletterSubscribers({} as Request, resListErr);
    expect(resListErr.status).toHaveBeenCalledWith(500);
  });

  it('merchantApplicationSchema validates payloads and applyMerchant derives email from verified token context', async () => {
    expect(
      merchantApplicationSchema.safeParse({
        body: {
          businessName: 'City Shop',
          address: '12 Main Rd',
          district: 'Dhaka',
          phone: '01711111111',
        },
      }).success,
    ).toBe(true);

    // Missing required fields
    expect(merchantApplicationSchema.safeParse({ body: { businessName: 'City Shop' } }).success).toBe(
      false,
    );
    // Client-supplied email is rejected by strict schema
    expect(
      merchantApplicationSchema.safeParse({
        body: {
          businessName: 'City Shop',
          address: '12 Main Rd',
          district: 'Dhaka',
          phone: '01711111111',
          email: 'shop@g.com',
        },
      }).success,
    ).toBe(false);
    // Incorrect field types
    expect(
      merchantApplicationSchema.safeParse({
        body: {
          businessName: 123,
          address: '12 Main Rd',
          district: 'Dhaka',
          phone: 1711111111,
        },
      }).success,
    ).toBe(false);
    // Unknown fields rejected
    expect(
      merchantApplicationSchema.safeParse({
        body: {
          businessName: 'City Shop',
          address: '12 Main Rd',
          district: 'Dhaka',
          phone: '01711111111',
          status: 'approved',
        },
      }).success,
    ).toBe(false);

    // Client-supplied email in body cannot impersonate another user
    vi.mocked(PublicService.applyMerchant).mockResolvedValueOnce({
      success: true,
      message: 'Application submitted successfully and is pending approval.',
      merchantId: 'm1' as never,
    });
    const resImpersonate = createMockRes();
    await applyMerchant(
      {
        body: {
          businessName: 'City Shop',
          address: '12 Main Rd',
          district: 'Dhaka',
          phone: '01711111111',
          email: 'victim@g.com',
        },
        user: { email: 'real@g.com' },
      } as Request,
      resImpersonate,
    );
    expect(PublicService.applyMerchant).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'real@g.com' }),
    );
    expect(resImpersonate.status).toHaveBeenCalledWith(201);
  });

  it('applyMerchant, getMerchantProfile, and getMerchantStats handle auth, 400/404/201/200, and 500', async () => {
    const resNoEmail = createMockRes();
    await applyMerchant({ body: {}, user: {} } as Request, resNoEmail);
    expect(resNoEmail.status).toHaveBeenCalledWith(400);

    vi.mocked(PublicService.applyMerchant).mockResolvedValueOnce({
      success: false,
      message: 'A merchant application already exists for this email.',
    });
    const resDup = createMockRes();
    await applyMerchant(
      { body: { businessName: 'Shop' }, user: { email: 'm@g.com' } } as Request,
      resDup,
    );
    expect(resDup.status).toHaveBeenCalledWith(400);

    vi.mocked(PublicService.applyMerchant).mockResolvedValueOnce({
      success: true,
      message: 'Application submitted successfully and is pending approval.',
      merchantId: 'm1' as never,
    });
    const resCreated = createMockRes();
    await applyMerchant(
      { body: { businessName: 'Shop' }, user: { email: 'm@g.com' } } as Request,
      resCreated,
    );
    expect(resCreated.status).toHaveBeenCalledWith(201);

    vi.mocked(PublicService.applyMerchant).mockRejectedValueOnce(new Error('fail'));
    const resApplyErr = createMockRes();
    await applyMerchant(
      { body: { businessName: 'Shop' }, user: { email: 'm@g.com' } } as Request,
      resApplyErr,
    );
    expect(resApplyErr.status).toHaveBeenCalledWith(500);

    vi.mocked(PublicService.getMerchantProfile).mockResolvedValueOnce(null);
    const resProf404 = createMockRes();
    await getMerchantProfile({ user: { email: 'm@g.com' } } as Request, resProf404);
    expect(resProf404.status).toHaveBeenCalledWith(404);

    vi.mocked(PublicService.getMerchantProfile).mockResolvedValueOnce({ businessName: 'Shop' } as never);
    const resProfOk = createMockRes();
    await getMerchantProfile({ user: { email: 'm@g.com' } } as Request, resProfOk);
    expect(resProfOk.send).toHaveBeenCalledWith({ success: true, data: { businessName: 'Shop' } });

    vi.mocked(PublicService.getMerchantProfile).mockRejectedValueOnce(new Error('fail'));
    const resProfErr = createMockRes();
    await getMerchantProfile({ user: { email: 'm@g.com' } } as Request, resProfErr);
    expect(resProfErr.status).toHaveBeenCalledWith(500);

    vi.mocked(PublicService.getMerchantStats).mockResolvedValueOnce(null);
    const resStats404 = createMockRes();
    await getMerchantStats({ user: { email: 'm@g.com' } } as Request, resStats404);
    expect(resStats404.status).toHaveBeenCalledWith(404);

    vi.mocked(PublicService.getMerchantStats).mockResolvedValueOnce({ totalBookings: 2 } as never);
    const resStatsOk = createMockRes();
    await getMerchantStats({ user: { email: 'm@g.com' } } as Request, resStatsOk);
    expect(resStatsOk.send).toHaveBeenCalledWith({ success: true, stats: { totalBookings: 2 } });

    vi.mocked(PublicService.getMerchantStats).mockRejectedValueOnce(new Error('fail'));
    const resStatsErr = createMockRes();
    await getMerchantStats({ user: { email: 'm@g.com' } } as Request, resStatsErr);
    expect(resStatsErr.status).toHaveBeenCalledWith(500);
  });

  it('createLandingItem, updateLandingItem, and deleteLandingItem handle module/field resolution, uploads, 400, 404, and 500', async () => {
    vi.mocked(uploadToCloudinary).mockResolvedValueOnce('https://cdn.example/logo.png');
    vi.mocked(PublicService.createLandingItem).mockResolvedValueOnce({ _id: 'id-1' } as never);
    const resCreate = createMockRes();
    await createLandingItem(
      {
        path: '/landing/partners',
        body: { name: 'Partner A' },
        file: { buffer: Buffer.from('logo') },
      } as unknown as Request,
      resCreate,
    );
    expect(uploadToCloudinary).toHaveBeenCalledWith(expect.any(Object), 'gram2city/partners');
    expect(PublicService.createLandingItem).toHaveBeenCalledWith('partners', {
      name: 'Partner A',
      logo: 'https://cdn.example/logo.png',
    });
    expect(resCreate.send).toHaveBeenCalledWith({
      success: true,
      data: { name: 'Partner A', logo: 'https://cdn.example/logo.png', _id: 'id-1' },
    });

    vi.mocked(PublicService.createLandingItem).mockRejectedValueOnce(new Error('Create fail'));
    const resCreateErr = createMockRes();
    await createLandingItem({ path: '/landing/process-steps', body: {} } as Request, resCreateErr);
    expect(resCreateErr.status).toHaveBeenCalledWith(500);

    vi.mocked(PublicService.updateLandingItem).mockResolvedValueOnce({
      success: false,
      statusCode: 400,
      message: 'Invalid item ID',
      matchedCount: 0,
    } as never);
    const resUpd400 = createMockRes();
    await updateLandingItem(
      { path: '/landing/banners/bad', params: { id: 'bad' }, body: { title: 'B' } } as unknown as Request,
      resUpd400,
    );
    expect(resUpd400.status).toHaveBeenCalledWith(400);

    vi.mocked(PublicService.updateLandingItem).mockResolvedValueOnce({ matchedCount: 0 } as never);
    const resUpd404 = createMockRes();
    await updateLandingItem(
      { path: '/landing/banners/123', params: { id: '123' }, body: { _id: 'x', title: 'B' } } as unknown as Request,
      resUpd404,
    );
    expect(resUpd404.status).toHaveBeenCalledWith(404);

    vi.mocked(uploadToCloudinary).mockResolvedValueOnce('https://cdn.example/banner.png');
    vi.mocked(PublicService.updateLandingItem).mockResolvedValueOnce({ matchedCount: 1 } as never);
    const resUpdOk = createMockRes();
    await updateLandingItem(
      {
        path: '/landing/banners/123',
        params: { id: '123' },
        body: { title: 'B' },
        file: { buffer: Buffer.from('img') },
      } as unknown as Request,
      resUpdOk,
    );
    expect(resUpdOk.send).toHaveBeenCalledWith({ success: true, message: 'Item updated' });

    vi.mocked(PublicService.updateLandingItem).mockRejectedValueOnce(new Error('Update fail'));
    const resUpdErr = createMockRes();
    await updateLandingItem(
      { path: '/landing/banners/123', params: { id: '123' }, body: {} } as unknown as Request,
      resUpdErr,
    );
    expect(resUpdErr.status).toHaveBeenCalledWith(500);

    vi.mocked(PublicService.deleteLandingItem).mockResolvedValueOnce({
      success: false,
      statusCode: 400,
      message: 'Invalid item ID',
      deletedCount: 0,
    } as never);
    const resDel400 = createMockRes();
    await deleteLandingItem(
      { path: '/landing/banners/bad', params: { id: 'bad' } } as unknown as Request,
      resDel400,
    );
    expect(resDel400.status).toHaveBeenCalledWith(400);

    vi.mocked(PublicService.deleteLandingItem).mockResolvedValueOnce({ deletedCount: 0 } as never);
    const resDel404 = createMockRes();
    await deleteLandingItem(
      { path: '/landing/banners/123', params: { id: '123' } } as unknown as Request,
      resDel404,
    );
    expect(resDel404.status).toHaveBeenCalledWith(404);

    vi.mocked(PublicService.deleteLandingItem).mockResolvedValueOnce({ deletedCount: 1 } as never);
    const resDelOk = createMockRes();
    await deleteLandingItem(
      { path: '/landing/banners/123', params: { id: '123' } } as unknown as Request,
      resDelOk,
    );
    expect(resDelOk.send).toHaveBeenCalledWith({ success: true, message: 'Item deleted' });

    vi.mocked(PublicService.deleteLandingItem).mockRejectedValueOnce(new Error('Delete fail'));
    const resDelErr = createMockRes();
    await deleteLandingItem(
      { path: '/landing/banners/123', params: { id: '123' } } as unknown as Request,
      resDelErr,
    );
    expect(resDelErr.status).toHaveBeenCalledWith(500);
  });
});
