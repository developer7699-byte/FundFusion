import { Global, Module } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { DRIZZLE } from '../ledger/account.service';
import { DisplayIdService } from './display-id.service';
import { DisplayIdPipe } from './display-id.pipe';

/**
 * Global, because `DisplayIdPipe` is declared in route signatures across every
 * feature module. Making each of them import a module to use a pipe would be
 * import churn for no separation: the pipe reads one indexed column and writes
 * nothing.
 */
@Global()
@Module({
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    DisplayIdService,
    DisplayIdPipe,
  ],
  exports: [DisplayIdService, DisplayIdPipe],
})
export class DisplayIdModule {}
