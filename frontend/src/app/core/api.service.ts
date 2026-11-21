import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../environments/environment';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = environment.apiUrl;
  services() { return this.http.get<any[]>(`${this.base}/services`); }
  login(email: string, password: string) { return this.http.post<any>(`${this.base}/auth/login`, { email, password }); }
  attendanceLogin(nama: string, pin: string) { return this.http.post<any>(`${this.base}/attendance/login`, { nama, pin }); }
  attendanceToday() { return this.http.get<any>(`${this.base}/attendance/today`); }
  attendanceClockIn(data: any) { return this.http.post<any>(`${this.base}/attendance/clock-in`, data); }
  attendanceClockOut(data: any) { return this.http.post<any>(`${this.base}/attendance/clock-out`, data); }
  attendanceRequest(data: any) { return this.http.post<any>(`${this.base}/attendance/request`, data); }
  orders(status = 'Semua', q = '') {
    let params = new HttpParams().set('status', status);
    if (q) params = params.set('q', q);
    return this.http.get<any[]>(`${this.base}/admin/orders`, { params });
  }
  createOrder(data: any) { return this.http.post<any>(`${this.base}/admin/orders`, data); }
  updateStatus(id: string, status: string) { return this.http.patch<any>(`${this.base}/admin/orders/${id}/status`, { status }); }
  updatePaymentStatus(id: string, status_pembayaran: 'Belum Lunas' | 'Lunas') { return this.http.patch<any>(`${this.base}/admin/orders/${id}/payment-status`, { status_pembayaran }); }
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
  ownerFinance(mode: 'day' | 'month', value: string) { return this.http.get<any>(`${this.base}/owner/finance`, { params: { mode, value } }); }
  createExpense(data: any) { return this.http.post<any>(`${this.base}/owner/expenses`, data); }
  updateExpense(id: string, data: any) { return this.http.patch<any>(`${this.base}/owner/expenses/${id}`, data); }
  deleteExpense(id: string) { return this.http.delete<any>(`${this.base}/owner/expenses/${id}`); }
  employees() { return this.http.get<any[]>(`${this.base}/owner/employees`); }
  employeeAttendanceCount(id: string) { return this.http.get<{ count: number }>(`${this.base}/owner/employees/${id}/attendance-count`); }
  createEmployee(data: any) { return this.http.post<any>(`${this.base}/owner/employees`, data); }
  updateEmployee(id: string, data: any) { return this.http.patch<any>(`${this.base}/owner/employees/${id}`, data); }
  deleteEmployee(id: string) { return this.http.delete<any>(`${this.base}/owner/employees/${id}`); }
  attendance(date: string, month: string) { return this.http.get<any>(`${this.base}/owner/attendance`, { params: { date, month } }); }
  reviewAttendance(id: string, decision: 'approve' | 'reject') { return this.http.patch<any>(`${this.base}/owner/attendance/${id}/review`, { decision }); }
  addManualAttendance(data: any) { return this.http.post<any>(`${this.base}/owner/attendance/manual`, data); }
  updateAttendance(id: string, data: any) { return this.http.patch<any>(`${this.base}/owner/attendance/${id}`, data); }
  deleteAttendance(id: string) { return this.http.delete<{ deleted: boolean }>(`${this.base}/owner/attendance/${id}`); }
  shopSettings() { return this.http.get<any>(`${this.base}/owner/settings`); }
  updateShopSettings(data: any) { return this.http.patch<any>(`${this.base}/owner/settings`, data); }
}
