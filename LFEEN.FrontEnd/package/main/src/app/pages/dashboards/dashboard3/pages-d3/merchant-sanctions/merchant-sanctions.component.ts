import { Component } from '@angular/core';
import { SanctionsLogComponent } from 'src/app/components/dashboard3/sanctions/sanctions-log/sanctions-log.component';

/** TAS-2552: "Merchant actions" — every warning / suspension / ban on every merchant (Accounts.View). */
@Component({
  selector: 'app-merchant-sanctions',
  standalone: true,
  imports: [SanctionsLogComponent],
  template: `<app-sanctions-log targetType="Merchant"></app-sanctions-log>`,
})
export class MerchantSanctionsComponent {}
