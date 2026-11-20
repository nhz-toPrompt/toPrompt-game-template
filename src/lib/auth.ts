import { randomBytes } from 'crypto';
import jwt from 'jsonwebtoken';

let devSecret: string | null = null;

/**
 * Production: JWT_SECRET is required (throws on first use if missing).
 * Development: falls back to a random per-process secret (tokens die on restart) and warns once.
 */
function getSecret(): string {
  const fromEnv = process.env.JWT_SECRET;
  if (fromEnv) return fromEnv;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is not set');
  }
  if (!devSecret) {
    devSecret = randomBytes(32).toString('hex');
    console.warn('[auth] JWT_SECRET is not set — using a random per-process secret (development only).');
  }
  return devSecret;
}

export interface JWTPayload {
  userId: string;
  email: string;
  iat?: number;
  exp?: number;
}

export function generateToken(payload: Omit<JWTPayload, 'iat' | 'exp'>): string {
  return jwt.sign(payload, getSecret(), { expiresIn: '7d' });
}

export function verifyToken(token: string): JWTPayload {
  return jwt.verify(token, getSecret()) as JWTPayload;
}
