import { CommonModule } from '@angular/common';
import { Component, ElementRef, OnDestroy, ViewChild, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiService } from '../core/api.service';

@Component({
  selector: 'app-attendance-page',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './attendance-page.component.html'
})
export class AttendancePageComponent implements OnDestroy {
  private api = inject(ApiService);
  @ViewChild('camera') camera?: ElementRef<HTMLVideoElement>;
  name = '';
  pin = '';
  employee: any = null;
  today: any = null;
  history: any[] = [];
  historyMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()).slice(0, 7);
  photo = '';
  proof = '';
  requestType: 'Sakit' | 'Izin' = 'Sakit';
  note = '';
  busy = false;
  error = '';
  message = '';
  private stream: MediaStream | null = null;

  constructor() {
    if (localStorage.getItem('sky_attendance_token')) {
      try { this.employee = JSON.parse(localStorage.getItem('sky_attendance_employee') || 'null'); } catch { this.employee = null; }
      this.refreshToday();
      this.loadHistory();
    }
  }

  async login() {
    this.error = '';
    this.busy = true;
    this.api.attendanceLogin(this.name, this.pin).subscribe({
      next: result => {
        localStorage.setItem('sky_attendance_token', result.token);
        localStorage.setItem('sky_attendance_employee', JSON.stringify(result.employee));
        this.employee = result.employee;
        this.pin = '';
        this.busy = false;
        this.refreshToday();
        this.loadHistory();
      },
      error: (e: HttpErrorResponse) => { this.busy = false; this.error = e.error?.message || 'Login absensi gagal.'; }
    });
  }

  refreshToday() {
    this.api.attendanceToday().subscribe({
      next: row => { this.today = row; if (!this.employee) this.employee = { nama: 'Karyawan' }; },
      error: (e: HttpErrorResponse) => {
        if (e.status === 401) { localStorage.removeItem('sky_attendance_token'); localStorage.removeItem('sky_attendance_employee'); this.employee = null; }
        this.error = e.error?.message || 'Data absensi hari ini gagal dimuat.';
      }
    });
  }

  loadHistory() { if (this.employee) this.api.attendanceHistory(this.historyMonth).subscribe({ next: rows => this.history = rows || [], error: () => this.history = [] }); }

  async startCamera() {
    this.error = '';
    try {
      this.stopCamera();
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      if (this.camera) this.camera.nativeElement.srcObject = this.stream;
    } catch {
      this.error = !window.isSecureContext
        ? 'Akses kamera memerlukan HTTPS (kecuali localhost). Buka halaman melalui koneksi aman.'
        : 'Kamera tidak dapat dibuka. Periksa izin kamera pada browser dan coba lagi.';
    }
  }

  capture() {
    const video = this.camera?.nativeElement;
    if (!video?.videoWidth || !video.videoHeight) { this.error = 'Tunggu sampai kamera siap, lalu ambil selfie.'; return; }
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1280 / video.videoWidth, 960 / video.videoHeight);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) { this.error = 'Foto tidak dapat diproses.'; return; }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    this.photo = canvas.toDataURL('image/jpeg', 0.68);
    if (this.photo.length > 3_500_000) { this.photo = ''; this.stopCamera(); this.error = 'Ukuran foto terlalu besar. Ambil ulang dengan pencahayaan lebih terang.'; return; }
    this.stopCamera();
  }

  private stopCamera() {
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
  }

  private getLocation(): Promise<{ latitude: number; longitude: number } | null> {
    return new Promise(resolve => {
      if (!navigator.geolocation) { resolve(null); return; }
      navigator.geolocation.getCurrentPosition(
        position => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );
    });
  }

  async clock(action: 'in' | 'out') {
    if (!this.photo) { this.error = 'Ambil selfie langsung dari kamera sebelum absen.'; return; }
    this.busy = true; this.error = ''; this.message = '';
    const location = await this.getLocation();
    const data = { foto: this.photo, ...(location || {}) };
    const request = action === 'in' ? this.api.attendanceClockIn(data) : this.api.attendanceClockOut(data);
    request.subscribe({
      next: result => {
        this.busy = false; this.photo = ''; this.today = result;
        this.message = result.verification_message || (result.status === 'Perlu ditinjau' ? 'Absen tercatat dan menunggu pemeriksaan owner.' : 'Absensi berhasil tercatat.');
        this.refreshToday();
        this.loadHistory();
      },
      error: (e: HttpErrorResponse) => { this.busy = false; this.error = e.error?.message || 'Absensi gagal dikirim.'; }
    });
  }

  readProof(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    this.proof = '';
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 2.5 * 1024 * 1024) { this.error = 'Pilih foto JPG, PNG, atau WebP maksimal 2,5 MB.'; return; }
    const reader = new FileReader();
    reader.onload = () => this.proof = typeof reader.result === 'string' ? reader.result : '';
    reader.onerror = () => this.error = 'Bukti pengajuan gagal dibaca.';
    reader.readAsDataURL(file);
  }

  submitRequest() {
    if (!this.proof) { this.error = 'Unggah foto bukti pengajuan terlebih dahulu.'; return; }
    this.busy = true; this.error = ''; this.message = '';
    this.api.attendanceRequest({ jenis_pengajuan: this.requestType, bukti: this.proof, keterangan: this.note }).subscribe({
      next: row => { this.busy = false; this.today = row; this.proof = ''; this.note = ''; this.message = 'Pengajuan dikirim dan menunggu verifikasi owner.'; },
      error: (e: HttpErrorResponse) => { this.busy = false; this.error = e.error?.message || 'Pengajuan gagal dikirim.'; }
    });
  }

  logout() {
    this.stopCamera();
    localStorage.removeItem('sky_attendance_token');
    localStorage.removeItem('sky_attendance_employee');
    this.employee = null; this.today = null; this.photo = ''; this.proof = '';
  }

  ngOnDestroy() { this.stopCamera(); }
}
