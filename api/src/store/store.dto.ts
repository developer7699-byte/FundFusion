import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNumberString } from 'class-validator';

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
