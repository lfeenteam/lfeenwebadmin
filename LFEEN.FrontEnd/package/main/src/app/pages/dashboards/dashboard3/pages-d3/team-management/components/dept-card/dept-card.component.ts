import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { RouterModule } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { Department } from '../../../../interfaces/department.model';

@Component({
  selector: 'app-dept-card',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, RouterModule, TranslateModule],
  templateUrl: './dept-card.component.html',
  styleUrl: './dept-card.component.scss'
})
export class DeptCardComponent {
  @Input() dept!: Department;
  @Input() iconMap: { [key: string]: string } = {};
  @Input() currentLang = 'ar';

  /** The department's name as shown on the card; also names its buttons for screen readers (BUG-3693). */
  get displayName(): string {
    return this.dept?.name || (this.currentLang === 'ar' ? this.dept?.nameAr : this.dept?.nameEn) || '';
  }

  /** Full manager name(s) for the tooltip, since the visible name may be truncated with an ellipsis. */
  get managersTooltip(): string {
    const managers = this.dept?.managers ?? [];
    if (managers.length) {
      return managers.map(m => m.fullName).filter(Boolean).join(this.currentLang === 'ar' ? '، ' : ', ');
    }
    return this.dept?.managerFullName ?? '';
  }
}
