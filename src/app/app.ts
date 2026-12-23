import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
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
    if (this.store.adminModalOpen()) {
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
    this.store.logoutAdmin();
  }
}
