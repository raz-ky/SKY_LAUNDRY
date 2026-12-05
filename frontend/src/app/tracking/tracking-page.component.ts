import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { ApiService } from '../core/api.service';

@Component({ selector: 'app-token-tracking', standalone: true, imports: [CommonModule], template: `
<main class="attendance-page"><section class="panel"><a href="/">Sky Laundry</a><h1>Lacak cucian</h1>
@if (loading) {<p>Memuat status pesanan...</p>} @else if (error) {<p role="alert">{{error}}</p>} @else if (order) {
<h2>{{order.order_code}}</h2><p>{{order.customer_name}} · {{order.service_name}}</p><p>Status: <b>{{order.status}}</b> · Pembayaran: {{order.status_pembayaran}}</p>
<p>Total: Rp{{order.total_price | number:'1.0-0'}}</p><h3>Rincian pakaian</h3><ul>@for(item of order.order_items || [];track item.id){<li>{{item.nama_item}} — {{item.jumlah}} pcs @if(item.catatan){({{item.catatan}})}</li>}</ul>
<ol><li>Diterima</li><li>Dicuci</li><li>Disetrika</li><li>Siap Diambil</li><li>Sudah Diambil</li></ol>
}</section></main>` })
export class TrackingPageComponent implements OnInit {
  private route = inject(ActivatedRoute); private api = inject(ApiService);
  order: any = null; loading = true; error = '';
  ngOnInit() { const token = this.route.snapshot.paramMap.get('token') || ''; this.api.trackToken(token).subscribe({ next: value => { this.order=value; this.loading=false; }, error: e => { this.error=e.error?.message || 'Pesanan tidak ditemukan.'; this.loading=false; } }); }
}
