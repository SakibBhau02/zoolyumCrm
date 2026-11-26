import { Module } from "@nestjs/common";
import { AccountsService } from "./accounts.service";
import { AccountsController } from "./accounts.controller";
import { ScoringModule } from "../scoring/scoring.module";
import { NotificationsModule } from "../notifications/notifications.module";

@Module({
  imports: [ScoringModule, NotificationsModule],
  controllers: [AccountsController],
  providers: [AccountsService],
  exports: [AccountsService],
})
export class AccountsModule {}
