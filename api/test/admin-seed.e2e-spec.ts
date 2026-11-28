import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

// Security finding (INT-0): POST /api/v1/admin/seed was unguarded. It is the
// pre-auth bootstrap that creates the roles/capabilities an admin is built
// from, so an AdminGuard is a chicken-and-egg break and would stop every e2e
// beforeAll from seeding. The gate is fail-closed instead: seed runs only when
// ALLOW_SEED=true is explicitly set (jest.setup.ts sets it for the suite), and
// is refused everywhere else — including any environment that forgets to set
// NODE_ENV.
describe('admin/seed gating (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('seeds when ALLOW_SEED is explicitly enabled', async () => {
    await request(app.getHttpServer()).post('/api/v1/admin/seed').expect(201);
  });

  it('refuses POST /api/v1/admin/seed when ALLOW_SEED is not set (fail-closed)', async () => {
    const prev = process.env.ALLOW_SEED;
    delete process.env.ALLOW_SEED;
    try {
      await request(app.getHttpServer()).post('/api/v1/admin/seed').expect(403);
    } finally {
      if (prev === undefined) delete process.env.ALLOW_SEED;
      else process.env.ALLOW_SEED = prev;
    }
  });
});
