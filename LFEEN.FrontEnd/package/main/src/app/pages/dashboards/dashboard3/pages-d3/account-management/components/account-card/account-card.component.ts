import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Router } from '@angular/router';
import { Account } from '../../account-management.component';
import { LoginService } from '../../../../services/login/login.service';
import { SanctionBadgesComponent } from 'src/app/components/dashboard3/sanctions/sanction-badges/sanction-badges.component';
import {
  accountIdLabel, accountIdValue, accountInitials, accountPropertiesValue, accountReviewLink,
  accountStatusLabel, accountTone, accountTypeLabel, accountWalletLink,
} from '../../account-display.util';

/** One account as a card. Clicking the card opens the page's side summary (`open`). */
@Component({
  selector: 'app-account-card',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, SanctionBadgesComponent],
  templateUrl: './account-card.component.html',
  styleUrl: './account-card.component.scss'
})
export class AccountCardComponent {
  @Input() account!: Account;
  /** Kept for the page's existing binding; the card reads the same in every tab now. */
  @Input() compact = false;
  @Output() open = new EventEmitter<Account>();

  private router = inject(Router);
  private translate = inject(TranslateService);
  private login = inject(LoginService);

  goToReview(event?: Event): void {
    event?.stopPropagation();
    this.router.navigate(accountReviewLink(this.account, this.router.url));
  }

  goToWallet(event?: Event): void {
    event?.stopPropagation();
    this.router.navigate(accountWalletLink(this.account, this.router.url));
  }

  get canViewWallet(): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === 'wallet.view');
  }

  get statusLabel(): string { return accountStatusLabel(this.account, this.translate); }
  get tone(): string { return accountTone(this.account); }
  get idFieldLabel(): string { return accountIdLabel(this.account, this.translate); }
  get idValue(): string { return accountIdValue(this.account); }
  get typeLabel(): string { return accountTypeLabel(this.account, this.translate); }
  get propertiesValue(): string { return accountPropertiesValue(this.account, this.translate); }
  get initials(): string { return accountInitials(this.account); }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'ar' ? 'rtl' : 'ltr';
  }
}
