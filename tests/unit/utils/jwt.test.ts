import { describe, it, expect } from 'vitest';
import jwt from 'jsonwebtoken';
import { generateJWT, verifyJWT, type JWTPayload } from '../../../src/utils/jwt';

describe('JWT utilities', () => {
  const samplePayload: JWTPayload = {
    email: 'rider@gram2city.com',
    role: 'rider',
    uid: 'firebase-uid-123',
  };

  it('generates a valid JWT and verifies it back to the original payload', () => {
    const token = generateJWT(samplePayload);

    expect(typeof token).toBe('string');
    expect(token.split('.')).toHaveLength(3);

    const decoded = verifyJWT(token);
    expect(decoded.email).toBe(samplePayload.email);
    expect(decoded.role).toBe(samplePayload.role);
    expect(decoded.uid).toBe(samplePayload.uid);
  });

  it('throws when verifying a malformed token', () => {
    expect(() => verifyJWT('not.a.valid.jwt')).toThrow();
    expect(() => verifyJWT('')).toThrow();
  });

  it('throws when verifying a token signed with a different secret', () => {
    const foreignToken = jwt.sign(samplePayload, 'completely_wrong_secret', { expiresIn: '1h' });
    expect(() => verifyJWT(foreignToken)).toThrow();
  });

  it('throws when verifying an expired token', () => {
    const secret = process.env.JWT_SECRET as string;
    const expiredToken = jwt.sign(samplePayload, secret, { expiresIn: -10 });
    expect(() => verifyJWT(expiredToken)).toThrow(/expired/i);
  });
});
