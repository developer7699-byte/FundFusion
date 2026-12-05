import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

describe('Health (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  it('/api/health (GET) reports the service is up', async () => {
    const res = await request(app.getHttpServer()).get('/api/health');
    expect(res.status).toBe(200);
    const body = res.body as { data: { service: string; status: string } };
    expect(body.data.status).toBe('ok');
    expect(body.data.service).toContain('API');
  });

  /** PRD §13.3: a response a user can quote an id from. */
  it('echoes a request id on every response', async () => {
    const res = await request(app.getHttpServer()).get('/api/health');
    expect(res.headers['x-request-id']).toMatch(/^[A-Za-z0-9_.:-]+$/);
  });

  it("keeps the caller's request id so a trace spans the proxy", async () => {
    const res = await request(app.getHttpServer())
      .get('/api/health')
      .set('x-request-id', 'edge-99');
    expect(res.headers['x-request-id']).toBe('edge-99');
  });

  afterEach(async () => {
    await app.close();
  });
});
