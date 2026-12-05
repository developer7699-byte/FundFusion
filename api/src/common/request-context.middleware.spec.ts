import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RequestContextMiddleware } from './request-context.middleware';

type FinishHandler = () => void;

function fakeRes() {
  const headers: Record<string, unknown> = {};
  let onFinish: FinishHandler = () => {};
  return {
    res: {
      statusCode: 200,
      setHeader: (name: string, value: unknown) => {
        headers[name] = value;
      },
      on: (event: string, handler: FinishHandler) => {
        if (event === 'finish') onFinish = handler;
      },
    } as unknown as Response,
    headers,
    finish: () => onFinish(),
  };
}

function fakeReq(over: Partial<Request> = {}): Request {
  return {
    method: 'POST',
    originalUrl: '/api/v1/p2p/orders?debug=1',
    headers: {},
    ...over,
  } as unknown as Request;
}

let logged: string[];
let middleware: RequestContextMiddleware;

beforeEach(() => {
  logged = [];
  jest
    .spyOn(Logger.prototype, 'log')
    .mockImplementation((message: unknown) => logged.push(String(message)));
  middleware = new RequestContextMiddleware();
});

afterEach(() => {
  jest.restoreAllMocks();
});

const line = () => JSON.parse(logged[0]) as Record<string, unknown>;

describe('request context (PRD §13.3)', () => {
  it('assigns a request id when the caller sent none', () => {
    const { res, headers, finish } = fakeRes();
    const req = fakeReq();

    middleware.use(req, res, () => {});
    finish();

    expect(typeof headers['x-request-id']).toBe('string');
    expect(line().requestId).toBe(headers['x-request-id']);
  });

  it("keeps the caller's request id when they sent one", () => {
    const { res, headers, finish } = fakeRes();

    middleware.use(
      fakeReq({ headers: { 'x-request-id': 'edge-42' } as Request['headers'] }),
      res,
      () => {},
    );
    finish();

    expect(headers['x-request-id']).toBe('edge-42');
    expect(line().requestId).toBe('edge-42');
  });

  it('refuses a caller id that could not be read back later', () => {
    const { res, headers, finish } = fakeRes();

    middleware.use(
      fakeReq({
        headers: { 'x-request-id': 'drop table\nlogs' } as Request['headers'],
      }),
      res,
      () => {},
    );
    finish();

    expect(headers['x-request-id']).not.toBe('drop table\nlogs');
    expect(logged[0]).not.toContain('drop table');
  });

  it('logs the Idempotency-Key of a money request', () => {
    const { res, finish } = fakeRes();

    middleware.use(
      fakeReq({
        headers: { 'idempotency-key': 'key-7' } as Request['headers'],
      }),
      res,
      () => {},
    );
    finish();

    expect(line().idempotencyKey).toBe('key-7');
  });

  it('omits the key entirely on a request that carried none', () => {
    const { res, finish } = fakeRes();

    middleware.use(fakeReq(), res, () => {});
    finish();

    expect(line()).not.toHaveProperty('idempotencyKey');
  });

  it('logs the method, the path without its query, and the status', () => {
    const { res, finish } = fakeRes();
    res.statusCode = 201;

    middleware.use(fakeReq(), res, () => {});
    finish();

    expect(line().method).toBe('POST');
    expect(line().path).toBe('/api/v1/p2p/orders');
    expect(line().status).toBe(201);
  });

  it('never logs an authorization header or a request body', () => {
    const { res, finish } = fakeRes();

    middleware.use(
      fakeReq({
        headers: { authorization: 'Bearer secret-token' } as Request['headers'],
        body: { password: 'hunter2', amount: '100.00' },
      }),
      res,
      () => {},
    );
    finish();

    expect(logged[0]).not.toContain('secret-token');
    expect(logged[0]).not.toContain('hunter2');
    expect(logged[0]).not.toContain('100.00');
  });

  it('calls next so the request is actually served', () => {
    const { res } = fakeRes();
    const next = jest.fn();

    middleware.use(fakeReq(), res, next);

    expect(next).toHaveBeenCalledTimes(1);
  });
});
