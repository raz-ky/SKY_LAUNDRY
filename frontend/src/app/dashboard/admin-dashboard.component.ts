import { Component, Input } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SlideHintDirective } from '../core/slide-hint.directive';
import { TableLabelsDirective } from '../core/table-labels.directive';
@Component({selector:'app-admin-dashboard',standalone:true,imports:[CommonModule,FormsModule,DatePipe,SlideHintDirective,TableLabelsDirective],templateUrl:'./admin-dashboard.component.html'})
export class AdminDashboardComponent { @Input({required:true}) vm!: any; }
