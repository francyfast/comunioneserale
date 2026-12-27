import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  PLATFORM_ID,
  inject,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

@Component({
  selector: 'app-install-app-button',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.escape)': 'closeIosGuide()',
  },
  template: `
    @if (!isStandalone()) {
      @if (canPromptInstall()) {
        <button
          type="button"
          (click)="installApp()"
          class="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface hover:border-light-primary font-label text-[13px] font-bold shadow-sm transition-colors whitespace-nowrap cursor-pointer"
        >
          <mat-icon
            class="material-symbols-outlined text-[17px] text-light-primary"
            aria-hidden="true"
            >install_mobile</mat-icon
          >
          <span>Apri come app</span>
        </button>
      } @else if (isIos()) {
        <button
          type="button"
          (click)="openIosGuide()"
          class="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface hover:border-light-primary font-label text-[13px] font-bold shadow-sm transition-colors whitespace-nowrap cursor-pointer"
        >
          <mat-icon
            class="material-symbols-outlined text-[17px] text-light-primary"
            aria-hidden="true"
            >add_to_home_screen</mat-icon
          >
          <span>Apri come app</span>
        </button>
      }
    }

    @if (iosGuideOpen()) {
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ios-install-title"
        class="fixed inset-0 z-50 flex items-center justify-center p-4"
      >
        <button
          type="button"
          aria-label="Chiudi guida"
          (click)="closeIosGuide()"
          class="fixed inset-0 bg-light-on-surface/50 backdrop-blur-[1px] cursor-default"
        ></button>

        <div
          class="relative z-10 w-full max-w-sm rounded-[28px] bg-light-surface-container-lowest border border-light-outline-variant p-6 shadow-xl flex flex-col gap-4 text-left animate-sheet-enter"
        >
          <div class="flex items-center justify-between gap-2 pb-2 border-b border-light-outline-variant">
            <h2
              id="ios-install-title"
              class="font-headline text-[20px] leading-[26px] font-bold text-light-on-surface"
            >
              Apri a schermo intero
            </h2>
            <button
              type="button"
              (click)="closeIosGuide()"
              aria-label="Chiudi"
              class="w-9 h-9 rounded-full bg-light-surface-container text-light-on-surface flex items-center justify-center cursor-pointer shrink-0"
            >
              <mat-icon class="material-symbols-outlined text-[18px]" aria-hidden="true"
                >close</mat-icon
              >
            </button>
          </div>

          <p class="font-body text-[14px] leading-[20px] text-light-on-surface-variant">
            Su iPhone o iPad aggiungi la pagina alla schermata Home per aprirla senza barre del browser, come una vera app:
          </p>

          <ol class="flex flex-col gap-2 font-body text-[14px] text-light-on-surface list-decimal list-inside">
            <li>
              Tocca il pulsante <strong>Condividi</strong> nella barra di Safari.
            </li>
            <li>
              Scegli <strong>Aggiungi alla schermata Home</strong> e poi <strong>Aggiungi</strong>.
            </li>
          </ol>

          <button
            type="button"
            (click)="closeIosGuide()"
            class="w-full min-h-[44px] rounded-full bg-light-primary text-light-on-primary font-label text-[14px] font-bold hover:bg-light-primary-container cursor-pointer"
          >
            Ho capito
          </button>
        </div>
      </div>
    }
  `,
})
export class InstallAppButton {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly isStandalone = signal(true);
  protected readonly isIos = signal(false);
  protected readonly canPromptInstall = signal(false);
  protected readonly iosGuideOpen = signal(false);

  private deferredPrompt: BeforeInstallPromptEvent | null = null;

  constructor() {
    if (!isPlatformBrowser(this.platformId)) return;

    const nav = window.navigator as Navigator & { standalone?: boolean };
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      nav.standalone === true;
    this.isStandalone.set(standalone);

    const ua = nav.userAgent.toLowerCase();
    this.isIos.set(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      this.deferredPrompt = event as BeforeInstallPromptEvent;
      this.canPromptInstall.set(true);
    };

    const onAppInstalled = () => {
      this.deferredPrompt = null;
      this.canPromptInstall.set(false);
      this.isStandalone.set(true);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    this.destroyRef.onDestroy(() => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    });
  }

  protected async installApp(): Promise<void> {
    if (!this.deferredPrompt) return;
    await this.deferredPrompt.prompt();
    const { outcome } = await this.deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      this.isStandalone.set(true);
    }
    this.deferredPrompt = null;
    this.canPromptInstall.set(false);
  }

  protected openIosGuide(): void {
    this.iosGuideOpen.set(true);
  }

  protected closeIosGuide(): void {
    this.iosGuideOpen.set(false);
  }
}
