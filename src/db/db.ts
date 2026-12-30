import mongoose from 'mongoose';
import { MongoClient, ServerApiVersion } from 'mongodb';
import type {
  User,
  Parcel,
  Rider,
  Payment,
  Cashout,
  TrackingUpdate,
  Review,
  Notification,
  ChatMessage,
  Feedback,
  FAQ,
  FAQVote,
  BannerSlide,
  ServiceItem,
  FeatureItem,
  PartnerLogo,
  ProcessStep,
  LandingConfig,
  Avatar,
  Merchant,
  Address,
} from '../types/types';

import { config } from '../config';

// Re-export Mongoose Models
export * from './models';

// ─── MongoDB Client & Mongoose Connection ────────────────────────────────────

const client = new MongoClient(config.MONGODB_URI, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

const db = client.db(config.DB_NAME);

// Native Collection Exports (for compatibility)
export const usersCollection = db.collection<User>('users');
export const parcelCollection = db.collection<Parcel>('parcels');
export const paymentCollection = db.collection<Payment>('payments');
export const ridersCollection = db.collection<Rider>('riders');
export const cashoutsCollection = db.collection<Cashout>('cashouts');
export const trackingCollection = db.collection<TrackingUpdate>('trackings');
export const reviewsCollection = db.collection<Review>('reviews');
export const notificationsCollection = db.collection<Notification>('notifications');
export const auditCollection = db.collection<any>('audit_logs');
export const settingsCollection = db.collection<any>('system_settings');
export const messagesCollection = db.collection<ChatMessage>('messages');
export const feedbackCollection = db.collection<Feedback>('feedback');
export const faqsCollection = db.collection<FAQ>('faqs');
export const faqVotesCollection = db.collection<FAQVote>('faq_votes');
export const bannersCollection = db.collection<BannerSlide>('banners');
export const servicesCollection = db.collection<ServiceItem>('services');
export const featuresCollection = db.collection<FeatureItem>('features');
export const partnersCollection = db.collection<PartnerLogo>('partners');
export const processStepsCollection = db.collection<ProcessStep>('process_steps');
export const landingConfigCollection = db.collection<LandingConfig>('landing_config');
export const avatarsCollection = db.collection<Avatar>('avatars');
export const merchantsCollection = db.collection<Merchant>('merchants');
export const warehousesCollection = db.collection('warehouses');
export const newsletterCollection = db.collection('newsletter');
export const testimonialsCollection = db.collection<any>('testimonials');
export const addressesCollection = db.collection<Address>('addresses');

export const ensureCashoutIndexes = async (collection: Pick<typeof cashoutsCollection, 'createIndex'> = cashoutsCollection) => {
  await collection.createIndex({ rider_email: 1, status: 1 });
  await collection.createIndex(
    { rider_email: 1 },
    {
      name: 'uniq_rider_initializing_cashout',
      unique: true,
      partialFilterExpression: { status: 'initializing' },
    },
  );
  await collection.createIndex(
    { reservation_token: 1 },
    {
      name: 'uniq_cashout_reservation_token',
      unique: true,
      sparse: true,
    },
  );
  await collection.createIndex(
    { rider_email: 1, idempotency_key: 1 },
    {
      name: 'uniq_rider_cashout_idempotency_key',
      unique: true,
      partialFilterExpression: { idempotency_key: { $type: 'string' } },
    },
  );
};

type IndexDescriptor = {
  name?: string;
  key?: Record<string, unknown>;
  unique?: boolean;
  sparse?: boolean;
  partialFilterExpression?: Record<string, unknown>;
};

const isFaqVoteKeyPattern = (key?: Record<string, unknown>): boolean => {
  if (!key) return false;
  const entries = Object.entries(key);
  return (
    entries.length === 2 &&
    entries[0][0] === 'faqId' &&
    entries[0][1] === 1 &&
    entries[1][0] === 'identifier' &&
    entries[1][1] === 1
  );
};

export const ensureSupportIndexes = async (
  collection: Pick<typeof faqVotesCollection, 'createIndex'> &
    Partial<Pick<typeof faqVotesCollection, 'indexes'>> = faqVotesCollection,
) => {
  if (typeof collection.indexes === 'function') {
    const existingIndexes: IndexDescriptor[] = await collection.indexes();
    const matchingIndex = existingIndexes.find((idx) => isFaqVoteKeyPattern(idx.key));

    if (matchingIndex) {
      const hasEquivalentOptions =
        matchingIndex.unique === true &&
        !matchingIndex.sparse &&
        !matchingIndex.partialFilterExpression;

      if (hasEquivalentOptions) {
        return;
      }

      throw new Error(
        `Conflicting faq_votes index "${matchingIndex.name ?? 'unknown'}" on { faqId: 1, identifier: 1 } does not satisfy the required unique constraint and requires manual migration`,
      );
    }
  }

  await collection.createIndex({ faqId: 1, identifier: 1 }, { unique: true });
};

// ─── DB Initialization (Mongoose + Indexing) ──────────────────────────────────
export const initDB = async () => {
  try {
    // Connect Mongoose ODM
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(config.MONGODB_URI, {
        dbName: config.DB_NAME,
      });
      console.log('✅ Mongoose ODM connected successfully');
    }

    const dropIndexIfExists = async (collection: any, indexName: string) => {
      try {
        await collection.dropIndex(indexName);
      } catch {
        // Ignore if index doesn't exist
      }
    };

    const deduplicateCollection = async (collection: any, key: string) => {
      try {
        const duplicates = await collection
          .aggregate([
            {
              $group: {
                _id: `$${key}`,
                ids: { $push: '$_id' },
                count: { $sum: 1 },
              },
            },
            {
              $match: {
                count: { $gt: 1 },
              },
            },
          ])
          .toArray();

        for (const dup of duplicates) {
          const idsToDelete = dup.ids.slice(1);
          await collection.deleteMany({ _id: { $in: idsToDelete } });
        }
      } catch (err) {
        console.error(`Failed to deduplicate collection:`, err);
      }
    };

    const safeCreateIndex = async (collection: any, keys: any, options?: any) => {
      try {
        await collection.createIndex(keys, options);
      } catch (err: any) {
        if (err?.code === 86 || err?.codeName === 'IndexKeySpecsConflict') {
          // If index spec conflicts, drop existing index and recreate
          try {
            const indexName = Object.keys(keys)
              .map((k) => `${k}_1`)
              .join('_');
            await collection.dropIndex(indexName);
            await collection.createIndex(keys, options);
          } catch {
            // ignore fallback error
          }
        }
      }
    };

    // Safely drop old non-unique or conflicting indexes before replacing them
    await dropIndexIfExists(usersCollection, 'email_1');
    await dropIndexIfExists(merchantsCollection, 'email_1');
    await dropIndexIfExists(merchantsCollection, 'userId_1');
    await dropIndexIfExists(ridersCollection, 'email_1');

    // Clean up any invalid null/empty email rider records if present
    await ridersCollection.deleteMany({
      $or: [{ email: null as any }, { email: { $exists: false } }],
    });

    // Deduplicate collections to prevent DuplicateKey index build errors
    await deduplicateCollection(usersCollection, 'email');
    await deduplicateCollection(merchantsCollection, 'email');
    await deduplicateCollection(ridersCollection, 'email');

    // 1. usersCollection
    await safeCreateIndex(usersCollection, { email: 1 }, { unique: true });

    // 2. merchantsCollection
    await safeCreateIndex(merchantsCollection, { email: 1 }, { unique: true });
    await safeCreateIndex(merchantsCollection, { userId: 1 });

    // 3. ridersCollection
    await safeCreateIndex(ridersCollection, { email: 1 }, { unique: true, sparse: true });

    // 4. parcelCollection
    await parcelCollection.createIndex({ trackingId: 1 }, { unique: true });
    await parcelCollection.createIndex({
      assigned_rider_email: 1,
      delivery_status: 1,
    });
    await parcelCollection.createIndex({
      assigned_rider_id: 1,
      delivery_status: 1,
    });
    await parcelCollection.createIndex({ created_by: 1, payment_status: 1 });

    // 5. trackingCollection
    await trackingCollection.createIndex({ trackingId: 1 });

    // 6. payments & cashouts
    await paymentCollection.createIndex({ parcelId: 1 });
    await paymentCollection.createIndex({ email: 1 });
    await ensureCashoutIndexes(cashoutsCollection);

    // 7. reviews, notifications & faq_votes
    await reviewsCollection.createIndex({ rider_email: 1 });
    await notificationsCollection.createIndex({ email: 1, isRead: 1 });
    await ensureSupportIndexes(faqVotesCollection);

    // 8. messages
    await messagesCollection.createIndex({ conversationId: 1, timestamp: 1 });
    await messagesCollection.createIndex({ senderEmail: 1 });
    await messagesCollection.createIndex({ receiverEmail: 1 });

    // 9. addresses
    await addressesCollection.createIndex({ userEmail: 1 });

    console.log('✅ Database indexes & Mongoose models initialized smoothly');
  } catch (error) {
    console.error('❌ Database indexing / Mongoose initialization failed:', error);
    throw error;
  }
};
