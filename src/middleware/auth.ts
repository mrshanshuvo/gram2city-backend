import { Request, Response, NextFunction } from 'express';
import admin from 'firebase-admin';
import { usersCollection, merchantsCollection, ridersCollection } from '../db/db';

// ─── Token Verification ───────────────────────────────────────────────────────

const createTokenVerifier = ({ allowNewUser }: { allowNewUser: boolean }) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      res.status(401).send({ success: false, message: 'Unauthorized: No token provided' });
      return;
    }

    // Robust token extraction: Remove "Bearer" (case-insensitive) and any leading/trailing spaces
    const token = authHeader
      .replace(/^Bearer\s+/i, '')
      .replace(/^Bearer\s+/i, '')
      .trim();

    if (!token) {
      res.status(401).send({ success: false, message: 'Unauthorized: Invalid token format' });
      return;
    }
    try {
      const { verifyJWT } = await import('../utils/jwt');
      const decodedJwt = verifyJWT(token);
      req.user = decodedJwt as any;
    } catch (jwtErr) {
      try {
        const decoded = await admin.auth().verifyIdToken(token);
        req.user = decoded;
      } catch (error) {
        res.status(401).send({ success: false, message: 'Unauthorized' });
        return;
      }
    }

    const email = req.user?.email;
    if (!email) {
      res.status(401).send({ success: false, message: 'Unauthorized' });
      return;
    }

    const dbUser = await usersCollection.findOne({ email });
    if (dbUser?.status === 'suspended') {
      res.status(403).send({ success: false, message: 'Forbidden: Account is suspended' });
      return;
    }

    if (!dbUser && !allowNewUser) {
      res.status(403).send({ success: false, message: 'Forbidden: User account not found' });
      return;
    }

    return next();
  };
};

export const verifyFBToken = createTokenVerifier({ allowNewUser: false });
export const verifyOnboardingToken = createTokenVerifier({ allowNewUser: true });

// ─── Admin Guard ──────────────────────────────────────────────────────────────

export const verifyAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const email = req.user.email;
  const user = await usersCollection.findOne({ email });
  if (user?.role !== 'admin' && user?.role !== 'superAdmin') {
    res.status(403).send({ success: false, message: 'Forbidden' });
    return;
  }
  next();
};

// ─── Role-Based Guards ────────────────────────────────────────────────────────

export const verifyMerchant = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const email = req.user.email;
  const user = await usersCollection.findOne({ email });

  if (user?.role === 'merchant') {
    return next();
  }

  if (user?.role === 'admin') {
    const merchantProfile = await merchantsCollection.findOne({ email });
    if (merchantProfile) {
      return next();
    }
  }

  res.status(403).send({ success: false, message: 'Merchant access required' });
};

export const verifyRider = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const email = req.user?.email;
  if (!email) {
    res.status(401).send({ success: false, message: 'Unauthorized' });
    return;
  }

  const user = await usersCollection.findOne({ email });
  if (user?.role !== 'rider' || user?.status === 'suspended') {
    res.status(403).send({ success: false, message: 'Rider access required' });
    return;
  }

  const riderProfile = await ridersCollection.findOne({ email });
  if (!riderProfile || riderProfile.status !== 'approved') {
    res.status(403).send({ success: false, message: 'Approved rider profile required' });
    return;
  }

  return next();
};
