import { Injectable } from '@nestjs/common';
import {
  BaseError,
  createPublicClient,
  custom,
  formatUnits,
  http,
  parseAbiItem,
  ResponseBodyTooLargeError,
  type Chain,
  type EIP1193RequestFn,
  type PublicClient,
} from 'viem';
import { chainFor } from './chain.config';
import type { ChainClient, TransferLog } from './chain.types';

const TRANSFER_EVENT = parseAbiItem(
  'event Transfer(address indexed from, address indexed to, uint256 value)',
);

const BALANCE_OF = parseAbiItem(
  'function balanceOf(address owner) view returns (uint256)',
);

/** BEP-20 USDT has 18 decimals, which is why the ledger column does too. */
const TOKEN_DECIMALS = 18;

/** Max recipient addresses per `eth_getLogs` `topics[2]` OR filter. */
export const TRANSFER_TO_CHUNK_SIZE = 100;

/**
 * True when an `eth_getLogs` call failed because the response or block range
 * was too large (not because of a rate limit like HTTP 429).
 */
function isLogRangeTooLarge(err: unknown): boolean {
  if (
    err instanceof BaseError &&
    err.walk((e) => e instanceof ResponseBodyTooLargeError)
  ) {
    return true;
  }

  const message = err instanceof Error ? err.message : String(err);
  if (/rate[\s-]?limit|\b429\b|compute\s+unit|throughput/i.test(message)) {
    return false;
  }
  return /response body exceeded the size limit|exceed(?:ed)?\s+(?:the\s+)?maximum\s+block\s+range|query returned more than|too many results|response size|block range.*too (?:large|wide)/i.test(
    message,
  );
}

@Injectable()
export class ViemChainClient implements ChainClient {
  private readonly client: PublicClient;

  constructor(
    private readonly config: { httpUrl: string; chainId: number; chain?: Chain },
    /** Tests supply a scripted node; production supplies none and gets HTTP. */
    request?: EIP1193RequestFn,
  ) {
    this.client = createPublicClient({
      chain: config.chain ?? chainFor(config.chainId),
      transport: request
        ? custom({ request: request }, { retryCount: 0 })
        : http(config.httpUrl),
    });
  }

  /** A signer pointed at the wrong chain is a bug, not a configuration. */
  async assertNetwork(): Promise<void> {
    const chainId = await this.client.getChainId();
    if (chainId !== this.config.chainId) {
      throw new Error(
        `The configured endpoint is chain ${chainId}, not chain ${this.config.chainId}.`,
      );
    }
  }

  /**
   * PRD §8.2. The finalized head, never the chain head: on BSC the head
   * returns incomplete `eth_getLogs` results, and finality here is
   * deterministic rather than probabilistic, so counting confirmations would
   * be both slower and a weaker guarantee.
   */
  async finalizedBlockNumber(): Promise<bigint> {
    let number: bigint | null | undefined;
    try {
      ({ number } = await this.client.getBlock({ blockTag: 'finalized' }));
    } catch (err) {
      // The driver's own message is "Block could not be found", which tells
      // whoever is reading the alert nothing about which block or why.
      throw new Error(
        `The node could not supply a finalized block: ${(err as Error).message}`,
      );
    }

    if (number === null || number === undefined) {
      throw new Error(
        'The node reported no finalized block. Treating that as "scan everything" would read at the head.',
      );
    }
    return number;
  }

  async nativeBalance(address: string): Promise<string> {
    const wei = await this.client.getBalance({
      address: address as `0x${string}`,
    });
    return formatUnits(wei, 18);
  }

  async tokenBalance(token: string, address: string): Promise<string> {
    const raw = await this.client.readContract({
      address: token as `0x${string}`,
      abi: [BALANCE_OF],
      functionName: 'balanceOf',
      args: [address as `0x${string}`],
    });
    return formatUnits(raw, TOKEN_DECIMALS);
  }

  async transferLogs(
    fromBlock: bigint,
    toBlock: bigint,
    token: string,
    toAddresses: string[],
  ): Promise<TransferLog[]> {
    if (toBlock < fromBlock) {
      throw new Error(
        `Empty block range: ${fromBlock} to ${toBlock}. A range that runs backwards means a cursor past the finalized head.`,
      );
    }

    const byLower = new Map<string, `0x${string}`>();
    for (const address of toAddresses) {
      const key = address.toLowerCase();
      if (!byLower.has(key)) byLower.set(key, address as `0x${string}`);
    }
    if (byLower.size === 0) return [];

    const unique = [...byLower.values()];
    const results: TransferLog[] = [];

    for (let i = 0; i < unique.length; i += TRANSFER_TO_CHUNK_SIZE) {
      const chunk = unique.slice(i, i + TRANSFER_TO_CHUNK_SIZE);
      const logs = await this.fetchTransferChunk(
        fromBlock,
        toBlock,
        token as `0x${string}`,
        chunk,
      );

      for (const log of logs) {
        if (!byLower.has(String(log.args.to).toLowerCase())) continue;
        results.push({
          from: String(log.args.from),
          to: String(log.args.to),
          amount: formatUnits(log.args.value ?? 0n, TOKEN_DECIMALS),
          txHash: log.transactionHash,
          logIndex: log.logIndex,
          blockNumber: log.blockNumber,
        });
      }
    }

    results.sort((a, b) =>
      a.blockNumber === b.blockNumber
        ? a.logIndex - b.logIndex
        : a.blockNumber < b.blockNumber
          ? -1
          : 1,
    );
    return results;
  }

  private async fetchTransferChunk(
    fromBlock: bigint,
    toBlock: bigint,
    token: `0x${string}`,
    to: `0x${string}`[],
  ) {
    try {
      return await this.client.getLogs({
        address: token,
        event: TRANSFER_EVENT,
        args: { to: to.length === 1 ? to[0] : to },
        fromBlock,
        toBlock,
      });
    } catch (err) {
      if (fromBlock < toBlock && isLogRangeTooLarge(err)) {
        const mid = (fromBlock + toBlock) / 2n;
        const left = await this.fetchTransferChunk(fromBlock, mid, token, to);
        const right = await this.fetchTransferChunk(mid + 1n, toBlock, token, to);
        return [...left, ...right];
      }
      throw err;
    }
  }
}
