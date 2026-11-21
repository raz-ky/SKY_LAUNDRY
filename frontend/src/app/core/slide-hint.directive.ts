import { AfterViewInit, Directive, ElementRef, HostListener, OnDestroy, inject } from '@angular/core';

/**
 * Penanda tabel yang bisa digeser horizontal.
 * - Menambahkan kelas `can-slide` (fade tepi + scrollbar).
 * - Menyediakan slider horizontal di bawah tabel.
 * ResizeObserver memantau perubahan ukuran; pembersihan penuh saat directive dihancurkan.
 */
@Directive({ selector: '[appSlideHint]', standalone: true })
export class SlideHintDirective implements AfterViewInit, OnDestroy {
  private el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private control: HTMLDivElement | null = null;
  private range: HTMLInputElement | null = null;
  private ro: ResizeObserver | null = null;

  ngAfterViewInit() {
    this.ro = new ResizeObserver(() => this.sync());
    this.ro.observe(this.el);
    const table = this.el.querySelector('table');
    if (table) this.ro.observe(table);
    this.sync();
    // Ukuran bisa berubah setelah render data async.
    window.setTimeout(() => this.sync(), 350);
  }

  @HostListener('window:resize') onResize() { this.sync(); }
  @HostListener('scroll') onScroll() { this.sync(); }

  private sync() {
    const can = this.el.scrollWidth > this.el.clientWidth + 2;
    this.el.classList.toggle('can-slide', can);
    if (!can) {
      this.removeWidgets();
      return;
    }
    this.ensureWidgets();
    if (this.range) {
      const maxScroll = this.el.scrollWidth - this.el.clientWidth;
      this.range.value = maxScroll > 0 ? String((this.el.scrollLeft / maxScroll) * 1000) : '0';
    }
  }

  private ensureWidgets() {
    const parent = this.el.parentElement;
    if (!parent) return;
    if (!this.control) {
      this.control = document.createElement('div');
      this.control.className = 'slide-control';
      this.control.innerHTML = '<span><i class="fa-solid fa-arrows-left-right"></i> Geser tabel</span>';
      this.range = document.createElement('input');
      this.range.type = 'range';
      this.range.min = '0';
      this.range.max = '1000';
      this.range.value = '0';
      this.range.setAttribute('aria-label', 'Geser tabel secara horizontal');
      this.range.addEventListener('input', () => {
        const maxScroll = this.el.scrollWidth - this.el.clientWidth;
        this.el.scrollLeft = (Number(this.range?.value || 0) / 1000) * maxScroll;
      });
      this.control.appendChild(this.range);
      parent.insertBefore(this.control, this.el.nextSibling);
    }
  }

  private removeWidgets() {
    this.control?.remove();
    this.control = null;
    this.range = null;
    this.el.classList.remove('slide-end');
  }

  ngOnDestroy() {
    this.ro?.disconnect();
    this.removeWidgets();
  }
}
