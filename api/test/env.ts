import { afterAll } from 'vitest';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://app:app_dev@localhost:5432/app_test';
process.env.REDIS_URL ??= 'redis://localhost:6379/1'; // isolated Redis db for tests
process.env.JWT_ACCESS_SECRET = 'test_secret_test_secret_test_secret_123456';
process.env.ANALYTICS_SERVICE_URL = 'http://127.0.0.1:45871';
process.env.ANALYTICS_SERVICE_TOKEN = 'test-token-0123456789abcdef';
process.env.S3_BUCKET = 'test-bucket'; process.env.S3_ENDPOINT = 'http://127.0.0.1:9000';
process.env.S3_ACCESS_KEY_ID = 'testkey'; process.env.S3_SECRET_ACCESS_KEY = 'testsecret';
process.env.WEBHOOK_SIGNING_SECRET = 'webhook-secret-0123456789';
afterAll(async () => { // close Redis connections so test workers exit cleanly
  (await import('../src/queue/queues')).closeQueues && await (await import('../src/queue/queues')).closeQueues();
  await (await import('../src/realtime/bus')).closeRealtime();
});
