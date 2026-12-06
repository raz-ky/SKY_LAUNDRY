import { AfterViewInit, Directive, ElementRef, OnDestroy, inject } from '@angular/core';

@Directive({ selector: '.table-wrap', standalone: true })
export class TableLabelsDirective implements AfterViewInit, OnDestroy {
  private host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private observer?: MutationObserver;
  private rowHandlers = new Map<HTMLTableRowElement, { click: (event: MouseEvent) => void; keydown: (event: KeyboardEvent) => void }>();

  ngAfterViewInit() {
    this.applyLabels();
    if (typeof MutationObserver === 'undefined') return;
    this.observer = new MutationObserver(() => this.applyLabels());
    this.observer.observe(this.host, { childList: true, subtree: true });
  }

  private applyLabels() {
    const table = this.host.querySelector('table');
    if (!table) return;
    const headers = Array.from(table.querySelectorAll('thead tr:first-child th'));
    const labels = headers
      .map(cell => (cell.textContent || '').replace(/\s+/g, ' ').trim());
    const priority = new Set<number>([0, 1]);
    const rank = (label: string) => {
      const value = label.toLowerCase();
      if (/status|total|pendapatan|hadir/.test(value)) return 0;
      if (/terlambat|jumlah|alpa|dibatalkan/.test(value)) return 1;
      if (/aksi|nota|keterangan/.test(value)) return 2;
      if (/pembayaran|verifikasi|saldo/.test(value)) return 3;
      return 9;
    };
    headers.map((cell, index) => ({ cell, index, rank: rank(labels[index] || '') }))
      .filter(item => item.rank < 9).sort((a, b) => a.rank - b.rank || a.index - b.index)
      .forEach(item => { if (priority.size < 5) priority.add(item.index); });
    headers.forEach((cell, index) => cell.toggleAttribute('data-priority', priority.has(index)));
    table.querySelectorAll('tbody tr').forEach(row => {
      Array.from(row.children).forEach((cell, index) => {
        if (typeof HTMLTableCellElement !== 'undefined' && cell instanceof HTMLTableCellElement && cell.colSpan === 1 && labels[index]) {
          cell.setAttribute('data-label', labels[index]);
          cell.toggleAttribute('data-priority', priority.has(index));
        }
      });
      if (!table.classList.contains('orders-adaptive') && typeof HTMLTableRowElement !== 'undefined' && row instanceof HTMLTableRowElement && !this.rowHandlers.has(row)) this.addAccordion(row);
    });
  }

  private addAccordion(row: HTMLTableRowElement) {
    row.classList.add('table-card-row');
    row.setAttribute('tabindex', '0');
    row.setAttribute('aria-expanded', 'false');
    const toggle = (event: Event) => {
      if (!this.host.ownerDocument.defaultView?.matchMedia('(max-width: 767px)').matches) return;
      if (event.target instanceof Element && event.target.closest('button,a,input,select,textarea,summary,[role="button"]')) return;
      const opening = !row.classList.contains('table-row-expanded');
      this.host.ownerDocument.querySelectorAll('.table-wrap tr.table-row-expanded').forEach(item => {
        item.classList.remove('table-row-expanded');
        item.setAttribute('aria-expanded', 'false');
      });
      if (opening) { row.classList.add('table-row-expanded'); row.setAttribute('aria-expanded', 'true'); }
    };
    const click = (event: MouseEvent) => toggle(event);
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(event); }
    };
    row.addEventListener('click', click);
    row.addEventListener('keydown', keydown);
    this.rowHandlers.set(row, { click, keydown });
  }

  ngOnDestroy() {
    this.observer?.disconnect();
    this.rowHandlers.forEach((handlers, row) => { row.removeEventListener('click', handlers.click); row.removeEventListener('keydown', handlers.keydown); });
  }
}
