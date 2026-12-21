import { Component } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';

/** Shown for a Lfeen Ride sidebar page that isn't built yet. Its title comes from the route. */
@Component({
  selector: 'app-ride-coming-soon',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './ride-coming-soon.component.html',
  styleUrl: './ride-coming-soon.component.scss',
})
export class RideComingSoonComponent {}
