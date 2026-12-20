import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterOutlet } from '@angular/router';
import { ComunioneStore } from './comunione-store';
import { WATERCOLOR_BG_URL } from './models';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
})
export class App {
  protected readonly store = inject(ComunioneStore);
  protected readonly watercolorBgUrl = WATERCOLOR_BG_URL;
}
