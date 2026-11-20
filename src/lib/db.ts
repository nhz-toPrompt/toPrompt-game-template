import mongoose from 'mongoose';

type MongooseCache = { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };
const globalWithCache = globalThis as typeof globalThis & { mongoose?: MongooseCache };

const cached: MongooseCache = (globalWithCache.mongoose ??= { conn: null, promise: null });

/** Importing this file never throws; the env check happens on first connect. */
export async function connectDB() {
  if (cached.conn) return cached.conn;
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI environment variable is not set');
  if (!cached.promise) {
    cached.promise = mongoose.connect(uri).then((m) => m);
  }
  try {
    cached.conn = await cached.promise;
  } catch (err) {
    cached.promise = null; // allow a retry after a failed connect
    throw err;
  }
  return cached.conn;
}
