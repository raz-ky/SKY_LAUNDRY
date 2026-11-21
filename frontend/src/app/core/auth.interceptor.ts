import { HttpInterceptorFn } from '@angular/common/http';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  // Employee credentials are only for /api/attendance/*; owner endpoints use
  // /api/owner/attendance/* and must keep the Supabase owner session token.
  const employeeRequest = req.url.includes('/api/attendance/') && !req.url.includes('/api/attendance/login');
  const token = employeeRequest
    ? localStorage.getItem('sky_attendance_token')
    : localStorage.getItem('freshlaundy_token');
  return next(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req);
};
