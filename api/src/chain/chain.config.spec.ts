import { bsc, bscTestnet } from 'viem/chains';
import {
  chainConfigFrom,
  BSC_MAINNET_CHAIN_ID,
  BSC_MAINNET_NETWORK,
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_NETWORK,
} from './chain.config';

const env = {
  BSC_RPC_HTTP_URL: 'https://bsc-testnet.example/v1/key',
  BSC_RPC_WS_URL: 'wss://bsc-testnet.example/ws/v1/key',
  USDT_CONTRACT_ADDRESS: '0x1111111111111111111111111111111111111111',
};

describe('chain configuration (PRD §12)', () => {
  it('defaults to BSC testnet with both endpoints and the token address', () => {
    const config = chainConfigFrom(env);

    expect(config.httpUrl).toBe(env.BSC_RPC_HTTP_URL);
    expect(config.wsUrl).toBe(env.BSC_RPC_WS_URL);
    expect(config.chainId).toBe(BSC_TESTNET_CHAIN_ID);
    expect(config.networkCode).toBe(BSC_TESTNET_NETWORK);
    expect(config.chain.id).toBe(bscTestnet.id);
    expect(config.isMainnet).toBe(false);
  });

  /**
   * The watcher needs a WSS subscription. The public testnet RPC drops
   * requests, and a watcher that misses a block loses a deposit silently —
   * so a missing endpoint is a refusal to start, not a warning.
   */
  it('refuses to start without an HTTP endpoint', () => {
    expect(() => chainConfigFrom({ ...env, BSC_RPC_HTTP_URL: '' })).toThrow(
      /BSC_RPC_HTTP_URL/,
    );
  });

  it('refuses to start without a WebSocket endpoint', () => {
    expect(() => chainConfigFrom({ ...env, BSC_RPC_WS_URL: '' })).toThrow(
      /BSC_RPC_WS_URL/,
    );
  });

  /**
   * There is no official Tether on BSC testnet, so the stand-in has to be
   * deployed before there is an address to configure. A fresh environment
   * legitimately has none.
   */
  it('allows a token address that does not exist yet', () => {
    expect(
      chainConfigFrom({ ...env, USDT_CONTRACT_ADDRESS: '' }).usdtAddress,
    ).toBe('');
  });

  it('refuses a token address that is not an address', () => {
    expect(() =>
      chainConfigFrom({ ...env, USDT_CONTRACT_ADDRESS: 'not-an-address' }),
    ).toThrow(/address/i);
  });

  it('refuses mainnet when BSC_ALLOW_MAINNET is not true', () => {
    expect(() => chainConfigFrom({ ...env, BSC_CHAIN_ID: '56' })).toThrow(
      /BSC_ALLOW_MAINNET/,
    );
  });

  it('refuses BSC_ALLOW_MAINNET=true when BSC_CHAIN_ID is not 56', () => {
    expect(() =>
      chainConfigFrom({ ...env, BSC_ALLOW_MAINNET: 'true' }),
    ).toThrow(/BSC_CHAIN_ID=56/);
  });

  it('enables BSC mainnet only when both BSC_CHAIN_ID=56 and BSC_ALLOW_MAINNET=true are set', () => {
    const config = chainConfigFrom({
      ...env,
      BSC_CHAIN_ID: '56',
      BSC_ALLOW_MAINNET: 'true',
    });

    expect(config.chainId).toBe(BSC_MAINNET_CHAIN_ID);
    expect(config.networkCode).toBe(BSC_MAINNET_NETWORK);
    expect(config.networkName).toBe('BSC Mainnet');
    expect(config.chain.id).toBe(bsc.id);
    expect(config.isMainnet).toBe(true);
  });

  it('refuses unsupported chain ids', () => {
    expect(() => chainConfigFrom({ ...env, BSC_CHAIN_ID: '1' })).toThrow(
      /unsupported/i,
    );
  });
});
