import { vi } from 'vitest';

// Establish safe test environment variables before any application modules load.
// Setting these before dotenv/config runs prevents local .env values from taking effect.
const dummyServiceAccount = Buffer.from(
  JSON.stringify({
    type: 'service_account',
    project_id: 'gram2city-test',
    private_key_id: 'test-key-id',
    private_key: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n',
    client_email: 'test@gram2city-test.iam.gserviceaccount.com',
    client_id: '1234567890',
  }),
).toString('base64');

process.env.NODE_ENV = 'test';
process.env.PORT = '5000';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
process.env.DB_NAME = 'gram2city_test';
process.env.FB_SERVICE_KEY = dummyServiceAccount;
process.env.FB_WEB_API_KEY = 'test-firebase-web-api-key';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy_key_for_unit_tests';
process.env.STRIPE_CURRENCY = 'usd';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
process.env.CLOUDINARY_API_KEY = 'test-cloudinary-key';
process.env.CLOUDINARY_API_SECRET = 'test-cloudinary-secret';
process.env.JWT_SECRET = 'test_jwt_secret_key_for_unit_tests';

// Prevent external SDK initialization in unit tests
vi.mock('firebase-admin', () => {
  const verifyIdToken = vi.fn();
  const getUserByEmail = vi.fn();
  const deleteUser = vi.fn();
  const authMock = vi.fn(() => ({
    verifyIdToken,
    getUserByEmail,
    deleteUser,
  }));

  return {
    default: {
      apps: [],
      initializeApp: vi.fn(),
      credential: {
        cert: vi.fn((sa: unknown) => sa),
      },
      auth: authMock,
    },
  };
});
