import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

// Security finding (INT-0): POST /api/v1/admin/seed was unguarded. It is the
// pre-auth bootstrap that creates the roles/capabilities an admin is built
// from, so an AdminGuard is a chicken-and-egg break and would stop every e2e
// beforeAll from seeding. The correct gate is environment: seed may run in
// dev/test, never in production.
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

  it('seeds in a non-production environment (bootstrap stays open for tests)', async () => {
    await request(app.getHttpServer()).post('/api/v1/admin/seed').expect(201);
  });

  it('refuses POST /api/v1/admin/seed when NODE_ENV=production', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await request(app.getHttpServer()).post('/api/v1/admin/seed').expect(403);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});
