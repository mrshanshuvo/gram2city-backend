import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import admin from 'firebase-admin';
import {
  verifyFBToken,
  verifyOnboardingToken,
  verifyAdmin,
  verifyMerchant,
  verifyRider,
} from '../../../src/middleware/auth';
import { generateJWT } from '../../../src/utils/jwt';
import { usersCollection, merchantsCollection, ridersCollection } from '../../../src/db/db';

vi.mock('../../../src/db/db', () => ({
  usersCollection: { findOne: vi.fn() },
  merchantsCollection: { findOne: vi.fn() },
  ridersCollection: { findOne: vi.fn() },
}));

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

describe('auth middleware', () => {
  let next: NextFunction;

  beforeEach(() => {
    next = vi.fn() as unknown as NextFunction;
    vi.clearAllMocks();
  });

  describe('verifyFBToken', () => {
    it('returns 401 when Authorization header is missing', async () => {
      const req = { headers: {} } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Unauthorized: No token provided',
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when Authorization header has an empty Bearer token', async () => {
      const req = { headers: { authorization: 'Bearer   ' } } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Unauthorized: Invalid token format',
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('authenticates a valid JWT for an active DB user without calling Firebase Admin', async () => {
      const token = generateJWT({ email: 'user@gram2city.com', role: 'user', uid: 'u1' });
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'user@gram2city.com',
        role: 'user',
        status: 'active',
      } as never);
      const req = { headers: { authorization: `Bearer ${token}` } } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(usersCollection.findOne).toHaveBeenCalledWith({ email: 'user@gram2city.com' });
      expect(req.user).toMatchObject({ email: 'user@gram2city.com', role: 'user', uid: 'u1' });
      expect(admin.auth().verifyIdToken).not.toHaveBeenCalled();
    });

    it('strips duplicate Bearer prefixes and still verifies JWT', async () => {
      const token = generateJWT({ email: 'dup@gram2city.com', role: 'user' });
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'dup@gram2city.com',
        role: 'user',
        status: 'active',
      } as never);
      const req = { headers: { authorization: `bearer Bearer ${token}` } } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.user).toMatchObject({ email: 'dup@gram2city.com' });
    });

    it('falls back to Firebase verifyIdToken when JWT verification fails', async () => {
      const firebaseDecoded = { email: 'fb@gram2city.com', uid: 'fb-123' };
      vi.mocked(admin.auth().verifyIdToken).mockResolvedValueOnce(firebaseDecoded as never);
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'fb@gram2city.com',
        role: 'user',
        status: 'active',
      } as never);

      const req = { headers: { authorization: 'Bearer firebase-id-token' } } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(admin.auth().verifyIdToken).toHaveBeenCalledWith('firebase-id-token');
      expect(usersCollection.findOne).toHaveBeenCalledWith({ email: 'fb@gram2city.com' });
      expect(req.user).toEqual(firebaseDecoded);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects suspended account using a valid backend JWT with 403', async () => {
      const token = generateJWT({ email: 'suspended@gram2city.com', role: 'user' });
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'suspended@gram2city.com',
        role: 'user',
        status: 'suspended',
      } as never);

      const req = { headers: { authorization: `Bearer ${token}` } } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Forbidden: Account is suspended',
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects suspended account using a valid Firebase ID token with 403', async () => {
      vi.mocked(admin.auth().verifyIdToken).mockResolvedValueOnce({
        email: 'suspended-fb@gram2city.com',
        uid: 'fb-susp',
      } as never);
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'suspended-fb@gram2city.com',
        role: 'user',
        status: 'suspended',
      } as never);

      const req = { headers: { authorization: 'Bearer fb-token' } } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Forbidden: Account is suspended',
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects missing MongoDB user even when Firebase token is valid', async () => {
      vi.mocked(admin.auth().verifyIdToken).mockResolvedValueOnce({
        email: 'ghost@gram2city.com',
        uid: 'fb-ghost',
      } as never);
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce(null as never);

      const req = { headers: { authorization: 'Bearer fb-ghost-token' } } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Forbidden: User account not found',
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when verified token does not contain an email', async () => {
      const token = generateJWT({ email: '', role: 'user' });
      const req = { headers: { authorization: `Bearer ${token}` } } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Unauthorized' });
      expect(usersCollection.findOne).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 401 when both JWT and Firebase verification fail', async () => {
      vi.mocked(admin.auth().verifyIdToken).mockRejectedValueOnce(new Error('Invalid token'));

      const req = { headers: { authorization: 'Bearer invalid-token' } } as Request;
      const res = createMockRes();

      await verifyFBToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Unauthorized',
      });
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('verifyOnboardingToken', () => {
    it('allows a valid Firebase token for a new user with no MongoDB record', async () => {
      const firebaseDecoded = { email: 'newfb@gram2city.com', uid: 'fb-new-1' };
      vi.mocked(admin.auth().verifyIdToken).mockResolvedValueOnce(firebaseDecoded as never);
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce(null as never);

      const req = { headers: { authorization: 'Bearer valid-fb-token' } } as Request;
      const res = createMockRes();

      await verifyOnboardingToken(req, res, next);

      expect(admin.auth().verifyIdToken).toHaveBeenCalledWith('valid-fb-token');
      expect(usersCollection.findOne).toHaveBeenCalledWith({ email: 'newfb@gram2city.com' });
      expect(req.user).toEqual(firebaseDecoded);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects an invalid Firebase token with 401', async () => {
      vi.mocked(admin.auth().verifyIdToken).mockRejectedValueOnce(new Error('Invalid token'));

      const req = { headers: { authorization: 'Bearer bad-fb-token' } } as Request;
      const res = createMockRes();

      await verifyOnboardingToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Unauthorized' });
      expect(usersCollection.findOne).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects an existing suspended user trying to onboard or sync with 403', async () => {
      vi.mocked(admin.auth().verifyIdToken).mockResolvedValueOnce({
        email: 'suspended@gram2city.com',
        uid: 'fb-susp-1',
      } as never);
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'suspended@gram2city.com',
        status: 'suspended',
      } as never);

      const req = { headers: { authorization: 'Bearer susp-fb-token' } } as Request;
      const res = createMockRes();

      await verifyOnboardingToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Forbidden: Account is suspended',
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('allows an existing active user to synchronize', async () => {
      vi.mocked(admin.auth().verifyIdToken).mockResolvedValueOnce({
        email: 'active@gram2city.com',
        uid: 'fb-active-1',
      } as never);
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        email: 'active@gram2city.com',
        status: 'active',
        role: 'user',
      } as never);

      const req = { headers: { authorization: 'Bearer active-fb-token' } } as Request;
      const res = createMockRes();

      await verifyOnboardingToken(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe('verifyAdmin', () => {
    it('calls next() when user role is admin or superAdmin', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'admin' } as never);
      const req1 = { user: { email: 'admin@gram2city.com' } } as Request;
      const res1 = createMockRes();
      await verifyAdmin(req1, res1, next);
      expect(next).toHaveBeenCalledTimes(1);

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'superAdmin' } as never);
      const req2 = { user: { email: 'super@gram2city.com' } } as Request;
      const res2 = createMockRes();
      await verifyAdmin(req2, res2, next);
      expect(next).toHaveBeenCalledTimes(2);
    });

    it('returns 403 when user is not admin', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'user' } as never);
      const req = { user: { email: 'user@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyAdmin(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Forbidden' });
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 403 when user record does not exist', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce(null as never);
      const req = { user: { email: 'missing@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyAdmin(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Forbidden' });
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('verifyMerchant', () => {
    it('allows users with merchant role', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'merchant' } as never);
      const req = { user: { email: 'merchant@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyMerchant(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(merchantsCollection.findOne).not.toHaveBeenCalled();
    });

    it('allows admin users who also have a merchant profile', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'admin' } as never);
      vi.mocked(merchantsCollection.findOne).mockResolvedValueOnce({
        email: 'admin@gram2city.com',
      } as never);
      const req = { user: { email: 'admin@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyMerchant(req, res, next);

      expect(merchantsCollection.findOne).toHaveBeenCalledWith({ email: 'admin@gram2city.com' });
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('returns 403 for admin without merchant profile or regular user', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'admin' } as never);
      vi.mocked(merchantsCollection.findOne).mockResolvedValueOnce(null as never);
      const req = { user: { email: 'admin@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyMerchant(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Merchant access required',
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 403 when user record does not exist', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce(null as never);
      const req = { user: { email: 'missing@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyMerchant(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Merchant access required',
      });
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('verifyRider', () => {
    it('returns 401 when authenticated email is missing', async () => {
      const req = { user: {} } as Request;
      const res = createMockRes();

      await verifyRider(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({ success: false, message: 'Unauthorized' });
      expect(next).not.toHaveBeenCalled();
    });

    it('allows active users with rider role and approved rider profile', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        role: 'rider',
        status: 'active',
      } as never);
      vi.mocked(ridersCollection.findOne).mockResolvedValueOnce({
        email: 'rider@gram2city.com',
        status: 'approved',
      } as never);
      const req = { user: { email: 'rider@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyRider(req, res, next);

      expect(ridersCollection.findOne).toHaveBeenCalledWith({ email: 'rider@gram2city.com' });
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects suspended riders with 403', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        role: 'rider',
        status: 'suspended',
      } as never);
      const req = { user: { email: 'susp-rider@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyRider(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Rider access required',
      });
      expect(ridersCollection.findOne).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects riders whose rider profile is missing, pending, or rejected', async () => {
      for (const profile of [null, { status: 'pending' }, { status: 'rejected' }]) {
        vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
          role: 'rider',
          status: 'active',
        } as never);
        vi.mocked(ridersCollection.findOne).mockResolvedValueOnce(profile as never);
        const req = { user: { email: 'rider@gram2city.com' } } as Request;
        const res = createMockRes();

        await verifyRider(req, res, next);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.send).toHaveBeenCalledWith({
          success: false,
          message: 'Approved rider profile required',
        });
      }
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects admin and superAdmin even if an approved rider profile exists', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        role: 'admin',
        status: 'active',
      } as never);
      vi.mocked(ridersCollection.findOne).mockResolvedValueOnce({
        email: 'admin@gram2city.com',
        status: 'approved',
      } as never);
      const resAdmin = createMockRes();
      await verifyRider({ user: { email: 'admin@gram2city.com' } } as Request, resAdmin, next);
      expect(resAdmin.status).toHaveBeenCalledWith(403);

      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({
        role: 'superAdmin',
        status: 'active',
      } as never);
      const resSuper = createMockRes();
      await verifyRider({ user: { email: 'super@gram2city.com' } } as Request, resSuper, next);
      expect(resSuper.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 403 when user is not a rider', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce({ role: 'user' } as never);
      const req = { user: { email: 'user@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyRider(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Rider access required',
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 403 when user record does not exist', async () => {
      vi.mocked(usersCollection.findOne).mockResolvedValueOnce(null as never);
      const req = { user: { email: 'missing@gram2city.com' } } as Request;
      const res = createMockRes();

      await verifyRider(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith({
        success: false,
        message: 'Rider access required',
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('propagates database errors instead of granting access', async () => {
      vi.mocked(usersCollection.findOne).mockRejectedValueOnce(new Error('DB connection lost'));
      const req = { user: { email: 'rider@gram2city.com' } } as Request;
      const res = createMockRes();

      await expect(verifyRider(req, res, next)).rejects.toThrow('DB connection lost');
      expect(next).not.toHaveBeenCalled();
    });
  });
});
