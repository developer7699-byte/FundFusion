import { Injectable } from '@nestjs/common';
import { usdt, usdtString } from '../money/money';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';
import type { ChainClient } from './chain.types';
import type {
  ReconciliationReport,
  ReconciliationService,
} from './reconciliation.service';
import type { Signer } from './signer';

export interface CustodyConfig {
  tokenAddress: string;
  networkCode: string;
}

export interface CustodyReport {
  configured: true;
  networkCode: string;
  /** Where sweeps land and withdrawals leave from (PRD §8.3). */
  hot: { address: string; usdt: string; bnb: string };
  /** Funded with BNB by hand. This only makes the level visible. */
  gas: { address: string; bnb: string };
  thresholds: {
    gasFloorBnb: string;
    gasTopUpBnb: string;
    sweepThresholdUsdt: string;
  };
  reconciliation: ReconciliationReport;
}

/** With no token contract there is nothing to read, and zeros would be a lie. */
export type CustodyResponse = CustodyReport | { configured: false };

/**
 * The two questions the person running custody actually has (PRD §8.3): does
 * the hot wallet hold enough USDT to pay today's withdrawals, and does the gas
 * wallet hold enough BNB to keep sweeping?
 *
 * The second is the dangerous one. A dry gas wallet halts every sweep while
 * nothing errors and every dashboard stays green, so this is the dashboard
 * that goes un-green.
 *
 * Read-only by construction: it holds a `Signer` for its two addresses and
 * never to sign with. The addresses come from the signer and the config, never
 * from `wallet_address` — a row there would have `SweepService` sweep the hot
 * wallet into itself and `ReconciliationService` count its balance twice.
 *
 * Every figure is a decimal string and every comparison is made here. The
 * browser renders; it does not decide (PRD §5.1).
 */
@Injectable()
export class CustodyReadService {
  constructor(
    private readonly chain: ChainClient,
    private readonly signer: Signer,
    private readonly reconciliation: ReconciliationService,
    private readonly settings: SettingsReader = fixedSettings(),
    private readonly config: CustodyConfig = {
      tokenAddress: '',
      networkCode: 'BSC_TESTNET',
    },
  ) {}

  async read(): Promise<CustodyReport> {
    const hotAddress = this.signer.hotWalletAddress();
    const gasAddress = this.signer.gasWalletAddress();

    // Nothing here depends on anything else here. `check()` walks every
    // deposit address over RPC, so it is the slow one and the rest ride
    // alongside it rather than behind it.
    const [
      hotUsdt,
      hotBnb,
      gasBnb,
      reconciliation,
      gasFloorBnb,
      gasTopUpBnb,
      sweepThresholdUsdt,
    ] = await Promise.all([
      this.chain.tokenBalance(this.config.tokenAddress, hotAddress),
      this.chain.nativeBalance(hotAddress),
      this.chain.nativeBalance(gasAddress),
      this.reconciliation.check(),
      this.settings.money('wallet.gasFloorBnb'),
      this.settings.money('wallet.gasTopUpBnb'),
      this.settings.money('wallet.sweepThresholdUsdt'),
    ]);

    return {
      configured: true,
      networkCode: this.config.networkCode,
      hot: {
        address: hotAddress,
        usdt: usdtString(usdt(hotUsdt)),
        // BNB carries the same eighteen decimals as the token, so the same
        // formatter holds it without loss.
        bnb: usdtString(usdt(hotBnb)),
      },
      gas: { address: gasAddress, bnb: usdtString(usdt(gasBnb)) },
      thresholds: { gasFloorBnb, gasTopUpBnb, sweepThresholdUsdt },
      reconciliation,
    };
  }
}
