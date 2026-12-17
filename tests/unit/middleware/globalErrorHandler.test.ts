import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { globalErrorHandler } from '../../../src/middleware/globalErrorHandler';
import { config } from '../../../src/config';

const createMockRes = () => {
  const res = {
    status: vi.fn(),
    send: vi.fn(),
  };
  res.status.mockReturnValue(res);
  res.send.mockReturnValue(res);
  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
  };
};

describe('globalErrorHandler middleware', () => {
  const req = {} as Request;
  const next = vi.fn() as unknown as NextFunction;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('uses provided status and message and hides error detail outside development', () => {
    const res = createMockRes();
    const err = Object.assign(new Error('Parcel not found'), { status: 404 });

    globalErrorHandler(err, req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith({
      success: false,
      message: 'Parcel not found',
      error: undefined,
    });
  });

  it('defaults to status 500 and generic message when error fields are missing', () => {
    const res = createMockRes();

    globalErrorHandler({}, req, res, next);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.send).toHaveBeenCalledWith({
      success: false,
      message: 'A server error occurred. Please try again later.',
      error: undefined,
    });
  });

  it('exposes error message when NODE_ENV is development', () => {
    const originalEnv = config.NODE_ENV;
    config.NODE_ENV = 'development';

    try {
      const res = createMockRes();
      const err = Object.assign(new Error('Database timeout'), { status: 503 });

      globalErrorHandler(err, req, res, next);

      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Database timeout',
        error: 'Database timeout',
      });
    } finally {
      config.NODE_ENV = originalEnv;
    }
  });
});
