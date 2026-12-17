import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { validate } from '../../../src/middleware/validate';

const createMockRes = () => {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
};

describe('validate middleware', () => {
  let next: NextFunction;

  beforeEach(() => {
    next = vi.fn() as unknown as NextFunction;
  });

  it('parses valid body, query, and params, assigns coerced values, and calls next()', async () => {
    const schema = z.object({
      body: z.object({ weight: z.coerce.number().positive(), name: z.string().trim() }),
      query: z.object({ page: z.coerce.number().int().positive() }),
      params: z.object({ id: z.string().min(1) }),
    });

    const req = {
      body: { weight: '3.5', name: '  Book  ' },
      query: { page: '2' },
      params: { id: 'parcel-1' },
    } as unknown as Request;
    const res = createMockRes();

    await validate(schema)(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.body).toEqual({ weight: 3.5, name: 'Book' });
    expect(req.query).toEqual({ page: 2 });
    expect(req.params).toEqual({ id: 'parcel-1' });
    expect(res.status).not.toHaveBeenCalled();
  });

  it('handles a body-only schema without overwriting query or params', async () => {
    const schema = z.object({
      body: z.object({ title: z.string().trim() }),
    });

    const originalQuery = { filter: 'active' };
    const originalParams = { id: '42' };
    const req = {
      body: { title: '  Parcel  ' },
      query: originalQuery,
      params: originalParams,
    } as unknown as Request;
    const res = createMockRes();

    await validate(schema)(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.body).toEqual({ title: 'Parcel' });
    expect(req.query).toBe(originalQuery);
    expect(req.params).toBe(originalParams);
  });

  it('returns 400 with formatted validation issues when ZodError is thrown', async () => {
    const schema = z.object({
      body: z.object({
        email: z.string().email('Invalid email'),
      }),
    });

    const req = { body: { email: 'not-an-email' }, query: {}, params: {} } as unknown as Request;
    const res = createMockRes();

    await validate(schema)(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Validation failed',
      errors: [{ path: ['body', 'email'], message: 'Invalid email' }],
    });
  });

  it('returns 500 when an unexpected non-Zod error occurs during validation', async () => {
    const brokenSchema = {
      parseAsync: vi.fn().mockRejectedValue(new Error('Unexpected parser failure')),
    } as unknown as z.ZodSchema;

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = { body: {}, query: {}, params: {} } as unknown as Request;
    const res = createMockRes();

    await validate(brokenSchema)(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        message: 'Unexpected parser failure',
      }),
    );
    consoleSpy.mockRestore();
  });
});
