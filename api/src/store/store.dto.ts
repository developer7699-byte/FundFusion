import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

/**
 * What a shopper is buying, and what the screen showed them when they
 * tapped buy (`PurchaseService.buy`'s exact-match price check and USDT
 * tolerance band). Money crosses the boundary as a string — `@IsNumberString()`,
 * never `@IsNumber()` — so neither figure is ever a JavaScript number
 * (PRD §5.1) before it reaches the comparison that decides whether the
 * price moved under the customer.
 */
export class BuyGiftCardDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  packId!: number;

  @ApiProperty({ example: '495.00' })
  @IsNumberString()
  shownPriceInr!: string;

  @ApiProperty({ example: '5.103092783505154639' })
  @IsNumberString()
  shownUsdt!: string;
}

/**
 * Every mutation on the engine proxy carries a typed reason. `AuditService`
 * refuses an entry without one, and the route writes its audit row *before*
 * forwarding — so without this the request would reach the engine and then
 * fail to be recorded, which is the wrong order to fail in (PRD §9.4).
 */
class EngineMutationDto {
  @ApiProperty({ example: 'provider price feed is wrong' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class PauseEngineDto extends EngineMutationDto {}

export class AckAlertDto extends EngineMutationDto {}

export class SyncCatalogueDto extends EngineMutationDto {
  /**
   * One product, or absent for every product. Absent is the slow one: it
   * drives the engine's browser across the whole catalogue for minutes.
   */
  @ApiProperty({ example: 'flipkart', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  keyword?: string;
}

export class ToggleProductDto extends EngineMutationDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isActive!: boolean;
}

export class SetMarginDto extends EngineMutationDto {
  /**
   * The engine's own bound (`SetMarginRequest`: `ge=0.0, le=50.0`), enforced
   * here so an out-of-range figure is refused before it costs a round trip —
   * and so the error says which bound, rather than relaying a 400 whose
   * wording belongs to another service.
   *
   * A margin is a percentage, not money: it never reaches the ledger and
   * never multiplies a balance, so `@IsNumber` is correct here where it would
   * be forbidden on an amount (PRD §5.1).
   */
  @ApiProperty({ example: 2.5, nullable: true })
  @ValidateIf((o: SetMarginDto) => o.marginPercent !== null)
  @IsNumber()
  @Min(0)
  @Max(50)
  marginPercent!: number | null;

  /** Absent sets the global margin; present sets that product's override. */
  @ApiProperty({ example: 'swiggy', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  productKeyword?: string;
}

export class ResolveHeldOrderDto extends EngineMutationDto {
  /**
   * The two words the engine accepts (`resolve_manual_review`). Anything else
   * is refused here rather than forwarded: `MANUAL_REVIEW` in particular would
   * read as "leave it held", which is not a resolution at all.
   */
  @ApiProperty({ example: 'COMPLETED', enum: ['COMPLETED', 'FAILED'] })
  @IsIn(['COMPLETED', 'FAILED'])
  status!: 'COMPLETED' | 'FAILED';

  /**
   * The card, for a resolution the admin is completing by hand. Required by
   * the screen for a COMPLETED resolution, because resolving as delivered
   * with nothing to deliver leaves the customer a settled order and no card
   * — that check lives on the screen (Task 12) and in the engine, not here,
   * since the engine also accepts a resolution for a card it already holds.
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  code?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  pin?: string;

  /** Goes on the engine's own order event trail, beside our audit row. */
  @ApiProperty({ example: 'delivered by hand after the provider held it' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note!: string;
}
