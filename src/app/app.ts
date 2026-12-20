import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { RouterOutlet } from '@angular/router';
import { ComunioneStore } from './comunione-store';
import { WATERCOLOR_BG_URL } from './models';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ReactiveFormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  host: {
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class App {
  protected readonly store = inject(ComunioneStore);
  protected readonly watercolorBgUrl = WATERCOLOR_BG_URL;
  protected readonly adminPasswordControl = new FormControl('', {
    nonNullable: true,
  });

  protected onEscape(): void {
    if (this.store.adminModalOpen()) {
      this.closeAdminModal();
    }
  }

  protected closeAdminModal(): void {
    this.adminPasswordControl.setValue('');
    this.store.closeAdminModal();
  }

  protected submitAdminPassword(): void {
    const ok = this.store.loginAdmin(this.adminPasswordControl.value);
    if (ok) {
      this.adminPasswordControl.setValue('');
    }
  }

  protected deactivateAdmin(): void {
    this.adminPasswordControl.setValue('');
    this.store.logoutAdmin();
  }
}
