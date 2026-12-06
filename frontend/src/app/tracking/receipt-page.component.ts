import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Subscription, interval } from 'rxjs';
import { ApiService } from '../core/api.service';

@Component({
  selector: 'app-receipt-page', standalone: true, imports: [CommonModule],
  template: `<main class="attendance-page"><section class="panel receipt-view">
    @if(loading){<div class="receipt-loading" role="status" aria-live="polite"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i><span>Memuat rincian nota, status, dan pembayaran...</span></div>}@else if(error){<p role="alert">{{error}}</p>}@else if(order){
      <header><h1>Sky Laundry</h1><p>Nota {{order.order_code}}</p></header>
      <p>Pelanggan: {{order.customer_name}}</p><p>{{order.created_at | date:'d MMM y, HH:mm':'Asia/Jakarta'}}</p>
      <p>Layanan: {{order.service_name}} @if(order.weight_kg){· {{order.weight_kg}} kg}</p>
      <h3>Rincian pakaian</h3><ul>@for(item of order.order_items || [];track item.id){<li>{{item.nama_item}} × {{item.jumlah}} pcs @if(item.catatan){({{item.catatan}})}</li>}</ul>
      @if((order.diskon || 0)>0){<hr><div class="price-comparison receipt-price"><div><small>Harga asli</small><strong>{{formatMoney(order.total_price,order.diskon)}}</strong></div><div><small>Harga setelah diskon</small><strong>{{formatMoney(order.total_price)}}</strong></div></div><p>Diskon: <b>{{formatMoney(order.diskon)}}</b></p>}@else{<p class="receipt-total">Total harga: <b>{{formatMoney(order.total_price)}}</b></p>}
      <p>Status cucian: <b>{{order.status}}</b></p><p>Pembayaran: {{order.status_pembayaran}} · {{order.metode_pembayaran || 'Belum dipilih'}}</p>
    }
  </section></main>`
})
export class ReceiptPageComponent implements OnInit, OnDestroy {
  private route=inject(ActivatedRoute); private api=inject(ApiService);
  order:any=null; loading=true; error='';
  private statusRefresh?: Subscription;
  ngOnInit(){const token=this.route.snapshot.paramMap.get('token')||'';const refresh=()=>this.api.trackToken(token).subscribe({next:row=>{this.order=row;this.loading=false;this.error='';},error:e=>{if(!this.order){this.error=e.error?.message||'Nota tidak ditemukan.';this.loading=false;}}});refresh();this.statusRefresh=interval(30000).subscribe(refresh);}
  ngOnDestroy(){this.statusRefresh?.unsubscribe();}
  formatMoney(total: unknown, discount: unknown = 0) { const amount=(Number(total)||0)+(Number(discount)||0); return new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(amount); }
  print(){window.print();}
}
