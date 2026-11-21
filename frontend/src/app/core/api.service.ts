import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../environments/environment';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = environment.apiUrl;
  services() { return this.http.get<any[]>(`${this.base}/services`); }
  login(email: string, password: string) { return this.http.post<any>(`${this.base}/auth/login`, { email, password }); }
  orders(status = 'Semua', q = '') {
    let params = new HttpParams().set('status', status);
    if (q) params = params.set('q', q);
    return this.http.get<any[]>(`${this.base}/admin/orders`, { params });
  }
  createOrder(data: any) { return this.http.post<any>(`${this.base}/admin/orders`, data); }
  updateStatus(id: string, status: string) { return this.http.patch<any>(`${this.base}/admin/orders/${id}/status`, { status }); }
  updateOrder(id: string, data: any) { return this.http.patch<any>(`${this.base}/admin/orders/${id}`, data); }
  deleteOrder(id: string) { return this.http.delete<{ deleted: number }>(`${this.base}/admin/orders/${id}`); }
  track(code: string) { return this.http.get<any>(`${this.base}/orders/track/${encodeURIComponent(code)}`); }
  customers() { return this.http.get<any[]>(`${this.base}/admin/customers`); }
  deleteCustomer(name: string, phone = '') {
    const params = new HttpParams().set('name', name).set('phone', phone);
    return this.http.delete<{ deleted: number }>(`${this.base}/admin/customers`, { params });
  }
  reports() { return this.http.get<any>(`${this.base}/admin/reports`); }
  adminServices() { return this.http.get<any[]>(`${this.base}/admin/services`); }
  createService(data: any) { return this.http.post<any>(`${this.base}/admin/services`, data); }
  updateService(id: string, data: any) { return this.http.patch<any>(`${this.base}/admin/services/${id}`, data); }
  deleteService(id: string) { return this.http.delete<any>(`${this.base}/admin/services/${id}`); }
}
