import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Request, Response } from 'express';

vi.mock('../../../src/modules/finance/finance.service', () => ({
  FinanceService: {
    getPaymentHistory: vi.fn(),
    createPaymentIntent: vi.fn(),
    recordPayment: vi.fn(),
    getCashoutHistory: vi.fn(),
  },
}));

vi.mock('../../../src/db/models', () => ({
  UserModel: {
    findOne: vi.fn(),
  },
}));

import { FinanceService } from '../../../src/modules/finance/finance.service';
import { UserModel } from '../../../src/db/models';
import { paymentSchema } from '../../../src/modules/finance/finance.schema';
import {
  getPaymentHistory,
  createPaymentIntent,
  recordPayment,
  getCashoutHistory,
} from '../../../src/modules/finance/finance.controller';

const createMockRes = () => {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
};

describe('FinanceController & FinanceSchema', () => {
  const userEmail = 'user@gram2city.com';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('paymentSchema validates positive amount and required parcelId', () => {
    expect(
      paymentSchema.safeParse({
        body: { parcelId: 'p-1', amount: 150, paymentMethod: 'card', transactionId: 'tx-1' },
      }).success,
    ).toBe(true);
    expect(paymentSchema.safeParse({ body: { parcelId: '', amount: 150 } }).success).toBe(false);
    expect(paymentSchema.safeParse({ body: { parcelId: 'p-1', amount: 0 } }).success).toBe(false);
  });

  it('getPaymentHistory returns user payments and 500 on error', async () => {
    vi.mocked(FinanceService.getPaymentHistory).mockResolvedValueOnce([{ amount: 100 }] as never);
    const res = createMockRes();
    await getPaymentHistory({ user: { email: userEmail } } as Request, res);
    expect(FinanceService.getPaymentHistory).toHaveBeenCalledWith(userEmail);
    expect(res.send).toHaveBeenCalledWith({ success: true, data: [{ amount: 100 }] });

    vi.mocked(FinanceService.getPaymentHistory).mockRejectedValueOnce(new Error('DB fail'));
    const resErr = createMockRes();
    await getPaymentHistory({ user: { email: userEmail } } as Request, resErr);
    expect(resErr.status).toHaveBeenCalledWith(500);
  });

  it('createPaymentIntent returns clientSecret and 500 on error', async () => {
    vi.mocked(FinanceService.createPaymentIntent).mockResolvedValueOnce('sec_123');
    const res = createMockRes();
    await createPaymentIntent(
      { user: { email: userEmail }, body: { amount: 250, parcelId: 'p-1' } } as Request,
      res,
    );
    expect(FinanceService.createPaymentIntent).toHaveBeenCalledWith(250, 'p-1', userEmail);
    expect(res.json).toHaveBeenCalledWith({ clientSecret: 'sec_123' });

    vi.mocked(FinanceService.createPaymentIntent).mockRejectedValueOnce(new Error('Stripe fail'));
    const resErr = createMockRes();
    await createPaymentIntent(
      { user: { email: userEmail }, body: { amount: 250, parcelId: 'p-1' } } as Request,
      resErr,
    );
    expect(resErr.status).toHaveBeenCalledWith(500);
    expect(resErr.json).toHaveBeenCalledWith({ success: false, message: 'Stripe fail' });
  });

  it('recordPayment validates required fields, handles service failure (400), success, and 500', async () => {
    const resMissing = createMockRes();
    await recordPayment(
      { user: { email: userEmail }, body: { parcelId: 'p-1' } } as Request,
      resMissing,
    );
    expect(resMissing.status).toHaveBeenCalledWith(400);
    expect(FinanceService.recordPayment).not.toHaveBeenCalled();

    vi.mocked(FinanceService.recordPayment).mockResolvedValueOnce({
      success: false,
      message: 'Already paid',
    });
    const resFail = createMockRes();
    await recordPayment(
      {
        user: { email: userEmail },
        body: { parcelId: 'p-1', transactionId: 'tx-1', amount: 100, paymentMethod: 'card' },
      } as Request,
      resFail,
    );
    expect(resFail.status).toHaveBeenCalledWith(400);

    vi.mocked(FinanceService.recordPayment).mockResolvedValueOnce({
      success: true,
      message: 'Payment recorded',
    });
    const resOk = createMockRes();
    await recordPayment(
      {
        user: { email: userEmail },
        body: { parcelId: 'p-1', transactionId: 'tx-1', amount: 100, paymentMethod: 'card' },
      } as Request,
      resOk,
    );
    expect(resOk.send).toHaveBeenCalledWith({ success: true, message: 'Payment recorded' });

    vi.mocked(FinanceService.recordPayment).mockRejectedValueOnce(new Error('DB fail'));
    const resErr = createMockRes();
    await recordPayment(
      {
        user: { email: userEmail },
        body: { parcelId: 'p-1', transactionId: 'tx-1', amount: 100 },
      } as Request,
      resErr,
    );
    expect(resErr.status).toHaveBeenCalledWith(500);
  });

  it('getCashoutHistory enforces ownership for riders, allows admin/superAdmin, and rejects missing/malformed identity', async () => {
    // Missing authenticated identity -> 401
    const resUnauth = createMockRes();
    await getCashoutHistory({ query: { rider_email: 'rider@g.com' } } as unknown as Request, resUnauth);
    expect(resUnauth.status).toHaveBeenCalledWith(401);

    // Missing rider_email -> 400
    const resMissing = createMockRes();
    await getCashoutHistory({ user: { email: 'rider@g.com' }, query: {} } as Request, resMissing);
    expect(resMissing.status).toHaveBeenCalledWith(400);

    // Malformed rider_email -> 400
    const resMalformed = createMockRes();
    await getCashoutHistory(
      { user: { email: 'rider@g.com' }, query: { rider_email: 'not-an-email' } } as unknown as Request,
      resMalformed,
    );
    expect(resMalformed.status).toHaveBeenCalledWith(400);

    // Missing DB user -> 403
    vi.mocked(UserModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce(null),
    } as never);
    const resNoActor = createMockRes();
    await getCashoutHistory(
      { user: { email: 'rider@g.com' }, query: { rider_email: 'rider@g.com' } } as unknown as Request,
      resNoActor,
    );
    expect(resNoActor.status).toHaveBeenCalledWith(403);

    // Suspended DB user -> 403
    vi.mocked(UserModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ email: 'rider@g.com', role: 'rider', status: 'suspended' }),
    } as never);
    const resSuspended = createMockRes();
    await getCashoutHistory(
      { user: { email: 'rider@g.com' }, query: { rider_email: 'rider@g.com' } } as unknown as Request,
      resSuspended,
    );
    expect(resSuspended.status).toHaveBeenCalledWith(403);

    // Rider accesses own history (normalized case/whitespace)
    vi.mocked(UserModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ email: 'rider@g.com', role: 'rider' }),
    } as never);
    vi.mocked(FinanceService.getCashoutHistory).mockResolvedValueOnce({
      success: true,
      data: [{ amount: 500 }],
    } as never);
    const resOwn = createMockRes();
    await getCashoutHistory(
      { user: { email: '  Rider@G.com ' }, query: { rider_email: 'rider@g.com' } } as unknown as Request,
      resOwn,
    );
    expect(UserModel.findOne).toHaveBeenCalledWith({ email: 'rider@g.com' });
    expect(FinanceService.getCashoutHistory).toHaveBeenCalledWith('rider@g.com');
    expect(resOwn.send).toHaveBeenCalledWith({ success: true, data: [{ amount: 500 }] });

    // Rider attempts another rider's history (query param cannot override auth identity) -> 403
    vi.mocked(UserModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ email: 'rider@g.com', role: 'rider' }),
    } as never);
    const resIdor = createMockRes();
    await getCashoutHistory(
      { user: { email: 'rider@g.com' }, query: { rider_email: 'other@g.com' } } as unknown as Request,
      resIdor,
    );
    expect(resIdor.status).toHaveBeenCalledWith(403);
    expect(FinanceService.getCashoutHistory).toHaveBeenCalledTimes(1);

    // Admin accesses another rider's history
    vi.mocked(UserModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ email: 'admin@g.com', role: 'admin' }),
    } as never);
    vi.mocked(FinanceService.getCashoutHistory).mockResolvedValueOnce({
      success: true,
      data: [{ amount: 300 }],
    } as never);
    const resAdmin = createMockRes();
    await getCashoutHistory(
      { user: { email: 'admin@g.com' }, query: { rider_email: 'other@g.com' } } as unknown as Request,
      resAdmin,
    );
    expect(FinanceService.getCashoutHistory).toHaveBeenCalledWith('other@g.com');
    expect(resAdmin.send).toHaveBeenCalledWith({ success: true, data: [{ amount: 300 }] });

    // SuperAdmin accesses another rider's history
    vi.mocked(UserModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockResolvedValueOnce({ email: 'super@g.com', role: 'superAdmin' }),
    } as never);
    vi.mocked(FinanceService.getCashoutHistory).mockResolvedValueOnce({
      success: true,
      data: [{ amount: 900 }],
    } as never);
    const resSuper = createMockRes();
    await getCashoutHistory(
      { user: { email: 'super@g.com' }, query: { rider_email: 'other@g.com' } } as unknown as Request,
      resSuper,
    );
    expect(FinanceService.getCashoutHistory).toHaveBeenCalledWith('other@g.com');
    expect(resSuper.send).toHaveBeenCalledWith({ success: true, data: [{ amount: 900 }] });

    // Unexpected DB error -> 500
    vi.mocked(UserModel.findOne).mockReturnValueOnce({
      lean: vi.fn().mockRejectedValueOnce(new Error('DB fail')),
    } as never);
    const resErr = createMockRes();
    await getCashoutHistory(
      { user: { email: 'rider@g.com' }, query: { rider_email: 'rider@g.com' } } as unknown as Request,
      resErr,
    );
    expect(resErr.status).toHaveBeenCalledWith(500);
  });
});
