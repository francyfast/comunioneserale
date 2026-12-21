import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  LoadedImageSource,
  computeCropLayout,
  renderCroppedImage,
} from '../../image-utils';

export interface ImageCropperRequest {
  source: LoadedImageSource;
  title: string;
  shape: 'circle' | 'rect';
  outputWidth: number;
  outputHeight: number;
  quality: number;
  maxChars: number;
}

@Component({
  selector: 'app-image-cropper',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (request(); as req) {
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cropper-modal-title"
        class="fixed inset-0 z-[60] flex items-center justify-center p-4"
      >
        <button
          type="button"
          aria-label="Annulla ritaglio"
          (click)="cancelled.emit()"
          class="fixed inset-0 bg-light-on-surface/65 backdrop-blur-[2px] cursor-default"
        ></button>

        <div
          class="relative z-10 w-full max-w-sm rounded-[28px] bg-light-surface-container-lowest border border-light-outline-variant p-5 shadow-xl flex flex-col gap-4 animate-sheet-enter"
        >
          <div class="flex items-center justify-between gap-2 pb-2 border-b border-light-outline-variant">
            <div class="min-w-0">
              <span class="font-label text-[12px] font-bold text-light-primary">
                Inquadra la foto
              </span>
              <h3
                id="cropper-modal-title"
                class="font-headline text-[20px] leading-[26px] font-bold text-light-on-surface truncate"
              >
                {{ req.title }}
              </h3>
            </div>
            <button
              type="button"
              (click)="cancelled.emit()"
              aria-label="Chiudi"
              class="w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface flex items-center justify-center cursor-pointer shrink-0"
            >
              <mat-icon class="material-symbols-outlined text-[18px]" aria-hidden="true"
                >close</mat-icon
              >
            </button>
          </div>

          <p class="font-body text-[13px] leading-[18px] text-light-on-surface-variant text-center">
            Trascina la foto per centrare i volti e usa lo zoom qui sotto.
          </p>

          <div class="w-full flex items-center justify-center">
            <div
              #viewport
              [style.aspectRatio]="aspectRatioStyle()"
              [class]="
                req.shape === 'circle'
                  ? 'relative w-60 max-w-full rounded-full overflow-hidden border-2 border-light-primary bg-light-surface-container shadow-md touch-none select-none cursor-grab active:cursor-grabbing'
                  : 'relative w-full max-w-[320px] rounded-[16px] overflow-hidden border-2 border-light-primary bg-light-surface-container shadow-md touch-none select-none cursor-grab active:cursor-grabbing'
              "
              (pointerdown)="onPointerDown($event)"
              (pointermove)="onPointerMove($event)"
              (pointerup)="onPointerUp($event)"
              (pointercancel)="onPointerUp($event)"
            >
              <img
                [src]="req.source.dataUrl"
                alt="Anteprima ritaglio foto"
                draggable="false"
                class="absolute max-w-none max-h-none pointer-events-none select-none"
                [style.width.%]="imgWidthPct()"
                [style.height.%]="imgHeightPct()"
                [style.left.%]="imgLeftPct()"
                [style.top.%]="imgTopPct()"
              />

              <div
                aria-hidden="true"
                class="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3"
              >
                <div class="border-r border-b border-white/30"></div>
                <div class="border-r border-b border-white/30"></div>
                <div class="border-b border-white/30"></div>
                <div class="border-r border-b border-white/30"></div>
                <div class="border-r border-b border-white/30"></div>
                <div class="border-b border-white/30"></div>
                <div class="border-r border-white/30"></div>
                <div class="border-r border-white/30"></div>
                <div></div>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <div class="flex items-center justify-between gap-2">
              <label
                for="cropper-zoom-range"
                class="inline-flex items-center gap-1 font-label text-[12px] font-bold text-light-on-surface"
              >
                <mat-icon class="material-symbols-outlined text-[16px]" aria-hidden="true"
                  >zoom_in</mat-icon
                >
                <span>Zoom ({{ zoomLabel() }})</span>
              </label>

              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  (click)="alignTop()"
                  class="px-2.5 min-h-[30px] rounded-full bg-light-surface-container text-light-on-surface-variant hover:bg-light-surface-container-high font-label text-[11px] font-bold cursor-pointer"
                >
                  Alto
                </button>
                <button
                  type="button"
                  (click)="resetFraming()"
                  class="px-2.5 min-h-[30px] rounded-full bg-light-surface-container text-light-on-surface-variant hover:bg-light-surface-container-high font-label text-[11px] font-bold cursor-pointer"
                >
                  Centra
                </button>
              </div>
            </div>

            <input
              id="cropper-zoom-range"
              type="range"
              min="1"
              max="3"
              step="0.02"
              [value]="zoom()"
              (input)="onZoomInput($event)"
              class="w-full accent-light-primary cursor-pointer"
            />
          </div>

          @if (errorText(); as err) {
            <p class="font-body text-[12px] font-bold text-light-error text-center">
              {{ err }}
            </p>
          }

          <div class="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              (click)="cancelled.emit()"
              class="min-h-[44px] rounded-full bg-light-surface-container text-light-on-surface font-label text-[14px] font-bold hover:bg-light-surface-container-high cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="button"
              (click)="confirmCrop()"
              class="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-full bg-light-primary text-light-on-primary font-label text-[14px] font-bold hover:bg-light-primary-container cursor-pointer"
            >
              <mat-icon class="material-symbols-outlined text-[18px]" aria-hidden="true"
                >check</mat-icon
              >
              <span>Usa foto</span>
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class ImageCropper {
  readonly request = input<ImageCropperRequest | null>(null);
  readonly cropped = output<string>();
  readonly cancelled = output<void>();

  private readonly viewportRef = viewChild<ElementRef<HTMLDivElement>>('viewport');

  protected readonly zoom = signal(1);
  protected readonly panX = signal(0.5);
  protected readonly panY = signal(0.5);
  protected readonly errorText = signal<string | null>(null);

  private isDragging = false;
  private activePointerId: number | null = null;
  private dragStartX = 0;
  private dragStartY = 0;
  private startPanX = 0.5;
  private startPanY = 0.5;

  protected readonly aspectRatioStyle = computed(() => {
    const req = this.request();
    if (!req) return '1 / 1';
    return `${req.outputWidth} / ${req.outputHeight}`;
  });

  private readonly layout = computed(() => {
    const req = this.request();
    if (!req) {
      return { drawW: 1, drawH: 1, dx: 0, dy: 0, slackX: 0, slackY: 0 };
    }
    return computeCropLayout(
      req.source.naturalWidth,
      req.source.naturalHeight,
      req.outputWidth,
      req.outputHeight,
      {
        zoom: this.zoom(),
        panX: this.panX(),
        panY: this.panY(),
      },
    );
  });

  protected readonly imgWidthPct = computed(() => {
    const req = this.request();
    if (!req) return 100;
    return (this.layout().drawW / req.outputWidth) * 100;
  });

  protected readonly imgHeightPct = computed(() => {
    const req = this.request();
    if (!req) return 100;
    return (this.layout().drawH / req.outputHeight) * 100;
  });

  protected readonly imgLeftPct = computed(() => {
    const req = this.request();
    if (!req) return 0;
    return (this.layout().dx / req.outputWidth) * 100;
  });

  protected readonly imgTopPct = computed(() => {
    const req = this.request();
    if (!req) return 0;
    return (this.layout().dy / req.outputHeight) * 100;
  });

  protected readonly zoomLabel = computed(
    () => `${Math.round(this.zoom() * 100)}%`,
  );

  constructor() {
    effect(() => {
      const req = this.request();
      this.errorText.set(null);
      if (!req) return;
      this.zoom.set(1);
      this.panX.set(0.5);
      // Start slightly higher when cropping a tall portrait so heads stay visible.
      const isPortrait = req.source.naturalHeight > req.source.naturalWidth;
      this.panY.set(isPortrait ? 0.15 : 0.5);
    });
  }

  protected onZoomInput(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(value)) return;
    this.zoom.set(Math.min(3, Math.max(1, value)));
  }

  protected alignTop(): void {
    this.panY.set(0);
  }

  protected resetFraming(): void {
    this.zoom.set(1);
    this.panX.set(0.5);
    this.panY.set(0.5);
  }

  protected onPointerDown(event: PointerEvent): void {
    event.preventDefault();
    const target = event.currentTarget as HTMLElement;
    this.isDragging = true;
    this.activePointerId = event.pointerId;
    this.dragStartX = event.clientX;
    this.dragStartY = event.clientY;
    this.startPanX = this.panX();
    this.startPanY = this.panY();
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      // Ignore pointer capture errors on synthetic events.
    }
  }

  protected onPointerMove(event: PointerEvent): void {
    if (!this.isDragging || event.pointerId !== this.activePointerId) return;
    const req = this.request();
    const el = this.viewportRef()?.nativeElement;
    if (!req || !el) return;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const current = this.layout();
    const slackXPx = (current.slackX / req.outputWidth) * rect.width;
    const slackYPx = (current.slackY / req.outputHeight) * rect.height;

    const deltaX = event.clientX - this.dragStartX;
    const deltaY = event.clientY - this.dragStartY;

    if (slackXPx > 0.5) {
      this.panX.set(Math.min(1, Math.max(0, this.startPanX - deltaX / slackXPx)));
    }
    if (slackYPx > 0.5) {
      this.panY.set(Math.min(1, Math.max(0, this.startPanY - deltaY / slackYPx)));
    }
  }

  protected onPointerUp(event: PointerEvent): void {
    if (event.pointerId !== this.activePointerId) return;
    this.isDragging = false;
    this.activePointerId = null;
  }

  protected confirmCrop(): void {
    const req = this.request();
    if (!req) return;
    this.errorText.set(null);
    try {
      const dataUrl = renderCroppedImage(
        req.source,
        {
          outputWidth: req.outputWidth,
          outputHeight: req.outputHeight,
          quality: req.quality,
          maxChars: req.maxChars,
        },
        {
          zoom: this.zoom(),
          panX: this.panX(),
          panY: this.panY(),
        },
      );
      this.cropped.emit(dataUrl);
    } catch (err) {
      this.errorText.set(
        err instanceof Error ? err.message : 'Errore nel ritaglio della foto.',
      );
    }
  }
}
