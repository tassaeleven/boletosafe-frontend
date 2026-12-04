import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class AlertaService {
  private readonly http = inject(HttpClient);

  // DELETE /api/v1/boleto/analises/{analiseRiscoId}/alertas
  // Exclui todos os alertas do boleto de um card (o back responde 204, sem corpo).
  excluirDoBoleto(analiseRiscoId: number): Observable<void> {
    return this.http.delete<void>(
      `${environment.riskEngineApiUrl}/boleto/analises/${analiseRiscoId}/alertas`,
    );
  }
}