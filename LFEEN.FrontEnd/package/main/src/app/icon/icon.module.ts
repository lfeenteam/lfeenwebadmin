import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from './tabler-icons';



@NgModule({
  declarations: [],
  imports: [
    TablerIconsModule.pick(TABLER_ICONS),
    CommonModule
  ],
  exports: [TablerIconsModule]
})
export class IconModule { }
