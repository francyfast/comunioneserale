import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./pages/home/home').then((m) => m.Home),
  },
  {
    path: 'nucleo/:famId',
    loadComponent: () =>
      import('./pages/family-detail/family-detail').then((m) => m.FamilyDetail),
  },
  {
    path: 'riepilogo',
    loadComponent: () =>
      import('./pages/summary/summary').then((m) => m.Summary),
  },
  {
    path: 'ricordi',
    loadComponent: () =>
      import('./pages/memories/memories').then((m) => m.Memories),
  },
  {
    path: 'accessi',
    loadComponent: () =>
      import('./pages/visits/visits').then((m) => m.Visits),
  },
  {
    path: '**',
    redirectTo: '',
  },
];
