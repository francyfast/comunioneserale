import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { ComunioneStore } from '../../comunione-store';
import { getInitials } from '../../image-utils';
import { SummaryGroup } from '../../models';
import { GeneratedPdf, generateSummaryPdf } from '../../pdf-export';

const GROUP_TITLES: Record<SummaryGroup, string> = {
  totale: 'Totale Partecipanti',
  adulti: 'Adulti',
  bambini: 'Bambini',
  vegetariani: 'Vegetariani',
  intolleranti: 'Intolleranti',
};

@Component({
  selector: 'app-summary',
  imports: [RouterLink, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './summary.html',
  host: {
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class Summary {
  protected readonly store = inject(ComunioneStore);
  protected readonly selectedGroup = signal<SummaryGroup>('totale');
  protected readonly shareModalOpen = signal(false);
  protected readonly isGeneratingPdf = signal(false);

  protected readonly groupHeading = computed(
    () => `Elenco: ${GROUP_TITLES[this.selectedGroup()]}`,
  );

  protected readonly filteredParticipants = computed(() => {
    const group = this.selectedGroup();
    const list = this.store.confirmedParticipants();
    switch (group) {
      case 'adulti':
        return list.filter((p) => !p.isChild);
      case 'bambini':
        return list.filter((p) => p.isChild);
      case 'vegetariani':
        return list.filter((p) => p.vegetarian);
      case 'intolleranti':
        return list.filter((p) => p.intolerances.length > 0);
      default:
        return list;
    }
  });

  protected readonly shareText = computed(() => {
    const list = this.filteredParticipants();
    const header = `Prima Comunione · 17 Maggio\n${this.groupHeading()} (${this.countLabel(list.length)})`;
    if (list.length === 0) {
      return `${header}\n\nNessun partecipante confermato in questo gruppo.`;
    }
    const rows = list.map((item, idx) => {
      const specs = this.specLabels(item).join(' · ');
      const fam = item.familyTitle ? ` (${item.familyTitle})` : '';
      const note = item.notes.trim() ? ` · Nota: ${item.notes.trim()}` : '';
      return `${idx + 1}. ${item.name}${fam} — ${specs}${note}`;
    });
    return `${header}\n\n${rows.join('\n')}`;
  });

  protected readonly whatsAppShareUrl = computed(
    () => `https://wa.me/?text=${encodeURIComponent(this.shareText())}`,
  );

  protected readonly failedAvatars = signal<Record<string, boolean>>({});

  protected onEscape(): void {
    if (this.shareModalOpen()) {
      this.closeShareModal();
    }
  }

  protected selectGroup(group: SummaryGroup): void {
    this.selectedGroup.set(group);
  }

  protected openShareModal(): void {
    if (this.filteredParticipants().length === 0) return;
    this.shareModalOpen.set(true);
  }

  protected closeShareModal(): void {
    this.shareModalOpen.set(false);
  }

  private async buildPdf(): Promise<GeneratedPdf> {
    return generateSummaryPdf({
      group: this.selectedGroup(),
      groupTitle: GROUP_TITLES[this.selectedGroup()],
      rows: this.filteredParticipants().map((item) => ({
        name: item.name,
        familyTitle: item.familyTitle,
        isChild: item.isChild,
        vegetarian: item.vegetarian,
        intolerances: item.intolerances,
        notes: item.notes,
      })),
      stats: {
        totale: this.store.totalConfirmed(),
        adulti: this.store.adultsConfirmed(),
        bambini: this.store.childrenConfirmed(),
        vegetariani: this.store.vegetarianConfirmed(),
        intolleranti: this.store.intolerantConfirmed(),
      },
    });
  }

  private triggerBlobDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  protected async downloadPdf(): Promise<void> {
    if (this.isGeneratingPdf() || this.filteredParticipants().length === 0) {
      return;
    }
    this.isGeneratingPdf.set(true);
    try {
      const pdf = await this.buildPdf();
      this.triggerBlobDownload(pdf.blob, pdf.filename);
      this.store.showToast('PDF scaricato', 'success');
    } catch {
      this.store.showToast('Errore nella creazione del PDF', 'error');
    } finally {
      this.isGeneratingPdf.set(false);
    }
  }

  protected async sharePdf(): Promise<void> {
    if (this.isGeneratingPdf() || this.filteredParticipants().length === 0) {
      return;
    }
    this.isGeneratingPdf.set(true);
    try {
      const pdf = await this.buildPdf();
      const canShareFile =
        typeof navigator !== 'undefined' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [pdf.file] });

      if (canShareFile && typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: `Prima Comunione - ${GROUP_TITLES[this.selectedGroup()]}`,
            text: `${this.groupHeading()} (${this.countLabel(this.filteredParticipants().length)})`,
            files: [pdf.file],
          });
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
        }
      }

      // Fallback when browser doesn't support sharing PDF files directly
      this.triggerBlobDownload(pdf.blob, pdf.filename);
      this.store.showToast(
        'PDF scaricato: allegalo su WhatsApp o email',
        'info',
      );
    } catch {
      this.store.showToast('Errore nella condivisione del PDF', 'error');
    } finally {
      this.isGeneratingPdf.set(false);
    }
  }

  protected async copyShareList(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.shareText());
      this.store.showToast('Elenco copiato negli appunti', 'success');
    } catch {
      this.store.showToast(
        'Copia manuale: seleziona il testo qui sopra',
        'info',
      );
    }
  }

  private specLabels(item: {
    intolerances: string[];
    vegetarian: boolean;
    isChild: boolean;
  }): string[] {
    const labels: string[] = [item.isChild ? 'Bambino' : 'Adulto'];
    if (item.vegetarian) labels.push('Vegetariano');
    if (item.intolerances.length > 0) {
      labels.push(`No ${item.intolerances.join(', ')}`);
    }
    return labels;
  }

  protected markAvatarFailed(participantId: string): void {
    this.failedAvatars.update((prev) => ({ ...prev, [participantId]: true }));
  }

  protected initials(name: string): string {
    return getInitials(name);
  }

  protected countLabel(count: number): string {
    return count === 1 ? '1 nome' : `${count} nomi`;
  }
}
