import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import EscPosEncoder from 'esc-pos-encoder';

export const PRINTER_BLE_SERVICE_UUID = '000018f0-0000-1000-8000-00805f9a34fb';
export const PRINTER_BLE_CHARACTERISTIC_UUID = '00002af1-0000-1000-8000-00805f9a34fb';
export const RECEIPT_PAPER_WIDTH_MM: 58 | 80 = 80;
export const RECEIPT_WIDTH_COLUMNS = RECEIPT_PAPER_WIDTH_MM === 80 ? 48 : 32;
export const PRINTER_WRITE_CHUNK_SIZE = 20;
const PRINTER_DEVICE_STORAGE_KEY = 'sky_laundry_printer_device_id';
const PRINTER_CHUNK_DELAY_MS = 25;

export interface PrinterConnectionStatus {
  connected: boolean;
  name: string | null;
}

export interface ReceiptOrder {
  order_code: string;
  customer_name: string;
  customer_phone?: string | null;
  service_name: string;
  weight_kg: number | null;
  total_price: number;
  diskon?: number;
  order_items?: { nama_item: string; jumlah: number; catatan?: string }[];
  status: string;
  created_at: string;
}

interface PrinterGattCharacteristic {
  writeValue(value: ArrayBuffer): Promise<void>;
}

interface PrinterGattService {
  getCharacteristic(uuid: string): Promise<PrinterGattCharacteristic>;
}

interface PrinterGattServer {
  connected: boolean;
  connect(): Promise<PrinterGattServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<PrinterGattService>;
}

interface PrinterBluetoothDevice extends EventTarget {
  id: string;
  name?: string | null;
  gatt?: PrinterGattServer;
}

interface PrinterBluetoothApi {
  requestDevice(options: {
    filters: Array<{ services: string[] }>;
    optionalServices: string[];
  }): Promise<PrinterBluetoothDevice>;
  getDevices?: () => Promise<PrinterBluetoothDevice[]>;
}

@Injectable({ providedIn: 'root' })
export class PrinterService {
  private readonly statusSubject = new BehaviorSubject<PrinterConnectionStatus>({
    connected: false,
    name: null
  });
  readonly status$: Observable<PrinterConnectionStatus> = this.statusSubject.asObservable();

  private device: PrinterBluetoothDevice | null = null;
  private characteristic: PrinterGattCharacteristic | null = null;

  get status(): PrinterConnectionStatus {
    return this.statusSubject.value;
  }

  isConnected(): boolean {
    return this.status.connected && Boolean(this.device?.gatt?.connected && this.characteristic);
  }

  async connect(): Promise<PrinterConnectionStatus> {
    const bluetooth = this.bluetoothApi();
    const savedDevice = await this.findSavedDevice(bluetooth);

    if (savedDevice) {
      try {
        await this.attach(savedDevice);
        return this.status;
      } catch (error) {
        if (savedDevice.gatt?.connected) savedDevice.gatt.disconnect();
        this.device = null;
        this.characteristic = null;
        throw this.connectionError(error);
      }
    }

    let device: PrinterBluetoothDevice;
    try {
      device = await bluetooth.requestDevice({
        filters: [{ services: [PRINTER_BLE_SERVICE_UUID] }],
        optionalServices: [PRINTER_BLE_SERVICE_UUID]
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        throw new Error('Printer tidak dipilih. Pilih printer BLE yang mendukung layanan ESC/POS.');
      }
      throw this.connectionError(error);
    }

    try {
      await this.attach(device);
      try {
        localStorage.setItem(PRINTER_DEVICE_STORAGE_KEY, device.id);
      } catch {
        // The current browser session can still use the device without storage.
      }
      return this.status;
    } catch (error) {
      this.disconnect();
      throw this.connectionError(error);
    }
  }

  async reconnect(): Promise<PrinterConnectionStatus | null> {
    const bluetooth = this.bluetoothApi();
    const savedDevice = await this.findSavedDevice(bluetooth);
    if (!savedDevice) return null;
    try {
      await this.attach(savedDevice);
      return this.status;
    } catch (error) {
      if (savedDevice.gatt?.connected) savedDevice.gatt.disconnect();
      this.device = null;
      this.characteristic = null;
      this.statusSubject.next({ connected: false, name: null });
      throw this.connectionError(error);
    }
  }

  disconnect(): void {
    const device = this.device;
    this.characteristic = null;
    this.device = null;
    device?.removeEventListener('gattserverdisconnected', this.handleDisconnect);
    if (device?.gatt?.connected) device.gatt.disconnect();
    try { localStorage.removeItem(PRINTER_DEVICE_STORAGE_KEY); } catch { /* Storage may be unavailable. */ }
    this.statusSubject.next({ connected: false, name: null });
  }

  async printReceipt(order: ReceiptOrder): Promise<void> {
    if (!this.isConnected() || !this.characteristic) {
      throw new Error('Printer belum terhubung. Hubungkan printer dulu di Pengaturan.');
    }

    const characteristic = this.characteristic;
    const bytes = this.buildReceipt(order);

    try {
      for (let offset = 0; offset < bytes.length; offset += PRINTER_WRITE_CHUNK_SIZE) {
        if (!this.isConnected()) throw new Error('Koneksi printer terputus saat mencetak.');
        const chunk = bytes.slice(offset, offset + PRINTER_WRITE_CHUNK_SIZE);
        await characteristic.writeValue(chunk.buffer as ArrayBuffer);
        if (offset + PRINTER_WRITE_CHUNK_SIZE < bytes.length) {
          await this.delay(PRINTER_CHUNK_DELAY_MS);
        }
      }
    } catch (error) {
      if (this.device?.gatt?.connected === false) this.handleDisconnect();
      if (error instanceof Error && error.message.includes('terputus')) throw error;
      if (error instanceof DOMException && ['NetworkError', 'NotSupportedError', 'SecurityError'].includes(error.name)) {
        throw this.connectionError(error);
      }
      throw new Error(`Gagal mencetak struk. Periksa koneksi dan kompatibilitas printer: ${this.errorMessage(error)}`);
    }
  }

  private bluetoothApi(): PrinterBluetoothApi {
    const bluetooth = (navigator as Navigator & { bluetooth?: PrinterBluetoothApi }).bluetooth;
    if (!bluetooth) {
      const mobileApple = /iPhone|iPad|iPod/i.test(navigator.userAgent);
      throw new Error(mobileApple
        ? 'Web Bluetooth tidak tersedia di browser iPhone/iPad ini. Gunakan perangkat kasir dengan Chrome atau Edge dan Bluetooth BLE.'
        : 'Web Bluetooth tidak tersedia. Gunakan Chrome atau Edge pada halaman HTTPS di perangkat yang mendukung Bluetooth BLE.');
    }
    return bluetooth;
  }

  private async findSavedDevice(bluetooth: PrinterBluetoothApi): Promise<PrinterBluetoothDevice | null> {
    let savedId: string | null = null;
    try {
      savedId = localStorage.getItem(PRINTER_DEVICE_STORAGE_KEY);
    } catch {
      return null;
    }
    if (!bluetooth.getDevices) return null;

    try {
      const devices = await bluetooth.getDevices();
      return savedId ? devices.find(device => device.id === savedId) ?? null : null;
    } catch {
      return null;
    }
  }

  private async attach(device: PrinterBluetoothDevice): Promise<void> {
    if (!device.gatt) throw new Error('Perangkat yang dipilih tidak menyediakan koneksi Bluetooth GATT.');

    const previousDevice = this.device;
    if (previousDevice && previousDevice.id !== device.id) {
      previousDevice.removeEventListener('gattserverdisconnected', this.handleDisconnect);
      if (previousDevice.gatt?.connected) previousDevice.gatt.disconnect();
    }

    try {
      const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
      const service = await server.getPrimaryService(PRINTER_BLE_SERVICE_UUID);
      const characteristic = await service.getCharacteristic(PRINTER_BLE_CHARACTERISTIC_UUID);
      this.device = device;
      this.characteristic = characteristic;
      device.removeEventListener('gattserverdisconnected', this.handleDisconnect);
      device.addEventListener('gattserverdisconnected', this.handleDisconnect);
      this.statusSubject.next({ connected: true, name: device.name?.trim() || 'Printer Bluetooth' });
    } catch (error) {
      if (device.gatt.connected) device.gatt.disconnect();
      this.handleDisconnect();
      throw error;
    }
  }

  private handleDisconnect = (): void => {
    this.characteristic = null;
    this.statusSubject.next({ connected: false, name: null });
  };

  private buildReceipt(order: ReceiptOrder): Uint8Array {
    const encoder = new EscPosEncoder({ columns: RECEIPT_WIDTH_COLUMNS, language: 'esc-pos' });
    const date = new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Jakarta'
    }).format(new Date(order.created_at));
    const total = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Number(order.total_price) || 0);
    const discount = Number(order.diskon) || 0;
    const original = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format((Number(order.total_price) || 0) + discount);

    encoder
      .initialize()
      .align('center')
      .bold(true)
      .size(2, 2)
      .line('SKY LAUNDRY')
      .size(1, 1)
      .bold(false)
      .line('Jl. Raya Rasau Jaya, Jl. Pendidikan,')
      .line('Kubu Raya, Kalimantan Barat')
      .line('Jam operasional: Setiap hari 07.00–21.00 WIB')
      .line('-'.repeat(RECEIPT_WIDTH_COLUMNS))
      .align('left')
      .bold(true)
      .size(2, 2)
      .line(`Kode: ${order.order_code}`)
      .size(1, 1)
      .bold(false)
      .line(`Tanggal: ${date}`)
      .line(`Pelanggan: ${order.customer_name} (${order.customer_phone || '-'})`)
      .line('-'.repeat(RECEIPT_WIDTH_COLUMNS))
      .line(`Layanan: ${order.service_name}`);
    if (order.weight_kg) encoder.line(`Berat: ${Number(order.weight_kg)} kg`);
    encoder.line('Rincian:');
    for (const item of order.order_items || []) encoder.line(`${item.nama_item} x${item.jumlah}${item.catatan ? ` (${item.catatan})` : ''}`);
    return encoder
      .line(`Harga asli: Rp ${original}`)
      .line(`Diskon: Rp ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(discount)}`)
      .bold(true)
      .line(`Total setelah diskon: Rp ${total}`)
      .bold(false)
      .line(`Status: ${order.status}`)
      .line('-'.repeat(RECEIPT_WIDTH_COLUMNS))
      .align('center')
      .line('Cek status pesanan dengan kode di atas')
      .line('Terima kasih - Bersih, Rapi, dan Terpercaya!')
      .newline(3)
      .cut()
      .encode();
  }

  private connectionError(error: unknown): Error {
    const detail = this.errorMessage(error);
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotFoundError') return new Error('Printer tidak dipilih. Nyalakan printer, dekatkan ke perangkat kasir, lalu pilih printer BLE.');
    if (name === 'NetworkError') return new Error('Printer mati atau berada di luar jangkauan. Nyalakan printer dan dekatkan ke perangkat kasir.');
    if (name === 'SecurityError') return new Error('Bluetooth diblokir browser. Buka aplikasi melalui HTTPS dan izinkan akses Bluetooth.');
    if (name === 'NotSupportedError') return new Error('Printer tidak mendukung layanan Bluetooth LE/ESC-POS yang diperlukan.');
    if (/notfound|not supported|service/i.test(detail)) {
      return new Error(`Gagal menghubungkan printer. Pastikan UUID layanan dan karakteristik BLE sesuai printer. ${detail}`);
    }
    return new Error(`Gagal menghubungkan printer Bluetooth: ${detail}`);
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Kesalahan tidak diketahui.';
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise(resolve => window.setTimeout(resolve, milliseconds));
  }
}
