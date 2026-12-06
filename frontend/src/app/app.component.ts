import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AfterViewInit, Component, OnInit, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { NavigationEnd } from '@angular/router';
import { filter } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiService } from './core/api.service';
import { PrinterConnectionStatus, PrinterService } from './core/printer.service';
import { HomePageComponent } from './home/home-page.component';
import { LoginPageComponent } from './login/login-page.component';
import { AdminDashboardComponent } from './dashboard/admin-dashboard.component';
import { AttendancePageComponent } from './attendance/attendance-page.component';

type ServiceItem = { id?: string; name: string; description: string; icon?: string; price_per_kg: number; price_per_unit?: number; pricing_type?: 'kg'|'unit'; estimated_hours?: number };
type Order = { id: string; order_code: string; customer_name: string; customer_phone?: string; customer_id?: string|null; service_name: string; pricing_type?: 'kg'|'unit'; weight_kg: number; total_price: number; diskon?: number; metode_pembayaran?: string | null; status: string; status_pembayaran?: 'Belum Lunas' | 'Lunas'; paymentBusy?: boolean; created_at: string; updated_at?: string; tracking_token?: string; order_items?: any[]; items?: any[]; notes?: string };
type ReportBucket = { key: string; label: string; fullLabel: string; orders: number; revenue: number; cancelled: number };

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterOutlet, HomePageComponent, LoginPageComponent, AdminDashboardComponent, AttendancePageComponent],
  templateUrl: './app.component.html'
})
export class AppComponent implements OnInit, AfterViewInit {
  private api = inject(ApiService);
  private router = inject(Router);
  private printer = inject(PrinterService);
  view: 'landing' | 'login' | 'dashboard' | 'attendance' | 'tracking' | 'receipt' = 'landing';
  sessionLoading = true;
  role: 'owner' | 'admin' | null = null;
  fullName = '';
  today = new Date();
  tab = 'overview';
  mobileMenu = false;
  toast = '';
  toastError = false;
  services: ServiceItem[] = [];
  serviceIcons = [
    { value: 'fa-shirt', label: 'Pakaian' },
    { value: 'fa-jug-detergent', label: 'Mesin cuci' },
    { value: 'fa-box', label: 'Setrika / kemasan' },
    { value: 'fa-stopwatch', label: 'Express' },
    { value: 'fa-basket-shopping', label: 'Keranjang' },
    { value: 'fa-soap', label: 'Sabun' },
    { value: 'fa-water', label: 'Air' },
    { value: 'fa-sparkles', label: 'Bersih' }
  ];
  orders: Order[] = [];
  customers: any[] = [];
  report: any = {total_orders:0,processing_orders:0,completed_orders:0,revenue:0};
  dashboardLoading = false;
  customersLoading = false;
  financeLoading = false;
  employeesLoading = false;
  auditLoading = false;
  reportsLoading = false;
  reconciliationLoading = false;
  reportDataLoading = false;
  servicesLoading = true;
  paymentMethodDraft: 'Cash'|'Transfer'|'EDC'|'QRIS'|'' = '';
  paymentOrder: Order | null = null;
  dialog: { title: string; message: string; reason?: string; reasonRequired?: boolean; confirm: () => void } | null = null;
  pendingReviewExpense: any = null;
  expenseReviewReason = '';
  filteredOrders: Order[] = [];
  attendanceDetailLoading = false;
  showAttendanceDetailModal = false;
  attendanceDetailPdfBusy = false;
  orderFilter = 'Semua';
  expandedOrderId: string | null = null;
  orderFiltersOpen = false;
  adminSearch = '';
  filterDate = '';
  editingOrder: Order | null = null;
  editingService: ServiceItem | null = null;
  reportMode: 'day' | 'week' | 'month' = 'day';
  reportMetric: 'orders' | 'revenue' = 'orders';
  reportSeries: ReportBucket[] = [];
  yTicks: string[] = [];
  chartMax = 1;
  theme: 'light' | 'dark' = 'light';
  dashBars: { key: string; label: string; value: number; pct: number; title: string }[] = [];
  dashTicks: string[] = [];
  dashTotal = 0;
  private fmtWeekday = new Intl.DateTimeFormat('id-ID', { weekday: 'short' });
  private fmtShortDay = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' });
  private fmtFullDay = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  private fmtShortMonth = new Intl.DateTimeFormat('id-ID', { month: 'short' });
  private fmtFullMonth = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' });
  private fmtDayEnd = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  private fmtCompact = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 });
  trackCode = '';
  trackResult: any = null;
  trackError = '';
  email = '';
  password = '';
  busy = false;
  serviceBusy = false;
  printerBusy = false;
  printerStatus: PrinterConnectionStatus = { connected: false, name: null };
  printerMessage = '';
  newlyCreatedOrder: Order | null = null;
  showReceiptConfirmation = false;
  showOrderModal = false;
  orderError = '';
  newOrder: any = { customer_name:'', customer_phone:'', customer_id:null, service_name:'Cuci Setrika', pricing_type:'kg', weight_kg:1, diskon:0, payment_method:'', notes:'', items:[{nama_item:'',jumlah:1,catatan:''}] };
  newService = { name:'', description:'', icon:'fa-shirt', price_per_kg:7000, estimated_hours:24 };
  financeMode: 'day' | 'month' = 'day';
  financeDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  reconciliationDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  finance: any = { income: [], income_by_method: { Cash: 0, QRIS: 0, Transfer: 0, EDC: 0 }, expenses: [], total_income: 0, total_expense: 0, net: 0, categories: [] };
  expenseDraft: any = { tanggal: this.financeDate, kategori: 'Deterjen', keterangan: '', jumlah: null, bukti: '' };
  expenseCategories = ['Deterjen','Listrik','Gaji','Perawatan Mesin','Lain-lain'];
  editingExpenseId: string | null = null;
  employeeRows: any[] = [];
  employeeDraft: any = { nama: '', jabatan: '', no_hp: '', pin: '' };
  editingEmployeeId: string | null = null;
  attendanceDate = this.financeDate;
  attendanceMonth = this.financeDate.slice(0, 7);
  attendanceRows: any[] = [];
  attendanceMonthly: any[] = [];
  shopSettings: any = null;
  manualAttendance: any = { karyawan_id: '', tanggal: this.financeDate, status: 'Hadir', jam_masuk: '', jam_pulang: '', keterangan: '' };
  auditRows: any[] = [];
  auditPage = 0;
  auditFilters: any = { start: '', end: '', user_id: '', aksi: '' };
  sequenceGapStart = `${this.financeDate.slice(0,7)}-01`;
  sequenceGapEnd = this.financeDate;
  sequenceGaps: string[] = [];
  reconciliation: any = { expected: 0, deposited: 0, confirmed: 0, pending: 0, difference: 0, deposits: [] };
  depositDraft: any = { tanggal: this.financeDate, jumlah: null };
  deleteRequestRows: any[] = [];
  attendanceDetail: any = null;
  attendanceDetailEmployeeId = '';
  attendanceDetailMonth = this.financeDate.slice(0,7);
  customerDraft: any = { nama: '', no_hp: '' };
  editingCustomerId: string | null = null;
  customerSearch = '';

  ngOnInit() {
    let saved: string | null = null;
    try { saved = localStorage.getItem('freshlaundy_theme'); } catch {}
    this.theme = saved === 'dark' ? 'dark' : 'light';
    this.applyTheme();
    this.printer.status$.subscribe(status => this.printerStatus = status);
    void this.printer.reconnect().catch(error => {
      this.printerMessage = error instanceof Error ? error.message : 'Printer yang diizinkan tidak dapat disambungkan kembali.';
    });
    this.loadServices();
    this.router.events.pipe(filter(event => event instanceof NavigationEnd)).subscribe(() => this.applyRoute());
    this.restoreSession();
  }
  private restoreSession() {
    const token = localStorage.getItem('freshlaundy_token');
    if (!token) { this.sessionLoading=false; this.applyRoute(); return; }
    this.api.me().subscribe({
      next: result => this.setUser(result.user),
      error: (e: HttpErrorResponse) => {
        if (e.status === 401 || e.status === 403) this.clearDashboardSession();
        else { this.role = localStorage.getItem('freshlaundy_role') as 'owner'|'admin'|null; this.fullName = localStorage.getItem('freshlaundy_name') || ''; this.sessionLoading=false; this.applyRoute(); }
      }
    });
  }
  private setUser(user: any) { this.role = user?.role || null; this.fullName = user?.full_name || user?.email || ''; localStorage.setItem('freshlaundy_role', this.role || ''); localStorage.setItem('freshlaundy_name', this.fullName); this.sessionLoading=false; this.applyRoute(); }
  private clearDashboardSession() { this.sessionLoading=false; localStorage.removeItem('freshlaundy_token'); localStorage.removeItem('freshlaundy_refresh_token'); localStorage.removeItem('freshlaundy_role'); localStorage.removeItem('freshlaundy_name'); this.role=null; this.fullName=''; if (this.router.url !== '/login') void this.router.navigateByUrl('/login'); }
  private applyRoute() {
    const path = this.router.url.split('?')[0].replace(/\/$/, '') || '/';
    if (path === '/login') { this.view='login'; return; }
    if (path === '/absensi-karyawan') { this.view='attendance'; return; }
    if (/^\/lacak\/[a-f0-9]{64}$/i.test(path)) { this.view='tracking'; return; }
    if (/^\/nota\/[a-f0-9]{64}$/i.test(path)) { this.view='receipt'; return; }
    const employeeAttendance = path.match(/^\/karyawan\/([^/]+)\/absensi$/);
    if (employeeAttendance) { this.view='dashboard'; this.tab='employee-detail'; if(this.role==='owner') this.loadEmployeeAttendanceDetail(employeeAttendance[1]); return; }
    if (path === '/' || path === '/lacak') { this.view='landing'; if (path==='/lacak') window.setTimeout(() => document.getElementById('track')?.scrollIntoView({behavior:'smooth'})); return; }
    const tabs: Record<string,string> = {'/dashboard':'overview','/pesanan':'orders','/riwayat-pesanan':'order-history','/pelanggan':'customers','/layanan':'services','/keuangan':'finance','/absensi':'attendance','/karyawan':'employees','/laporan':'reports','/pengaturan':'settings','/jejak-audit':'audit','/rekonsiliasi-kas':'cash-reconciliation','/pengeluaran':'expense-request','/setoran':'deposit','/permintaan-hapus':'delete-requests'};
    if (tabs[path]) { this.view='dashboard'; this.tab=tabs[path]; if (this.role) { this.loadDashboard(); this.changeTabData(this.tab); } }
  }
  private changeTabData(tab: string) { if(tab==='finance') this.loadFinance(); if(tab==='employees') this.loadEmployees(); if(tab==='attendance') this.loadAttendance(); if(tab==='settings') this.loadOwnerSettings(); if(tab==='audit') this.loadAuditLogs(); if(tab==='reports') this.loadSequenceGaps(); if(tab==='cash-reconciliation') this.loadCashReconciliation(); if(tab==='delete-requests') this.loadDeleteRequests(); }
  ngAfterViewInit() {
    this.initLandingMotion();
    window.requestAnimationFrame(() => this.playHeroVideo());
  }
  private playHeroVideo() {
    const video = document.querySelector<HTMLVideoElement>('.hero-video');
    if (!video) return;
    video.muted = true;
    video.defaultMuted = true;
    video.volume = 0;
    video.playsInline = true;
    video.addEventListener('volumechange', () => {
      if (!video.muted || video.volume > 0) {
        video.muted = true;
        video.volume = 0;
      }
    });
    const start = () => {
      video.muted = true;
      video.volume = 0;
      if (video.paused) void video.play().catch(() => {});
    };
    video.addEventListener('canplay', start, { once: true });
    start();
  }
  private initLandingMotion() {
    const elements = Array.from(document.querySelectorAll<HTMLElement>('.landing .reveal-on-scroll'));
    if (!elements.length) return;
    if (!('IntersectionObserver' in window)) {
      elements.forEach(element => element.classList.add('is-visible'));
      return;
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -36px' });
    elements.forEach(element => observer.observe(element));
  }
  loadServices() { this.servicesLoading = true; this.api.services().subscribe({next: data => { this.services = data || []; if (!this.services.some(service => service.name === this.newOrder.service_name)) this.newOrder.service_name = this.services[0]?.name || ''; this.setOrderService(this.newOrder,this.newOrder.service_name); this.servicesLoading = false; }, error: () => { this.servicesLoading = false; }}); }
  serviceIcon(_service: ServiceItem) { return 'fa-shirt'; }
  notify(message: string, error = false) {
    this.toast = message; this.toastError = error;
    window.setTimeout(() => this.toast = '', 3200);
  }
  go(view: 'landing'|'login'|'dashboard'|'attendance') {
    if (view === 'dashboard' && !this.role) {
      this.view = 'login';
      this.notify('Silakan login owner atau admin terlebih dahulu.', true);
      return;
    }
    const paths: Record<'landing'|'login'|'dashboard'|'attendance',string> = { landing: '/', login: '/login', dashboard: '/dashboard', attendance: '/absensi-karyawan' };
    void this.router.navigateByUrl(paths[view]);
    this.view = view;
    this.mobileMenu = false;
    if (view === 'landing') { this.loadServices(); window.setTimeout(() => { this.initLandingMotion(); this.playHeroVideo(); }); }
    window.scrollTo({top:0,behavior:'smooth'});
  }
  login() {
    if (!this.email || !this.password) return;
    this.busy = true;
    this.api.login(this.email, this.password).subscribe({
      next: result => {
        if (!['owner', 'admin'].includes(result.user?.role)) { this.busy = false; this.notify('Akun ini tidak memiliki akses dashboard.', true); return; }
        localStorage.setItem('freshlaundy_token', result.access_token);
        if (result.refresh_token) localStorage.setItem('freshlaundy_refresh_token', result.refresh_token);
        localStorage.setItem('freshlaundy_role', result.user.role);
        localStorage.setItem('freshlaundy_name', result.user.full_name || result.user.email);
        this.role = result.user.role;
        this.fullName = result.user.full_name || result.user.email;
        this.password=''; this.busy=false; this.go('dashboard'); this.notify('Login berhasil.');
      },
      error: (e: HttpErrorResponse) => { this.busy=false; this.notify(e.error?.message || 'Gagal login. Periksa konfigurasi API.', true); }
    });
  }
  logout() { localStorage.removeItem('freshlaundy_token'); localStorage.removeItem('freshlaundy_refresh_token'); localStorage.removeItem('freshlaundy_role'); localStorage.removeItem('freshlaundy_name'); this.expenseDraft = { tanggal: this.financeDate, kategori: 'Deterjen', keterangan: '', jumlah: null, bukti: '' }; this.role = null; this.fullName = ''; this.go('landing'); this.notify('Anda telah keluar.'); }
  loadDashboard() {
    this.dashboardLoading = true;
    this.api.orders().subscribe({next: rows => { this.orders=rows; this.buildDashActivity(); this.applyFilter(); this.report = {...this.report, total_orders: rows.length, processing_orders: rows.filter(o => ['Diproses','Dicuci','Setrika'].includes(o.status)).length, completed_orders: rows.filter(o => ['Selesai','Diambil'].includes(o.status)).length, revenue: rows.filter(o => o.status_pembayaran === 'Lunas').reduce((sum,o) => sum + Number(o.total_price || 0),0)}; this.dashboardLoading=false; }, error: e => { this.dashboardLoading=false; this.notify(e.error?.message || 'Tidak dapat memuat pesanan.', true); }});
    this.reportDataLoading = true;
    this.api.reports().subscribe({next: r => { this.report = r; this.buildReportSeries(); this.reportDataLoading=false; }, error: () => { this.reportDataLoading=false; }});
    this.customersLoading=true;
    this.api.customers().subscribe({next: c => {this.customers=c || [];this.customersLoading=false;}, error: () => {this.customersLoading=false;}});
    this.servicesLoading = true;
    this.api.adminServices().subscribe({next: s => { this.services=s || []; if (!this.services.some(service => service.name === this.newOrder.service_name)) this.newOrder.service_name = this.services[0]?.name || ''; this.setOrderService(this.newOrder,this.newOrder.service_name); this.servicesLoading=false; }, error: () => { this.servicesLoading=false; }});
  }
  applyFilter() {
    const q=this.adminSearch.trim().toLowerCase();
    const from = this.filterDate ? new Date(`${this.filterDate}T00:00:00`) : null;
    const to = this.filterDate ? new Date(`${this.filterDate}T23:59:59.999`) : null;
    this.filteredOrders=this.orders.filter(o => {
      if (this.isHistoryOrder(o)) return false;
      if (this.orderFilter === 'Siap >3 hari') { if (o.status !== 'Selesai' || Date.now()-new Date(o.updated_at || o.created_at).getTime() <= 3*86400000) return false; }
      else if (this.orderFilter !== 'Semua' && o.status !== this.orderFilter) return false;
      if (q && !(o.order_code?.toLowerCase().includes(q) || o.customer_name?.toLowerCase().includes(q))) return false;
      if (from || to) {
        const d = new Date(o.created_at);
        if (from && d.getTime() < from.getTime()) return false;
        if (to && d.getTime() > to.getTime()) return false;
      }
      return true;
    });
  }
  addOrderItem(target: any) { target.items = [...(target.items || []), {nama_item:'',jumlah:1,catatan:''}]; }
  removeOrderItem(target: any, index: number) { if ((target.items || []).length > 1) target.items.splice(index,1); }
  totalPcs(target: any) { return (target?.items || []).reduce((sum: number,item: any)=>sum + (Number.isInteger(Number(item.jumlah)) && Number(item.jumlah)>0 ? Number(item.jumlah) : 0),0); }
  orderSubtotal(target: any) { const service=this.services.find(item=>item.name===target?.service_name); return service?.pricing_type==='unit' ? Number(service.price_per_unit || 0)*this.totalPcs(target) : Number(service?.price_per_kg || 0)*Number(target?.weight_kg || 0); }
  orderDiscountedTotal(target: any) { return Math.max(0,this.orderSubtotal(target)-Math.max(0,Number(target?.diskon || 0))); }
  setOrderService(target: any, name: string) { const service=this.services.find(item=>item.name===name); target.service_name=name; target.pricing_type=service?.pricing_type || 'kg'; }
  customerSuggestions(query: string) { const q=String(query || '').trim().toLowerCase(); return q ? this.customers.filter(row=>String(row.nama || row.customer_name || '').toLowerCase().includes(q) || String(row.no_hp || row.customer_phone || '').toLowerCase().includes(q)).slice(0,8) : []; }
  customerInputChanged(value: string) { this.customerSearch=value; this.newOrder.customer_id=null; }
  selectCustomerSuggestion(customer: any) { this.newOrder.customer_id=customer.id || null; this.newOrder.customer_name=customer.nama || customer.customer_name || ''; this.newOrder.customer_phone=customer.no_hp || customer.customer_phone || ''; this.customerSearch=this.newOrder.customer_name; }
  orderItems(order: any) { return order.order_items || order.items || []; }
  orderItemSummary(order: any) { return this.orderItems(order).map((item:any)=>`${item.nama_item} x${item.jumlah}${item.catatan ? ` (${item.catatan})` : ''}`).join(', '); }
  originalPrice(order: any) { return Number(order.total_price || 0) + Number(order.diskon || 0); }
  receiptUrl(order: any) { return order.tracking_token ? `${window.location.origin}/nota/${order.tracking_token}` : ''; }
  whatsappUrl(order: any, reminder = false) {
    const digits=String(order.customer_phone || '').replace(/\D/g,''); const normalized=digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
    if (normalized.length < 9 || normalized.length > 15 || !order.tracking_token) return '';
    const link=`${window.location.origin}/lacak/${order.tracking_token}`, receipt=this.receiptUrl(order), pcs=this.orderItems(order).reduce((sum:number,item:any)=>sum+Number(item.jumlah || 0),0);
    const base=`Halo ${order.customer_name}, `; let message='';
    if (reminder) message=`${base}cucian nota ${order.order_code} sudah siap sejak ${new Date(order.updated_at || order.created_at).toLocaleDateString('id-ID')} dan belum diambil. Mohon segera diambil ya, terima kasih. Nota: ${receipt}`;
    else if (order.status==='Selesai') message=`${base}cucianmu dengan nota ${order.order_code} sudah selesai dan siap diambil di Sky Laundry Rasau Jaya. Total Rp${Number(order.total_price).toLocaleString('id-ID')}. Terima kasih. Nota: ${receipt}`;
    else if (order.status==='Dicuci' || order.status==='Setrika') message=`${base}pesanan ${order.order_code} sedang ${order.status==='Dicuci'?'dicuci':'disetrika'} di Sky Laundry. Kami akan mengabari saat sudah siap diambil. Lacak cucian: ${link}. Nota: ${receipt}`;
    else if (order.status==='Diambil') message=`${base}pesanan ${order.order_code} sudah tercatat diambil. Terima kasih telah menggunakan Sky Laundry. Nota: ${receipt}`;
    else message=`Halo ${order.customer_name}, terima kasih sudah laundry di Sky Laundry. Nota ${order.order_code}: ${order.service_name} ${order.weight_kg || 0}kg. Rincian: ${this.orderItemSummary(order)} (total ${pcs} pcs). Total Rp${Number(order.total_price).toLocaleString('id-ID')}. Status bayar: ${order.status_pembayaran || 'Belum Lunas'}. Lacak cucian: ${link}. Buka nota: ${receipt}`;
    return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
  }
  clearDateRange() { this.filterDate = ''; this.applyFilter(); }
  toggleOrderCard(id: string) { this.expandedOrderId=this.expandedOrderId===id ? null : id; }
  isHistoryOrder(order: Order) { return order.status_pembayaran==='Lunas' && order.status==='Diambil'; }
  get historyOrders() { const q=this.adminSearch.trim().toLowerCase(); return this.orders.filter(order=>this.isHistoryOrder(order) && (!q || order.order_code.toLowerCase().includes(q) || order.customer_name.toLowerCase().includes(q))); }
  get activeOrderCount() { return this.orders.filter(order=>!this.isHistoryOrder(order)).length; }
  changeTab(tab: string) {
    const adminTabs = ['overview', 'orders', 'order-history', 'customers', 'services', 'settings', 'expense-request', 'deposit'];
    const ownerTabs = [...adminTabs, 'reports', 'finance', 'attendance', 'employees', 'audit', 'cash-reconciliation', 'delete-requests'];
    if (!(this.role === 'owner' ? ownerTabs : adminTabs).includes(tab)) {
      this.tab = 'overview';
      this.mobileMenu = false;
      this.notify('Menu ini hanya dapat dibuka oleh owner.', true);
      return;
    }
    if (this.tab !== tab) this.expenseDraft = { tanggal: this.financeDate, kategori: 'Deterjen', keterangan: '', jumlah: null, bukti: '' };
    this.tab=tab; this.mobileMenu=false;
    const paths: Record<string,string> = {overview:'/dashboard',orders:'/pesanan','order-history':'/riwayat-pesanan',customers:'/pelanggan',services:'/layanan',settings:'/pengaturan','expense-request':'/pengeluaran',deposit:'/setoran',finance:'/keuangan',attendance:'/absensi',employees:'/karyawan',reports:'/laporan',audit:'/jejak-audit','cash-reconciliation':'/rekonsiliasi-kas','delete-requests':'/permintaan-hapus'};
    const path = paths[tab] || '/dashboard';
    if (this.router.url.split('?')[0] === path) this.changeTabData(tab);
    else void this.router.navigateByUrl(path);
  }
  loadDeleteRequests() { if (this.role === 'owner') this.api.deleteRequests().subscribe({ next: rows => this.deleteRequestRows=rows || [], error: e => this.notify(e.error?.message || 'Antrean penghapusan gagal dimuat.', true) }); }
  loadEmployeeAttendanceDetail(id: string) { this.attendanceDetailEmployeeId=id; this.attendanceDetailLoading=true; this.api.employeeAttendanceDetail(id,this.attendanceDetailMonth).subscribe({next:data=>{this.attendanceDetail=data;this.attendanceDetailLoading=false;},error:e=>{this.attendanceDetailLoading=false;this.notify(e.error?.message || 'Detail absensi gagal dimuat.',true);}}); }
  openAttendanceDetailModal(employee: any) { this.attendanceDetailMonth=this.attendanceMonth; this.attendanceDetail=null; this.showAttendanceDetailModal=true; this.loadEmployeeAttendanceDetail(employee.id); }
  closeAttendanceDetailModal() { this.showAttendanceDetailModal=false; }
  async printAttendanceDetailPdf() {
    if (!this.attendanceDetail?.employee || this.attendanceDetailPdfBusy) return;
    this.attendanceDetailPdfBusy=true;
    try {
      const [{ jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
      const doc = new jsPDF({ unit:'pt', format:'a4' });
      const monthLabel = new Intl.DateTimeFormat('id-ID',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${this.attendanceDetailMonth}-01T00:00:00Z`));
      doc.setFontSize(16); doc.text(`Rincian Absensi — ${this.attendanceDetail.employee.nama}`,40,42);
      doc.setFontSize(11); doc.text(monthLabel,40,62);
      autoTableMod.default(doc,{startY:78,head:[['Tanggal','Status','Masuk','Pulang']],body:(this.attendanceDetail.days || []).map((day:any)=>[day.tanggal,day.status,day.jam_masuk ? new Date(day.jam_masuk).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Jakarta'}) : '—',day.jam_pulang ? new Date(day.jam_pulang).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Jakarta'}) : '—']),styles:{fontSize:9},headStyles:{fillColor:[12,126,137]}});
      const safeName=String(this.attendanceDetail.employee.nama).replace(/[^a-z0-9-]+/gi,'-');
      doc.save(`absensi-${safeName}-${this.attendanceDetailMonth}.pdf`);
    } catch { this.notify('PDF rincian absensi gagal dibuat.',true); }
    finally { this.attendanceDetailPdfBusy=false; }
  }
  openEmployeeAttendance(employee: any) { this.attendanceDetailMonth=this.attendanceMonth; void this.router.navigateByUrl(`/karyawan/${employee.id}/absensi`); this.loadEmployeeAttendanceDetail(employee.id); }
  changeAttendanceDetailMonth(month: string) { this.attendanceDetailMonth=month; if(this.attendanceDetailEmployeeId) this.loadEmployeeAttendanceDetail(this.attendanceDetailEmployeeId); }
  decideDeleteRequest(row: any, decision: 'approve'|'reject') {
    const run = (reason = '') => this.api.decideDeleteRequest(row.id, decision, reason).subscribe({ next: () => { this.loadDeleteRequests(); this.loadDashboard(); this.notify(decision === 'approve' ? 'Penghapusan disetujui dan dijalankan.' : 'Permintaan penghapusan ditolak.'); }, error: e => this.notify(e.error?.message || 'Keputusan penghapusan gagal.', true) });
    if (decision === 'reject') this.dialog={title:`Tolak penghapusan ${row.target_label}`,message:'Tuliskan alasan penolakan.',reason:'',reasonRequired:true,confirm:()=>run(this.dialog?.reason || '')};
    else { const paidOrder=row.entity_type==='order' && row.snapshot?.status_pembayaran==='Lunas'; this.dialog={title:`Setujui penghapusan ${row.target_label}`,message:paidOrder?'Masukkan alasan owner untuk menghapus pesanan Lunas.':'Data akan dihapus dan dicatat dalam Jejak Audit.',reason:paidOrder?'':undefined,reasonRequired:paidOrder,confirm:()=>run(this.dialog?.reason || '')}; }
  }
  loadFinance() {
    if (this.role !== 'owner') return;
    this.financeLoading = true;
    this.api.ownerFinance(this.financeMode, this.financeMode === 'day' ? this.financeDate : this.financeDate.slice(0, 7)).subscribe({
      next: data => { this.finance = data; this.financeLoading=false; },
      error: (e: HttpErrorResponse) => { this.financeLoading=false; this.notify(e.error?.message || 'Laporan keuangan gagal dimuat.', true); }
    });
  }
  onFinanceModeChange() {
    if (this.financeMode === 'month') this.financeDate = this.financeDate.slice(0, 7);
    else if (this.financeDate.length === 7) this.financeDate = `${this.financeDate}-01`;
    this.loadFinance();
  }
  loadAuditLogs() {
    if (this.role !== 'owner') return;
    this.auditLoading = true;
    const filters = Object.fromEntries(Object.entries(this.auditFilters).filter(([, value]) => Boolean(value)));
    this.auditPage = 0;
    this.api.auditLogs(filters).subscribe({ next: rows => { this.auditRows = rows; this.auditLoading=false; }, error: (e: HttpErrorResponse) => { this.auditLoading=false; this.notify(e.error?.message || 'Jejak audit gagal dimuat.', true); } });
  }
  get pagedAuditRows() { return this.auditRows.slice(this.auditPage * 20, (this.auditPage + 1) * 20); }
  get auditPageCount() { return Math.max(1, Math.ceil(this.auditRows.length / 20)); }
  loadSequenceGaps() {
    if (this.role !== 'owner') return;
    this.reportsLoading = true;
    this.api.orderSequenceGaps(this.sequenceGapStart, this.sequenceGapEnd).subscribe({
      next: result => { this.sequenceGaps = result.missing || []; this.reportsLoading=false; },
      error: (e: HttpErrorResponse) => { this.reportsLoading=false; this.notify(e.error?.message || 'Pemeriksaan nomor nota gagal.', true); }
    });
  }
  loadCashReconciliation() {
    if (this.role !== 'owner') return;
    this.reconciliationLoading=true;
    this.api.cashReconciliation(this.reconciliationDate).subscribe({ next: data => {this.reconciliation=data;this.reconciliationLoading=false;}, error: (e: HttpErrorResponse) => {this.reconciliationLoading=false;this.notify(e.error?.message || 'Rekonsiliasi kas gagal dimuat.', true);} });
  }
  saveCashDeposit() {
    this.api.createCashDeposit(this.depositDraft).subscribe({
      next: () => { this.depositDraft = { tanggal: this.financeDate, jumlah: null }; if (this.role === 'owner') this.loadCashReconciliation(); this.notify('Setoran tunai tercatat.'); },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Setoran tunai gagal disimpan.', true)
    });
  }
  confirmCashDeposit(deposit: any) {
    this.api.confirmCashDeposit(deposit.id).subscribe({ next: () => { this.loadCashReconciliation(); this.notify('Setoran dikonfirmasi.'); }, error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Konfirmasi setoran gagal.', true) });
  }
  saveExpense() {
    if (!this.editingExpenseId && !this.expenseDraft.bukti) { this.notify('Foto bukti pengeluaran wajib dilampirkan.', true); return; }
    const request = this.editingExpenseId
      ? this.api.updateExpense(this.editingExpenseId, this.expenseDraft)
      : this.api.createExpense(this.expenseDraft);
    request.subscribe({
      next: () => { this.expenseDraft = { tanggal: this.financeDate, kategori: 'Deterjen', keterangan: '', jumlah: null, bukti: '' }; this.editingExpenseId = null; if (this.role === 'owner') this.loadFinance(); this.notify(this.role === 'owner' ? 'Pengeluaran tersimpan.' : 'Pengajuan pengeluaran dikirim untuk persetujuan owner.'); },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Pengeluaran gagal disimpan.', true)
    });
  }
  async onExpenseProofSelected(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { this.notify('Bukti harus berupa file gambar.', true); return; }
    if (file.size > 2.5 * 1024 * 1024) { this.notify('Ukuran foto bukti maksimal 2,5 MB.', true); return; }
    this.expenseDraft.bukti = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('File bukti gagal dibaca.'));
      reader.readAsDataURL(file);
    }).catch(error => { this.notify(error.message, true); return ''; });
  }
  reviewExpense(expense: any, decision: 'approve'|'reject') {
    if (decision === 'reject') { this.pendingReviewExpense = expense; this.expenseReviewReason = ''; return; }
    this.submitExpenseReview(expense, decision, '');
  }
  submitExpenseReview(expense: any, decision: 'approve'|'reject', reason: string) { this.api.reviewExpense(expense.id, decision, reason).subscribe({ next: () => { this.loadFinance(); this.notify(decision === 'approve' ? 'Pengeluaran disetujui.' : 'Pengeluaran ditolak.'); }, error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Persetujuan pengeluaran gagal.', true) }); this.pendingReviewExpense = null; }
  editExpense(expense: any) { this.editingExpenseId = expense.id; this.expenseDraft = { ...expense, jumlah: Number(expense.jumlah), bukti: '' }; }
  cancelExpenseEdit() { this.editingExpenseId = null; this.expenseDraft = { tanggal: this.financeDate, kategori: 'Deterjen', keterangan: '', jumlah: null, bukti: '' }; }
  deleteExpense(expense: any) {
    this.dialog = { title: 'Hapus pengeluaran', message: `Hapus pengeluaran ${this.money(expense.jumlah)}?`, confirm: () => this.api.deleteExpense(expense.id).subscribe({ next: () => { this.loadFinance(); this.notify('Pengeluaran dihapus.'); }, error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Pengeluaran gagal dihapus.', true) }) };
  }
  confirmDialog() { const current = this.dialog; if (!current) return; if (current.reasonRequired && !current.reason?.trim()) { this.notify('Alasan wajib diisi.', true); return; } current.confirm(); this.dialog = null; }
  loadEmployees() {
    if (this.role !== 'owner') return;
    this.employeesLoading = true;
    this.api.employees().subscribe({ next: rows => { this.employeeRows = rows; this.employeesLoading=false; }, error: (e: HttpErrorResponse) => { this.employeesLoading=false; this.notify(e.error?.message || 'Data karyawan gagal dimuat.', true); } });
  }
  saveEmployee() {
    const request = this.editingEmployeeId
      ? this.api.updateEmployee(this.editingEmployeeId, this.employeeDraft)
      : this.api.createEmployee(this.employeeDraft);
    request.subscribe({
      next: () => { this.employeeDraft = { nama: '', jabatan: '', no_hp: '', pin: '' }; this.editingEmployeeId = null; this.loadEmployees(); this.notify('Data karyawan tersimpan.'); },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Data karyawan gagal disimpan.', true)
    });
  }
  editEmployee(employee: any) { this.editingEmployeeId = employee.id; this.employeeDraft = { nama: employee.nama, jabatan: employee.jabatan, no_hp: employee.no_hp, pin: '' }; }
  cancelEmployeeEdit() { this.editingEmployeeId = null; this.employeeDraft = { nama: '', jabatan: '', no_hp: '', pin: '' }; }
  deactivateEmployee(employee: any) {
    this.dialog = { title: `Nonaktifkan ${employee.nama}`, message: 'Karyawan tidak dapat login absensi sampai diaktifkan kembali.', confirm: () => this.api.updateEmployee(employee.id, { aktif: false }).subscribe({ next: () => { this.loadEmployees(); this.notify('Akun karyawan dinonaktifkan.'); }, error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Akun karyawan gagal dinonaktifkan.', true) }) };
  }
  deleteEmployee(employee: any) {
    if (this.role !== 'owner') return;
    this.api.employeeAttendanceCount(employee.id).subscribe({
      next: result => {
        const count = Number(result?.count || 0);
        this.dialog = { title: `Hapus karyawan ${employee.nama}`, message: `Jumlah catatan absensi: ${count}. Seluruh catatan absensi dan fotonya ikut dihapus.`, confirm: () => this.api.deleteEmployee(employee.id).subscribe({
          next: result => {
            this.employeeRows = this.employeeRows.filter(row => row.id !== employee.id);
            if (this.editingEmployeeId === employee.id) this.cancelEmployeeEdit();
            this.loadAttendance();
            this.notify(`Karyawan dihapus; ${result.attendanceDeleted || 0} catatan absensi ikut dihapus.`);
          },
          error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Karyawan gagal dihapus.', true)
        }) };
      },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Jumlah catatan absensi gagal dimuat; karyawan tidak dihapus.', true)
    });
  }
  loadAttendance() {
    if (this.role !== 'owner') return;
    this.loadEmployees();
    this.api.attendance(this.attendanceDate, this.attendanceMonth).subscribe({
      next: result => { this.attendanceRows = result.daily || []; this.attendanceMonthly = result.monthly || []; },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Data absensi gagal dimuat.', true)
    });
  }
  reviewAttendance(row: any, decision: 'approve' | 'reject') {
    this.api.reviewAttendance(row.id, decision).subscribe({ next: () => { this.loadAttendance(); this.notify(decision === 'approve' ? 'Pengajuan disetujui.' : 'Pengajuan ditolak.'); }, error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Keputusan absensi gagal disimpan.', true) });
  }
  deleteAttendance(row: any) {
    if (this.role !== 'owner') return;
    const employeeName = row.karyawan?.nama || 'karyawan';
    const date = String(row.tanggal || '');
    const [year, month, day] = date.split('-');
    const formattedDate = year && month && day ? `${day}/${month}/${year}` : date;
    this.dialog = { title: `Hapus absensi ${employeeName}`, message: `Hapus catatan tanggal ${formattedDate} dan foto selfie terkait?`, confirm: () => this.api.deleteAttendance(row.id).subscribe({
      next: () => { this.loadAttendance(); this.notify(`Catatan absensi ${employeeName} tanggal ${formattedDate} dihapus.`); },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Catatan absensi gagal dihapus.', true)
    }) };
  }
  saveManualAttendance() {
    this.api.addManualAttendance(this.manualAttendance).subscribe({ next: () => { this.loadAttendance(); this.notify('Absensi manual tersimpan.'); }, error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Absensi manual gagal disimpan.', true) });
  }
  loadOwnerSettings() {
    if (this.role !== 'owner') return;
    this.api.shopSettings().subscribe({ next: data => this.shopSettings = { ...data }, error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Pengaturan toko gagal dimuat.', true) });
  }
  saveOwnerSettings() {
    if (!this.shopSettings) return;
    this.api.updateShopSettings(this.shopSettings).subscribe({ next: data => { this.shopSettings = data; this.notify('Pengaturan absensi tersimpan.'); }, error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Pengaturan absensi gagal disimpan.', true) });
  }
  trackOrder() {
    if (!this.trackCode.trim()) return;
    this.trackResult=null; this.trackError='';
    this.api.track(this.trackCode.trim()).subscribe({
      next: result => this.trackResult=result,
      error: e => this.trackError=e.error?.message || 'Pesanan tidak ditemukan. Jalankan backend dan konfigurasi database.'
    });
  }
  createOrder() {
    this.orderError='';
    this.busy=true;
    this.api.createOrder(this.newOrder).subscribe({
      next: order => { this.orders.unshift(order); this.applyFilter(); this.showOrderModal=false; this.busy=false; this.newOrder={customer_name:'',customer_phone:'',customer_id:null,service_name:this.services[0]?.name || '',pricing_type:'kg',weight_kg:1,diskon:0,payment_method:'',notes:'',items:[{nama_item:'',jumlah:1,catatan:''}]}; this.newlyCreatedOrder=order; this.showReceiptConfirmation=true; this.loadDashboard(); this.notify('Pesanan berhasil dibuat.'); },
      error: e => { this.busy=false; this.orderError=e.error?.message || e.message || 'Pesanan gagal disimpan. Periksa pelanggan, layanan, rincian pakaian, dan koneksi.'; this.notify(this.orderError, true); }
    });
  }
  async connectPrinter() {
    if (this.printerBusy) return;
    this.printerBusy = true;
    this.printerMessage = '';
    try {
      const status = await this.printer.connect();
      this.notify(`Printer terhubung: ${status.name || 'Printer Bluetooth'}.`);
    } catch (error) {
      this.printerMessage = error instanceof Error ? error.message : 'Gagal menghubungkan printer Bluetooth.';
      this.notify(this.printerMessage, true);
    } finally {
      this.printerBusy = false;
    }
  }
  disconnectPrinter() {
    this.printer.disconnect();
    this.printerMessage = '';
    this.notify('Printer diputuskan.');
  }
  async printOrderReceipt(order: Order): Promise<boolean> {
    if (!this.printer.isConnected()) {
      this.notify('Printer belum terhubung di perangkat ini. Hubungkan printer dulu di Pengaturan.', true);
      return false;
    }
    try {
      await this.printer.printReceipt(order);
      this.notify(`Struk ${order.order_code} dikirim ke printer.`);
      return true;
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Gagal mencetak struk.', true);
      return false;
    }
  }
  async printNewlyCreatedReceipt() {
    const order = this.newlyCreatedOrder;
    if (order && await this.printOrderReceipt(order)) this.showReceiptConfirmation = false;
  }
  closeReceiptConfirmation() { this.showReceiptConfirmation = false; }
  goToPrinterSettings() {
    this.showReceiptConfirmation = false;
    this.changeTab('settings');
  }
  updateStatus(order: Order, status: string) {
    if (order.status_pembayaran === 'Lunas' && status === 'Dibatalkan' && this.role === 'owner') {
      this.dialog = { title: `Batalkan order Lunas ${order.order_code}`, message: 'Masukkan alasan pembatalan.', reason: '', reasonRequired: true, confirm: () => this.submitOrderStatus(order, status, this.dialog?.reason || '') };
      return;
    }
    this.submitOrderStatus(order, status, '');
  }
  private submitOrderStatus(order: Order, status: string, reason: string) {
    this.api.updateStatus(order.id,status,reason).subscribe({
      next: updated => { Object.assign(order,updated); this.applyFilter(); this.loadDashboard(); this.notify('Status pesanan diperbarui.'); },
      error: e => this.notify(e.error?.message || 'Gagal memperbarui status.', true)
    });
  }
  updatePaymentStatus(order: Order, status: 'Belum Lunas' | 'Lunas') {
    if (status === 'Lunas') {
      this.paymentOrder = order;
      this.paymentMethodDraft = '';
      return;
    }
    if (this.role === 'owner') {
      this.dialog = { title: `Batalkan status Lunas ${order.order_code}`, message: 'Masukkan alasan pembatalan pembayaran.', reason: '', reasonRequired: true, confirm: () => this.submitPaymentStatus(order, status, null, this.dialog?.reason || '') };
      return;
    }
    this.submitPaymentStatus(order, status, null, '');
  }
  confirmPaymentMethod() {
    const order = this.paymentOrder;
    if (!order) return;
    if (!this.paymentMethodDraft) { this.notify('Pilih metode pembayaran terlebih dahulu.', true); return; }
    this.paymentOrder = null;
    this.submitPaymentStatus(order, 'Lunas', this.paymentMethodDraft, '');
  }
  private submitPaymentStatus(order: Order, status: 'Belum Lunas' | 'Lunas', method: string | null, reason: string) {
    order.paymentBusy = true;
    this.api.updatePaymentStatus(order.id, status, method, reason).subscribe({
      next: updated => {
        Object.assign(order, updated);
        order.paymentBusy = false;
        if (this.role === 'owner') this.api.reports().subscribe({ next: report => { this.report = report; this.buildReportSeries(); } });
        this.notify(status === 'Lunas' ? `Pesanan ${order.order_code} ditandai Lunas (${method}).` : `Status pembayaran ${order.order_code} dibatalkan.`);
      },
      error: (e: HttpErrorResponse) => {
        order.paymentBusy = false;
        this.notify(e.error?.message || 'Status pembayaran gagal diperbarui.', true);
      }
    });
  }

  /* ---------- Pesanan: edit & hapus ---------- */
  openEditOrder(order: Order) {
    this.editingOrder = { ...order, weight_kg: Number(order.weight_kg), items: this.orderItems(order).map((item:any)=>({...item})) };
    this.showOrderModal = false;
  }
  saveEditOrder() {
    const o = this.editingOrder;
    if (!o) return;
    if (!o.customer_name?.trim() || !o.service_name || !(Number(o.weight_kg) > 0)) {
      this.notify('Nama, layanan, dan berat wajib valid.', true); return;
    }
    this.busy = true;
    this.api.updateOrder(o.id, {
      customer_name: o.customer_name.trim(),
      customer_phone: o.customer_phone || '',
      service_name: o.service_name,
      weight_kg: Number(o.weight_kg),
      diskon: Number(o.diskon || 0),
      notes: o.notes || ''
      ,items:o.items || []
    }).subscribe({
      next: updated => {
        this.orders = this.orders.map(x => x.id === updated.id ? updated : x);
        this.applyFilter(); this.editingOrder = null; this.busy = false;
        this.loadDashboard();
        this.notify('Pesanan diperbarui.');
      },
      error: (e: HttpErrorResponse) => { this.busy = false; this.notify(e.error?.message || 'Gagal memperbarui pesanan.', true); }
    });
  }
  deleteOrder(order: Order) {
    if (this.role === 'admin') { this.dialog={title:`Minta hapus pesanan ${order.order_code}`,message:`Permintaan akan dikirim ke owner untuk pesanan ${order.customer_name}.`,reason:'',reasonRequired:true,confirm:()=>this.api.deleteRequest('order',order.id,this.dialog?.reason || '').subscribe({next:()=>this.notify('Permintaan hapus masuk antrean owner.'),error:e=>this.notify(e.error?.message || 'Permintaan gagal.',true)})}; return; }
    const required = order.status_pembayaran === 'Lunas';
    this.dialog = { title: `Hapus pesanan ${order.order_code}`, message: `Hapus pesanan milik ${order.customer_name}?`, reason: '', reasonRequired: required, confirm: () => this.api.deleteOrder(order.id, this.dialog?.reason || '').subscribe({
      next: () => {
        this.orders = this.orders.filter(x => x.id !== order.id);
        this.applyFilter(); this.loadDashboard();
        this.notify('Pesanan dihapus.');
      },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Gagal menghapus pesanan.', true)
    }) };
  }
  addService() {
    if (this.role !== 'owner') return;
    const payload = {
      name: String(this.newService.name || '').trim(),
      description: String(this.newService.description || '').trim(),
      icon: 'fa-shirt',
      price_per_kg: Number(this.newService.price_per_kg),
      estimated_hours: Number(this.newService.estimated_hours),
      is_active: true
    };
    if (!payload.name) {
      this.notify('Nama layanan wajib diisi.', true);
      return;
    }
    if (!Number.isFinite(payload.price_per_kg) || payload.price_per_kg < 0) {
      this.notify('Harga layanan harus berupa angka 0 atau lebih.', true);
      return;
    }
    if (!Number.isInteger(payload.estimated_hours) || payload.estimated_hours < 1) {
      this.notify('Estimasi waktu harus berupa bilangan bulat minimal 1 jam.', true);
      return;
    }

    this.serviceBusy = true;
    this.api.createService(payload).subscribe({
      next: service => {
        this.services = [service, ...this.services];
        this.newService = {name:'',description:'',icon:'fa-shirt',price_per_kg:7000,estimated_hours:24};
        this.serviceBusy = false;
        this.notify('Layanan berhasil ditambahkan.');
      },
      error: (e: HttpErrorResponse) => {
        this.serviceBusy = false;
        this.notify(e.error?.message || 'Gagal menambah layanan. Periksa koneksi API dan coba lagi.', true);
      }
    });
  }
  /* ---------- Pelanggan: hapus data ---------- */
  deleteCustomer(customer: any) {
    if (this.role === 'admin') { this.dialog={title:`Minta hapus pelanggan ${customer.nama || customer.customer_name}`,message:'Owner akan meninjau permintaan ini.',reason:'',reasonRequired:true,confirm:()=>this.api.deleteRequest('customer',customer.id,this.dialog?.reason || '').subscribe({next:()=>this.notify('Permintaan hapus masuk antrean owner.'),error:e=>this.notify(e.error?.message || 'Permintaan gagal.',true)})}; return; }
    this.dialog = { title: `Hapus pelanggan ${customer.nama || customer.customer_name}`, message: 'Seluruh riwayat pesanannya ikut dihapus.', confirm: () => this.api.deleteCustomerById(customer.id).subscribe({
      next: res => { this.notify(`${res.deleted} pesanan ${customer.customer_name} dihapus.`); this.loadDashboard(); },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Gagal menghapus pelanggan.', true)
    }) };
  }
  editCustomer(customer: any) { this.editingCustomerId=customer.id; this.customerDraft={nama:customer.nama || customer.customer_name || '',no_hp:customer.no_hp || customer.customer_phone || ''}; }
  saveCustomer() { this.api.saveCustomer(this.customerDraft,this.editingCustomerId || undefined).subscribe({next:()=>{this.customerDraft={nama:'',no_hp:''};this.editingCustomerId=null;this.api.customers().subscribe({next:rows=>this.customers=rows || []});this.notify('Data pelanggan tersimpan.');},error:e=>this.notify(e.error?.message || 'Data pelanggan gagal disimpan.',true)}); }

  /* ---------- Layanan: edit & hapus ---------- */
  openEditService(service: ServiceItem) { if (this.role === 'owner') this.editingService = { ...service }; }
  saveEditService() {
    if (this.role !== 'owner') return;
    const s = this.editingService;
    if (!s || !s.id) return;
    if (!s.name.trim() || !(Number(s.price_per_kg) >= 0)) { this.notify('Nama dan harga layanan wajib valid.', true); return; }
    const originalName = this.services.find(x => x.id === s.id)?.name;
    this.api.updateService(s.id, {
      name: s.name.trim(),
      description: s.description || '',
      icon: this.serviceIcon(s),
      price_per_kg: Number(s.price_per_kg),
      estimated_hours: Number(s.estimated_hours) || 24
    }).subscribe({
      next: updated => {
        this.services = this.services.map(x => x.id === updated.id ? updated : x);
        if (originalName && this.newOrder.service_name === originalName) this.newOrder.service_name = updated.name;
        this.editingService = null;
        this.notify('Layanan diperbarui.');
      },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Gagal memperbarui layanan.', true)
    });
  }
  deleteService(service: ServiceItem) {
    if (!service.id) return;
    if (this.role === 'admin') { this.dialog={title:`Minta hapus layanan ${service.name}`,message:'Owner akan meninjau permintaan ini.',reason:'',reasonRequired:true,confirm:()=>this.api.deleteRequest('service',service.id!,this.dialog?.reason || '').subscribe({next:()=>this.notify('Permintaan hapus masuk antrean owner.'),error:e=>this.notify(e.error?.message || 'Permintaan gagal.',true)})}; return; }
    this.dialog = { title: `Hapus layanan ${service.name}`, message: 'Layanan akan hilang dari katalog dan tidak dapat dipilih pada pesanan baru.', confirm: () => this.api.deleteService(service.id!).subscribe({
      next: () => {
        this.services = this.services.filter(x => x.id !== service.id);
        if (this.newOrder.service_name === service.name && this.services.length) this.newOrder.service_name = this.services[0].name;
        this.notify('Layanan dihapus.');
      },
      error: (e: HttpErrorResponse) => this.notify(e.error?.message || 'Gagal menghapus layanan.', true)
    }) };
  }

  /* ---------- Laporan: grafik per hari/minggu/bulan ---------- */
  setReportMode(mode: 'day' | 'week' | 'month') { this.reportMode = mode; this.buildReportSeries(); }
  setReportMetric(metric: 'orders' | 'revenue') { this.reportMetric = metric; this.refreshChartScale(); }
  private ymd(d: Date) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  private bucketKey(d: Date) {
    if (this.reportMode === 'day') return `d${this.ymd(d)}`;
    if (this.reportMode === 'week') {
      const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7);
      return `w${this.ymd(start)}`;
    }
    return `m${d.getFullYear()}-${d.getMonth() + 1}`;
  }
  buildReportSeries() {
    const rows: { total_price: number; status: string; status_pembayaran: string; created_at: string }[] = Array.isArray(this.report?.rows) ? this.report.rows : [];
    const now = new Date();
    const buckets: ReportBucket[] = [];
    if (this.reportMode === 'day') {
      for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        buckets.push({ key: `d${this.ymd(d)}`, label: this.fmtShortDay.format(d), fullLabel: this.fmtFullDay.format(d), orders: 0, revenue: 0, cancelled: 0 });
      }
    } else if (this.reportMode === 'week') {
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const mondayOffset = (today.getDay() + 6) % 7;
      for (let i = 7; i >= 0; i--) {
        const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - mondayOffset - i * 7);
        const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
        buckets.push({ key: `w${this.ymd(start)}`, label: this.fmtShortDay.format(start), fullLabel: `${this.fmtShortDay.format(start)}\u2013${this.fmtDayEnd.format(end)}`, orders: 0, revenue: 0, cancelled: 0 });
      }
    } else {
      for (let i = 11; i >= 0; i--) {
        const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
        buckets.push({ key: `m${m.getFullYear()}-${m.getMonth() + 1}`, label: this.fmtShortMonth.format(m), fullLabel: this.fmtFullMonth.format(m), orders: 0, revenue: 0, cancelled: 0 });
      }
    }
    const index = new Map<string, ReportBucket>(buckets.map(b => [b.key, b]));
    for (const row of rows) {
      const d = new Date(row.created_at);
      if (Number.isNaN(d.getTime())) continue;
      const bucket = index.get(this.bucketKey(d));
      if (bucket) {
        bucket.orders += 1;
        if (row.status === 'Dibatalkan') bucket.cancelled += 1;
        if (row.status_pembayaran === 'Lunas') bucket.revenue += Number(row.total_price) || 0;
      }
    }
    this.reportSeries = buckets;
    this.refreshChartScale();
  }
  private niceMax(v: number) {
    if (v <= 0) return this.reportMetric === 'orders' ? 10 : 100000;
    const exp = Math.floor(Math.log10(v));
    const base = Math.pow(10, exp);
    const n = v / base;
    const mult = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return mult * base;
  }
  refreshChartScale() {
    const max = this.reportSeries.reduce((m, b) => Math.max(m, this.metricValue(b)), 0);
    this.chartMax = this.niceMax(max) || 1;
    this.yTicks = [1, 0.75, 0.5, 0.25, 0].map(t => this.tickLabel(this.chartMax * t));
  }
  tickLabel(v: number) { return this.reportMetric === 'orders' ? String(Math.round(v)) : `Rp ${this.fmtCompact.format(v)}`; }
  metricValue(b: ReportBucket) { return this.reportMetric === 'orders' ? b.orders : b.revenue; }
  metricLabel(b: ReportBucket) { return this.reportMetric === 'orders' ? String(b.orders) : this.fmtCompact.format(b.revenue); }
  barPct(b: ReportBucket) {
    const v = this.metricValue(b);
    if (v <= 0) return 0;
    return Math.min(100, Math.max(3, (v / (this.chartMax || 1)) * 100));
  }
  get seriesTotal() { return this.reportSeries.reduce((s, b) => s + b.orders, 0); }
  get seriesRevenue() { return this.reportSeries.reduce((s, b) => s + b.revenue, 0); }
  get seriesCancelled() { return this.reportSeries.reduce((s, b) => s + b.cancelled, 0); }
  private exportModeLabel() { return this.reportMode === 'day' ? 'harian' : this.reportMode === 'week' ? 'mingguan' : 'bulanan'; }
  private exportStamp() { const d = new Date(); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }
  private csvLine(values: Array<string | number>) {
    return values.map(value => typeof value === 'number' ? String(value) : `"${value.replace(/"/g, '""')}"`).join(';');
  }
  private csvAmount(value: number) {
    return new Intl.NumberFormat('id-ID', { useGrouping: false, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value);
  }

  /* ---------- Grafik aktivitas pesanan (dashboard, data riil) ---------- */
  buildDashActivity() {
    const now = new Date();
    const counts = new Map<string, number>();
    for (const o of this.orders) {
      const d = new Date(o.created_at);
      if (Number.isNaN(d.getTime())) continue;
      const key = `d${this.ymd(d)}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const bars: { key: string; label: string; value: number; pct: number; title: string }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = `d${this.ymd(d)}`;
      bars.push({ key, label: this.fmtWeekday.format(d), value: counts.get(key) || 0, pct: 0, title: '' });
    }
    const max = Math.max(...bars.map(b => b.value), 1);
    const nice = this.niceMax(max);
    for (const b of bars) {
      b.pct = b.value === 0 ? 0 : Math.max(3, (b.value / nice) * 100);
      b.title = `${this.fmtFullDay.format(new Date(b.key.slice(1)))}: ${b.value} pesanan`;
    }
    this.dashBars = bars;
    this.dashTicks = [1, 0.75, 0.5, 0.25, 0].map(t => String(Math.round(nice * t)));
    this.dashTotal = bars.reduce((s, b) => s + b.value, 0);
  }

  /* ---------- Tema terang/gelap ---------- */
  toggleTheme() { this.setTheme(this.theme === 'dark' ? 'light' : 'dark'); }
  exportCsv() {
    if (!this.reportSeries.length) { this.notify('Tidak ada data untuk diekspor.', true); return; }
    const firstPeriod = this.reportSeries[0].fullLabel;
    const lastPeriod = this.reportSeries[this.reportSeries.length - 1].fullLabel;
    const generatedAt = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short' }).format(new Date());
    const activeOrders = this.seriesTotal - this.seriesCancelled;
    const cancellationRate = this.seriesTotal ? `${this.csvAmount((this.seriesCancelled / this.seriesTotal) * 100)}%` : '0%';
    const lines = [
      'sep=;',
      this.csvLine(['LAPORAN SKY LAUNDRY']),
      this.csvLine(['Jenis laporan', `Ringkasan ${this.exportModeLabel()}`]),
      this.csvLine(['Rentang laporan', `${firstPeriod} – ${lastPeriod}`]),
      this.csvLine(['Waktu ekspor', generatedAt]),
      '',
      this.csvLine(['RINGKASAN', 'NILAI']),
      this.csvLine(['Total pesanan', this.seriesTotal]),
      this.csvLine(['Pesanan aktif', activeOrders]),
      this.csvLine(['Pesanan dibatalkan', this.seriesCancelled]),
      this.csvLine(['Tingkat pembatalan', cancellationRate]),
      this.csvLine(['Pemasukan pesanan Lunas (Rp)', `Rp ${this.money(this.seriesRevenue)}`]),
      '',
      this.csvLine(['RINCIAN PERIODE']),
      this.csvLine(['No.', 'Periode', 'Total pesanan', 'Pesanan aktif', 'Dibatalkan', 'Pemasukan pesanan Lunas (Rp)'])
    ];
    this.reportSeries.forEach((bucket, index) => lines.push(this.csvLine([
      index + 1,
      bucket.fullLabel,
      bucket.orders,
      bucket.orders - bucket.cancelled,
      bucket.cancelled,
      this.csvAmount(bucket.revenue)
    ])));
    lines.push(this.csvLine(['', 'TOTAL', this.seriesTotal, activeOrders, this.seriesCancelled, this.csvAmount(this.seriesRevenue)]));
    lines.push('', this.csvLine(['Catatan', 'Pemasukan hanya menghitung pesanan dengan status pembayaran Lunas.']));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `laporan-${this.exportModeLabel()}-${this.exportStamp()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.notify('Laporan CSV diunduh.');
  }
  async exportPdf() {
    if (!this.reportSeries.length) { this.notify('Tidak ada data untuk diekspor.', true); return; }
    try {
      const [{ jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
      const autoTable = autoTableMod.default;
      const fmt = new Intl.NumberFormat('id-ID');
      const doc = new jsPDF({ unit: 'pt', format: 'a4' });
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(20, 33, 58);
      doc.text('Laporan Sky Laundry', 40, 52);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(110, 122, 140);
      doc.text(`Grafik ${this.exportModeLabel()} \u2022 Dibuat ${new Date().toLocaleString('id-ID')}`, 40, 70);
      doc.text(`Total pesanan: ${this.report.total_orders ?? 0}   Selesai: ${this.report.completed_orders ?? 0}   Dalam proses: ${this.report.processing_orders ?? 0}`, 40, 86);
      doc.text(`Pemasukan dari pesanan Lunas: Rp ${fmt.format(this.report.revenue || 0)}   Dibatalkan: ${this.seriesCancelled} pesanan`, 40, 100);
      autoTable(doc, {
        startY: 116,
        head: [['Periode', 'Pesanan', 'Dibatalkan', 'Pendapatan (Rp)']],
        body: this.reportSeries.map(b => [b.fullLabel, String(b.orders), String(b.cancelled), fmt.format(b.revenue)]),
        foot: [['Total periode', String(this.seriesTotal), String(this.seriesCancelled), fmt.format(this.seriesRevenue)]],
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 6, textColor: [40, 50, 70] },
        headStyles: { fillColor: [6, 102, 245], textColor: 255, fontStyle: 'bold' },
        footStyles: { fillColor: [240, 244, 250], textColor: [40, 50, 70], fontStyle: 'bold' },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
        margin: { left: 40, right: 40 }
      });
      doc.save(`laporan-${this.exportModeLabel()}-${this.exportStamp()}.pdf`);
      this.notify('Laporan PDF diunduh.');
    } catch (err) {
      console.error(err);
      this.notify('Gagal membuat PDF.', true);
    }
  }

  /* ---------- Tema terang/gelap ---------- */
  setTheme(theme: 'light' | 'dark') {
    if (this.theme === theme) return;
    this.theme = theme;
    try { localStorage.setItem('freshlaundy_theme', theme); } catch {}
    this.applyTheme();
  }
  private applyTheme() {
    document.documentElement.setAttribute('data-theme', this.theme);
     document.querySelector('meta[name="theme-color"]')?.setAttribute('content', this.theme === 'dark' ? '#0a1120' : '#38bdf8');
  }

  statusClass(status: string) {
    return ({'Diproses':'status-yellow','Dicuci':'status-blue','Setrika':'status-indigo','Selesai':'status-green','Diambil':'status-green','Dibatalkan':'status-red'} as any)[status] || 'status-gray';
  }
  get processingCount() { return this.orders.filter(o=>['Diproses','Dicuci','Setrika'].includes(o.status)).length; }
  get completedCount() { return this.orders.filter(o=>['Selesai','Diambil'].includes(o.status)).length; }
  money(n: number) { return new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(n || 0); }
}
