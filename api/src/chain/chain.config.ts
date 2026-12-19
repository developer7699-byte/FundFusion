import { isAddress, type Chain } from 'viem';
import { bsc, bscTestnet } from 'viem/chains';

/** BSC mainnet (chain 56). Enabled only with BSC_CHAIN_ID=56 and BSC_ALLOW_MAINNET=true. */
export const BSC_MAINNET_CHAIN_ID = 56;
/** BSC testnet (chain 97). Default when BSC_CHAIN_ID is unset. */
export const BSC_TESTNET_CHAIN_ID = 97;

export const BSC_MAINNET_NETWORK = 'BSC_MAINNET';
export const BSC_TESTNET_NETWORK = 'BSC_TESTNET';

export interface ResolvedNetwork {
  chainId: number;
  networkCode: string;
  networkName: string;
  chain: Chain;
  isMainnet: boolean;
}

export interface ChainConfig extends ResolvedNetwork {
  httpUrl: string;
  /** The watcher subscribes here; PRD §8.2 requires it, so it is not optional. */
  wsUrl: string;
  /** Empty until a token contract is configured (testnet stand-in or mainnet BEP-20 USDT). */
  usdtAddress: `0x${string}` | '';
  /**
   * Where the deposit watcher begins when it has no cursor. Unset is right
   * for a database that has never taken a deposit; a database that has needs
   * a block at or before the earliest one, or the watcher refuses to start.
   */
  startBlock?: bigint;
}

export function chainFor(chainId: number): Chain {
  if (chainId === BSC_MAINNET_CHAIN_ID) return bsc;
  if (chainId === BSC_TESTNET_CHAIN_ID) return bscTestnet;
  throw new Error(
    `Unsupported BSC_CHAIN_ID ${chainId}; expected ${BSC_TESTNET_CHAIN_ID} (testnet) or ${BSC_MAINNET_CHAIN_ID} (mainnet).`,
  );
}

/**
 * Resolves the target BSC network from env.
 *
 * Mainnet (chain 56) requires two explicit flags — `BSC_CHAIN_ID=56` AND
 * `BSC_ALLOW_MAINNET=true` — so mainnet can never be reached by a single
 * pasted value or left half-enabled on testnet.
 */
export function resolveNetwork(
  env: Record<string, string | undefined> = process.env,
): ResolvedNetwork {
  const rawChainId = env.BSC_CHAIN_ID?.trim();
  const chainId = rawChainId ? Number(rawChainId) : BSC_TESTNET_CHAIN_ID;
  const allowMainnet = env.BSC_ALLOW_MAINNET?.trim().toLowerCase() === 'true';

  if (chainId === BSC_MAINNET_CHAIN_ID) {
    if (!allowMainnet) {
      throw new Error(
        `Refusing BSC mainnet (chain ${BSC_MAINNET_CHAIN_ID}) without BSC_ALLOW_MAINNET=true.`,
      );
    }
    return {
      chainId: BSC_MAINNET_CHAIN_ID,
      networkCode: BSC_MAINNET_NETWORK,
      networkName: 'BSC Mainnet',
      chain: bsc,
      isMainnet: true,
    };
  }

  if (chainId === BSC_TESTNET_CHAIN_ID) {
    if (allowMainnet) {
      throw new Error(
        `BSC_ALLOW_MAINNET=true requires BSC_CHAIN_ID=${BSC_MAINNET_CHAIN_ID}; got chain ${chainId}.`,
      );
    }
    return {
      chainId: BSC_TESTNET_CHAIN_ID,
      networkCode: BSC_TESTNET_NETWORK,
      networkName: 'BSC Testnet',
      chain: bscTestnet,
      isMainnet: false,
    };
  }

  throw new Error(
    `Unsupported BSC_CHAIN_ID "${rawChainId ?? ''}"; expected ${BSC_TESTNET_CHAIN_ID} (testnet) or ${BSC_MAINNET_CHAIN_ID} (mainnet).`,
  );
}

function required(env: Record<string, string | undefined>, key: string) {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(
      `${key} is not set. The chain endpoints come from NodeReal (docs/DEPENDENCIES.md §2.1); the public RPC drops requests and a watcher that misses a block loses a deposit silently.`,
    );
  }
  return value;
}

/**
 * Chain configuration, validated at startup rather than at first use.
 *
 * A wallet that starts with half its configuration and discovers the rest
 * when money arrives is a wallet that discovers it at the worst moment.
 */
export function chainConfigFrom(
  env: Record<string, string | undefined> = process.env,
): ChainConfig {
  const httpUrl = required(env, 'BSC_RPC_HTTP_URL');
  const wsUrl = required(env, 'BSC_RPC_WS_URL');
  const usdtAddress = env.USDT_CONTRACT_ADDRESS?.trim() ?? '';

  if (usdtAddress && !isAddress(usdtAddress)) {
    throw new Error(
      `USDT_CONTRACT_ADDRESS is not an address: "${usdtAddress}".`,
    );
  }

  const network = resolveNetwork(env);

  const rawStartBlock = env.BSC_START_BLOCK?.trim();
  if (rawStartBlock !== undefined && !/^\d+$/.test(rawStartBlock)) {
    throw new Error(
      `BSC_START_BLOCK must be a block number; got "${rawStartBlock}".`,
    );
  }

  return {
    httpUrl,
    wsUrl,
    ...network,
    usdtAddress: usdtAddress as `0x${string}` | '',
    ...(rawStartBlock ? { startBlock: BigInt(rawStartBlock) } : {}),
  };
}
