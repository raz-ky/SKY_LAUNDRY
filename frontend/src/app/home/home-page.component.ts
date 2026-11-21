import { Component, Input } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
@Component({selector:'app-home-page',standalone:true,imports:[CommonModule,DatePipe,FormsModule],templateUrl:'./home-page.component.html'})
export class HomePageComponent {
  @Input({required:true}) vm!: any;
  goTo(event: Event, id: string) {
    event.preventDefault();
    this.vm.mobileMenu = false;
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
