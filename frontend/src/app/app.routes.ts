import { Component, inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { TrackingPageComponent } from './tracking/tracking-page.component';
import { ReceiptPageComponent } from './tracking/receipt-page.component';

@Component({ standalone: true, template: '' })
class RoutedPageComponent {}

const roleGuard = (roles: string[]): CanActivateFn => () => {
  const router = inject(Router);
  const token = localStorage.getItem('freshlaundy_token');
  const role = localStorage.getItem('freshlaundy_role');
  return token && role && roles.includes(role) ? true : router.parseUrl('/login');
};

const publicPage = { component: RoutedPageComponent };
const dashboardPage = (roles: string[]) => ({ component: RoutedPageComponent, canActivate: [roleGuard(roles)] });

export const routes: Routes = [
  { path: '', ...publicPage },
  { path: 'login', ...publicPage },
  { path: 'lacak', ...publicPage },
  { path: 'lacak/:token', component: TrackingPageComponent },
  { path: 'nota/:token', component: ReceiptPageComponent },
  { path: 'absensi-karyawan', ...publicPage },
  { path: 'dashboard', ...dashboardPage(['owner','admin']) },
  { path: 'pesanan', ...dashboardPage(['owner','admin']) },
  { path: 'riwayat-pesanan', ...dashboardPage(['owner','admin']) },
  { path: 'pelanggan', ...dashboardPage(['owner','admin']) },
  { path: 'layanan', ...dashboardPage(['owner','admin']) },
  { path: 'pengaturan', ...dashboardPage(['owner','admin']) },
  { path: 'pengeluaran', ...dashboardPage(['owner','admin']) },
  { path: 'setoran', ...dashboardPage(['owner','admin']) },
  { path: 'keuangan', ...dashboardPage(['owner']) },
  { path: 'absensi', ...dashboardPage(['owner']) },
  { path: 'karyawan', ...dashboardPage(['owner']) },
  { path: 'karyawan/:id/absensi', ...dashboardPage(['owner']) },
  { path: 'laporan', ...dashboardPage(['owner']) },
  { path: 'jejak-audit', ...dashboardPage(['owner']) },
  { path: 'permintaan-hapus', ...dashboardPage(['owner']) },
  { path: 'rekonsiliasi-kas', ...dashboardPage(['owner']) },
  { path: '**', redirectTo: '' }
];
