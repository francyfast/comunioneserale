import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink, RouterOutlet } from '@angular/router';
import { ComunioneStore } from './comunione-store';
import { WATERCOLOR_BG_URL } from './models';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, ReactiveFormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  host: {
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class App {
  protected readonly store = inject(ComunioneStore);
  protected readonly watercolorBgUrl = WATERCOLOR_BG_URL;
  protected readonly adminForm = new FormGroup({
    password: new FormControl('', { nonNullable: true }),
  });

  // Admin shared (all-families) edit link modal state
  protected readonly sharedLinkModalOpen = signal(false);
  protected readonly isGeneratingSharedLink = signal(false);
  protected readonly sharedEditUrl = computed(() =>
    this.store.getSharedEditUrl(),
  );
  protected readonly sharedWhatsAppUrl = computed(() => {
    const url = this.sharedEditUrl();
    if (!url) return '';
    const msg = `Ciao! Da questo link puoi trovare il tuo nucleo familiare per confermare la partecipazione e le preferenze alla Prima Comunione: ${url}`;
    return `https://wa.me/?text=${encodeURIComponent(msg)}`;
  });
  protected readonly canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  constructor() {
    // One visit per browser session: attributed to the family behind a
    // personal link, otherwise logged as an anonymous visit.
    effect(() => {
      if (this.store.isLoadingCloud() || !this.store.eventExists()) return;
      const family = this.store.linkedFamily();
      void this.store.recordVisit(family?.id ?? '');
    });
  }

  protected onEscape(): void {
    if (this.sharedLinkModalOpen()) {
      this.closeSharedLinkModal();
    } else if (this.store.adminModalOpen()) {
      this.closeAdminModal();
    }
  }

  protected closeAdminModal(): void {
    this.adminForm.reset({ password: '' });
    this.store.closeAdminModal();
  }

  protected submitAdminPassword(): void {
    const ok = this.store.loginAdmin(this.adminForm.controls.password.value);
    if (ok) {
      this.adminForm.reset({ password: '' });
    }
  }

  protected deactivateAdmin(): void {
    this.adminForm.reset({ password: '' });
    this.sharedLinkModalOpen.set(false);
    this.store.logoutAdmin();
  }

  protected async openSharedLinkModal(): Promise<void> {
    if (!this.store.isAdmin()) return;
    this.store.closeAdminModal();
    this.sharedLinkModalOpen.set(true);
    if (!this.store.sharedEditToken()) {
      this.isGeneratingSharedLink.set(true);
      try {
        await this.store.ensureSharedEditToken(false);
      } finally {
        this.isGeneratingSharedLink.set(false);
      }
    }
  }

  protected closeSharedLinkModal(): void {
    this.sharedLinkModalOpen.set(false);
  }

  protected async regenerateSharedLink(): Promise<void> {
    if (!this.store.isAdmin() || this.isGeneratingSharedLink()) return;
    this.isGeneratingSharedLink.set(true);
    try {
      await this.store.ensureSharedEditToken(true);
    } finally {
      this.isGeneratingSharedLink.set(false);
    }
  }

  protected async copySharedLink(): Promise<void> {
    const url = this.sharedEditUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this.store.showToast('Link condiviso copiato negli appunti', 'success');
    } catch {
      this.store.showToast(
        'Copia manuale: seleziona il link qui sopra',
        'info',
      );
    }
  }

  protected async nativeShareSharedLink(): Promise<void> {
    const url = this.sharedEditUrl();
    if (!url || !this.canNativeShare) return;
    try {
      await navigator.share({
        title: 'Prima Comunione - Conferma partecipazione',
        text: 'Da questo link puoi trovare il tuo nucleo familiare per confermare la partecipazione e le preferenze:',
        url,
      });
    } catch {
      // User dismissed share sheet
    }
  }
}
