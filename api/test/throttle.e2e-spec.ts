import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

/**
 * PRD §13.5 lists OTP rate limiting and API rate limiting in the security
 * baseline. The module was imported and no guard consumed it, so every route
 * — including the one that mails a sign-in code — was unlimited.
 *
 * The assertion is the refusal, not the arithmetic: a credential route gives
 * out far fewer attempts than an ordinary read, and the eleventh in a minute
 * is refused whether or not the password was right.
 */
describe('Rate limiting (e2e, PRD §13.5)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  }, 30000);

  afterAll(async () => {
    await app.close();
  });

  it('refuses the eleventh sign-in attempt in a minute with 429', async () => {
    const attempt = () =>
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('x-forwarded-for', '203.0.113.10')
        .send({ email: 'flood@example.test', password: 'whatever-123' });

    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await attempt()).status);
    }

    expect(statuses[10]).toBe(429);
    expect(statuses.filter((s) => s === 429)).toHaveLength(1);
  }, 30000);

  it('leaves an ordinary read on the general limit', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) {
      statuses.push(
        (
          await request(app.getHttpServer())
            .get('/api/health')
            .set('x-forwarded-for', '203.0.113.20')
        ).status,
      );
    }

    expect(statuses.every((s) => s === 200)).toBe(true);
  }, 30000);
});
