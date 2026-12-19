import { ResponseBodyTooLargeError, type EIP1193RequestFn } from 'viem';
import { bsc } from 'viem/chains';
import {
  TRANSFER_TO_CHUNK_SIZE,
  ViemChainClient,
} from './viem-chain.client';
import { BSC_MAINNET_CHAIN_ID, BSC_TESTNET_CHAIN_ID } from './chain.config';

/** A scripted node. The client is the code under test, not the network. */
function fakeNode(responses: Record<string, unknown>) {
  const calls: { method: string; params: unknown }[] = [];
  return {
    calls,
    request: ({ method, params }: { method: string; params?: unknown }) => {
      calls.push({ method, params });
      if (!(method in responses)) {
        return Promise.reject(new Error(`unexpected call ${method}`));
      }
      const value = responses[method];
      return value instanceof Error
        ? Promise.reject(value)
        : Promise.resolve(value);
    },
  };
}

const TOKEN = '0x1111111111111111111111111111111111111111';
const TRANSFER_TOPIC =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

function address(seed: string) {
  return `0x${seed.repeat(40).slice(0, 40)}`;
}

function transferLog(to: string, valueHex: string, over: object = {}) {
  return {
    address: TOKEN,
    topics: [
      TRANSFER_TOPIC,
      `0x${'0'.repeat(24)}${address('a').slice(2)}`,
      `0x${'0'.repeat(24)}${to.slice(2)}`,
    ],
    data: valueHex,
    blockNumber: '0x61',
    transactionHash: `0x${'c'.repeat(64)}`,
    logIndex: '0x2',
    ...over,
  };
}

function client(responses: Record<string, unknown>) {
  const node = fakeNode(responses);
  return {
    node,
    client: new ViemChainClient(
      { httpUrl: 'https://node.example', chainId: BSC_TESTNET_CHAIN_ID },
      node.request as unknown as EIP1193RequestFn,
    ),
  };
}

describe('reading the chain (PRD §8.2)', () => {
  /**
   * BSC has deterministic fast finality. Reading at the chain head is both
   * weaker and, on this chain, actively unsafe: eth_getLogs returns
   * incomplete results there and ERC-20 deposits are silently missed.
   */
  it('reads the finalized head, never the chain head', async () => {
    const { client: c, node } = client({
      eth_getBlockByNumber: { number: '0x61' },
      eth_blockNumber: '0x64',
    });

    expect(await c.finalizedBlockNumber()).toBe(97n);
    expect(node.calls[0].params).toEqual(['finalized', false]);
  });

  it('treats a node with no finalized block as unavailable', async () => {
    const { client: c } = client({ eth_getBlockByNumber: null });

    await expect(c.finalizedBlockNumber()).rejects.toThrow(/finali/i);
  });

  it('refuses a node that is not the configured chain', async () => {
    const { client: c } = client({ eth_chainId: '0x38' });

    await expect(c.assertNetwork()).rejects.toThrow(/chain|97/i);
  });

  it('accepts the configured chain', async () => {
    const { client: c } = client({ eth_chainId: '0x61' });

    await expect(c.assertNetwork()).resolves.toBeUndefined();
  });

  it('accepts BSC mainnet when configured for chain 56', async () => {
    const node = fakeNode({ eth_chainId: '0x38' });
    const c = new ViemChainClient(
      {
        httpUrl: 'https://node.example',
        chainId: BSC_MAINNET_CHAIN_ID,
        chain: bsc,
      },
      node.request as unknown as EIP1193RequestFn,
    );

    await expect(c.assertNetwork()).resolves.toBeUndefined();
  });
});

describe('transfer logs', () => {
  const mine = address('b');

  it('decodes an amount as a decimal string, never a number', async () => {
    const { client: c } = client({
      // 100 USDT at 18 decimals
      eth_getLogs: [
        transferLog(mine, '0x' + (10n ** 20n).toString(16).padStart(64, '0')),
      ],
    });

    const [log] = await c.transferLogs(90n, 97n, TOKEN, [mine]);
    expect(log.amount).toBe('100');
    expect(typeof log.amount).toBe('string');
  });

  it('carries what makes a deposit unique on the chain', async () => {
    const { client: c } = client({
      eth_getLogs: [
        transferLog(mine, '0x' + (10n ** 18n).toString(16).padStart(64, '0')),
      ],
    });

    const [log] = await c.transferLogs(90n, 97n, TOKEN, [mine]);
    expect(log.txHash).toBe(`0x${'c'.repeat(64)}`);
    expect(log.logIndex).toBe(2);
    expect(log.blockNumber).toBe(97n);
    expect(log.to.toLowerCase()).toBe(mine.toLowerCase());
  });

  it('asks only for the addresses it owns and only for that token', async () => {
    const { client: c, node } = client({ eth_getLogs: [] });

    await c.transferLogs(90n, 97n, TOKEN, [mine]);

    const params = (node.calls[0].params as [Record<string, unknown>])[0];
    expect(params.address).toBe(TOKEN);
    expect(params.fromBlock).toBe('0x5a');
    expect(params.toBlock).toBe('0x61');
    expect(params.topics).toEqual([
      TRANSFER_TOPIC,
      null,
      `0x${'0'.repeat(24)}${mine.slice(2).toLowerCase()}`,
    ]);
  });

  it('makes no RPC call when there are no addresses to watch', async () => {
    const { client: c, node } = client({ eth_getLogs: [] });

    expect(await c.transferLogs(90n, 97n, TOKEN, [])).toEqual([]);
    expect(node.calls).toHaveLength(0);
  });

  it('chunks large address lists, deduplicates case-insensitively, and sorts logs', async () => {
    const addrs = Array.from(
      { length: TRANSFER_TO_CHUNK_SIZE + 1 },
      (_, i) => `0x${(i + 1).toString(16).padStart(40, '0')}`,
    );
    const first = addrs[0];
    const last = addrs[addrs.length - 1];
    const calls: Record<string, unknown>[] = [];
    const request = ({ method, params }: { method: string; params?: unknown }) => {
      if (method !== 'eth_getLogs') return Promise.reject(new Error(`unexpected ${method}`));
      const filter = (params as [Record<string, unknown>])[0];
      calls.push(filter);
      if (calls.length === 1) {
        return Promise.resolve([
          transferLog(first, '0x' + (10n ** 18n).toString(16).padStart(64, '0'), {
            blockNumber: '0x62',
            logIndex: '0x1',
          }),
        ]);
      }
      return Promise.resolve([
        transferLog(last, '0x' + (2n * 10n ** 18n).toString(16).padStart(64, '0'), {
          blockNumber: '0x61',
          logIndex: '0x3',
        }),
      ]);
    };

    const c = new ViemChainClient(
      { httpUrl: 'https://node.example', chainId: BSC_TESTNET_CHAIN_ID },
      request as unknown as EIP1193RequestFn,
    );

    const logs = await c.transferLogs(90n, 100n, TOKEN, [
      ...addrs,
      first.toUpperCase().replace('0X', '0x'),
    ]);

    expect(calls).toHaveLength(2);
    expect((calls[0].topics as unknown[])[2]).toHaveLength(
      TRANSFER_TO_CHUNK_SIZE,
    );
    expect((calls[1].topics as unknown[])[2]).toBe(
      `0x${'0'.repeat(24)}${last.slice(2).toLowerCase()}`,
    );
    expect(logs.map((l) => l.blockNumber)).toEqual([97n, 98n]);
  });

  it('splits the block range when the HTTP response exceeds the size limit', async () => {
    const seen: [string, string][] = [];
    const request = ({ method, params }: { method: string; params?: unknown }) => {
      if (method !== 'eth_getLogs') return Promise.reject(new Error(`unexpected ${method}`));
      const filter = (params as [Record<string, string>])[0];
      seen.push([filter.fromBlock, filter.toBlock]);
      if (filter.fromBlock === '0x5a' && filter.toBlock === '0x5d') {
        return Promise.reject(
          new ResponseBodyTooLargeError({
            maxBytes: 10_485_760,
            receivedBytes: 10_502_144,
          }),
        );
      }
      return Promise.resolve([
        transferLog(mine, '0x' + (10n ** 18n).toString(16).padStart(64, '0'), {
          blockNumber: filter.fromBlock,
          logIndex: '0x0',
        }),
      ]);
    };

    const c = new ViemChainClient(
      { httpUrl: 'https://node.example', chainId: BSC_TESTNET_CHAIN_ID },
      request as unknown as EIP1193RequestFn,
    );

    const logs = await c.transferLogs(90n, 93n, TOKEN, [mine]);

    expect(seen).toEqual([
      ['0x5a', '0x5d'],
      ['0x5a', '0x5b'],
      ['0x5c', '0x5d'],
    ]);
    expect(logs.map((l) => l.blockNumber)).toEqual([90n, 92n]);
  });

  it('does not split the block range on rate limit errors', async () => {
    const { client: c, node } = client({
      eth_getLogs: new Error('429 rate limit exceeded'),
    });

    await expect(c.transferLogs(90n, 97n, TOKEN, [mine])).rejects.toThrow(
      /rate limit/i,
    );
    expect(node.calls).toHaveLength(1);
  });

  it('fails the whole call if one half of a split range fails', async () => {
    const request = ({ method, params }: { method: string; params?: unknown }) => {
      if (method !== 'eth_getLogs') return Promise.reject(new Error(`unexpected ${method}`));
      const filter = (params as [Record<string, string>])[0];
      if (filter.fromBlock === '0x5a' && filter.toBlock === '0x5d') {
        return Promise.reject(
          new Error('HTTP response body exceeded the size limit.'),
        );
      }
      if (filter.fromBlock === '0x5c' && filter.toBlock === '0x5d') {
        return Promise.reject(new Error('node unavailable'));
      }
      return Promise.resolve([]);
    };

    const c = new ViemChainClient(
      { httpUrl: 'https://node.example', chainId: BSC_TESTNET_CHAIN_ID },
      request as unknown as EIP1193RequestFn,
    );

    await expect(c.transferLogs(90n, 93n, TOKEN, [mine])).rejects.toThrow(
      /node unavailable/,
    );
  });

  it('refuses a range that runs past the finalized head', async () => {
    const { client: c } = client({ eth_getLogs: [] });

    await expect(c.transferLogs(98n, 97n, TOKEN, [mine])).rejects.toThrow(
      /range/i,
    );
  });
});
