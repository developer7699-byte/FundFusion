import { Injectable, PipeTransform } from '@nestjs/common';
import { DisplayIdService } from './display-id.service';

/**
 * Lets any route that accepts a UUID accept a display id too.
 *
 * A pipe rather than a call in each handler body: there are roughly twenty
 * `@Param('id')` routes, and threading a resolver through every one of them is
 * a change you can make nineteen times. Here the seam is one object, and a
 * route either declares it or does not — visible in the signature.
 *
 * **Not an authorization boundary.** It takes no caller, checks nothing, and
 * converts an identifier. The handler behind it runs its own ownership check on
 * the result, exactly as it would on a UUID the caller typed. Resolve, then
 * authorize.
 *
 * Unrecognised input passes through untouched so the handler answers for it,
 * which keeps "no such id" one answer instead of two and tells a prober nothing
 * about which codes are well-formed.
 */
@Injectable()
export class DisplayIdPipe implements PipeTransform<string, Promise<string>> {
  constructor(private readonly displayIds: DisplayIdService) {}

  async transform(value: string): Promise<string> {
    return this.displayIds.resolveOrSelf(value);
  }
}
