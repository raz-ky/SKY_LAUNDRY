import { HttpInterceptorFn } from '@angular/common/http';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const employeeRequest = req.url.includes('/attendance/') && !req.url.endsWith('/attendance/login');
  const token = employeeRequest
    ? localStorage.getItem('sky_attendance_token')
    : localStorage.getItem('freshlaundy_token');
  return next(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req);
};
