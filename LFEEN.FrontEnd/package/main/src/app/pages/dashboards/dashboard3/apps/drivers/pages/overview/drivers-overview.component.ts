import { Component } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';

/** The driver app's landing page. A starting point until its backend endpoints exist. */
@Component({
  selector: 'app-drivers-overview',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './drivers-overview.component.html',
  styleUrl: './drivers-overview.component.scss',
})
export class DriversOverviewComponent {}
