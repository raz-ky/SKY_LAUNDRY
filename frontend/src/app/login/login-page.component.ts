import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
@Component({selector:'app-login-page',standalone:true,imports:[CommonModule,FormsModule],templateUrl:'./login-page.component.html'})
export class LoginPageComponent { @Input({required:true}) vm!: any; }
