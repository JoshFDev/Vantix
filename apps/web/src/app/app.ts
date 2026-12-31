import { Component, Signal, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { ApiHealthService } from './core/api-health.service';

export type BackendStatus = 'loading' | 'online' | 'offline';

@Component({
  selector: 'app-root',
  standalone: true,
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  private readonly apiHealth = inject(ApiHealthService);

  protected readonly backendStatus: Signal<BackendStatus> = toSignal(
    this.apiHealth.getHealth().pipe(
      map((): BackendStatus => 'online'),
      catchError(() => of<BackendStatus>('offline')),
    ),
    { initialValue: 'loading' as BackendStatus },
  );
}
