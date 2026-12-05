import { HttpErrorResponse, HttpInterceptorFn, HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { environment } from '../../environments/environment';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const http = inject(HttpClient);
  // Employee credentials are only for /api/attendance/*; owner endpoints use
  // /api/owner/attendance/* and must keep the Supabase owner session token.
  const employeeRequest = req.url.includes('/api/attendance/') && !req.url.includes('/api/attendance/login');
  const token = employeeRequest
    ? localStorage.getItem('sky_attendance_token')
    : localStorage.getItem('freshlaundy_token');
  const refreshRequest = req.url.includes('/api/auth/refresh');
  const authorized = token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
  return next(authorized).pipe(catchError((error: HttpErrorResponse) => {
    const refreshToken = localStorage.getItem('freshlaundy_refresh_token');
    if (error.status !== 401 || !token || employeeRequest || refreshRequest || !refreshToken) return throwError(() => error);
    return http.post<any>(`${environment.apiUrl}/auth/refresh`, { refresh_token: refreshToken }).pipe(
      switchMap(session => {
        localStorage.setItem('freshlaundy_token', session.access_token);
        localStorage.setItem('freshlaundy_refresh_token', session.refresh_token);
        return next(req.clone({ setHeaders: { Authorization: `Bearer ${session.access_token}` } }));
      }),
      catchError(refreshError => {
        localStorage.removeItem('freshlaundy_token');
        localStorage.removeItem('freshlaundy_refresh_token');
        localStorage.removeItem('freshlaundy_role');
        return throwError(() => refreshError);
      })
    );
  }));
};
