import { AfterViewInit, Directive, ElementRef, OnDestroy, inject } from '@angular/core';

@Directive({ selector: '.table-wrap', standalone: true })
export class TableLabelsDirective implements AfterViewInit, OnDestroy {
  private host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private observer?: MutationObserver;

  ngAfterViewInit() {
    this.applyLabels();
    if (typeof MutationObserver === 'undefined') return;
    this.observer = new MutationObserver(() => this.applyLabels());
    this.observer.observe(this.host, { childList: true, subtree: true });
  }

  private applyLabels() {
    const table = this.host.querySelector('table');
    if (!table) return;
    const labels = Array.from(table.querySelectorAll('thead tr:first-child th'))
      .map(cell => (cell.textContent || '').replace(/\s+/g, ' ').trim());
    table.querySelectorAll('tbody tr').forEach(row => {
      Array.from(row.children).forEach((cell, index) => {
        if (typeof HTMLTableCellElement !== 'undefined' && cell instanceof HTMLTableCellElement && cell.colSpan === 1 && labels[index]) {
          cell.setAttribute('data-label', labels[index]);
        }
      });
    });
  }

  ngOnDestroy() { this.observer?.disconnect(); }
}
