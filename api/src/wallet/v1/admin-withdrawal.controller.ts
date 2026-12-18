import { Body, Controller, Get, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../../auth/current-user';
import { AdminGuard, RequiresAdmin } from '../../auth/v1/admin.guard';
import { RequiresStaff, StaffGuard } from '../../auth/v1/staff.guard';
import { resolveNetwork } from '../../chain/chain.config';
import { CHAIN_SERVICES, type ChainServices } from '../../chain/chain.module';
import { ok } from '../../common/http';
import { V1AuthGuard } from '../../v1/v1-auth.guard';
import { ReviewWithdrawalDto } from './wallet-v1.dto';
import { WithdrawalService } from './withdrawal.service';
import { DisplayIdPipe } from '../../common/display-id.pipe';

/**
 * The review desk for withdrawals over the auto-approve ceiling (PRD §8.4).
 *
 * Separate from `WalletV1Controller` because that one is a person acting on
 * their own wallet behind the money gate, and this one is staff acting on
 * someone else's. The split between reading and deciding is PRD §9.2 made
 * routable, exactly as `DisputeController` does it: `RequiresStaff` admits
 * SUPPORT and SUPER_ADMIN to the queue, `RequiresAdmin` admits SUPER_ADMIN
 * alone to the two routes that release money. A support account able to
 * approve a withdrawal is the insider path this split exists to close.
 *
 * Without these routes a queued withdrawal was unreachable: the service
 * methods existed and were unit tested, nothing called them, and the
 * customer's funds stayed in LOCKED with no way out of the product.
 */
@ApiTags('wallet')
@Controller('v1/admin/withdrawals')
export class AdminWithdrawalController {
  constructor(
    private readonly withdrawals: WithdrawalService,
    @Inject(CHAIN_SERVICES) private readonly chain: ChainServices | null,
  ) {}

  /** The work list. Reading a queue moves nothing, so SUPPORT may. */
  @Get()
  @UseGuards(V1AuthGuard, StaffGuard)
  @RequiresStaff()
  async queue() {
    const networkCode = this.chain?.networkCode ?? resolveNetwork().networkCode;
    const rows = await this.withdrawals.queue();
    return ok(rows.map((r) => ({ ...r, networkCode })));
  }

  /** Clears it for the payout job, which only ever reads APPROVED. */
  @Post(':id/approve')
  @UseGuards(V1AuthGuard, AdminGuard)
  @RequiresAdmin()
  async approve(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: ReviewWithdrawalDto,
  ) {
    return ok(await this.withdrawals.approve(id, user.sub, dto.reason));
  }

  /** Returns the money by compensating journal, never a balance edit. */
  @Post(':id/reject')
  @UseGuards(V1AuthGuard, AdminGuard)
  @RequiresAdmin()
  async reject(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: ReviewWithdrawalDto,
  ) {
    return ok(await this.withdrawals.reject(id, user.sub, dto.reason));
  }
}
