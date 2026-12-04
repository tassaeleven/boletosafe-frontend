import { computed, inject } from '@angular/core';
import { httpResource } from '@angular/common/http';
import {
  patchState,
  signalStore,
  withComputed,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { catchError, concatMap, of, pipe, tap } from 'rxjs';
import { environment } from '../../../../environments/environment';
import {
  Alerta,
  AlertaSeveridade,
  AlertasDoBoleto,
  AlertaStatus,
} from '../../../core/models/alerta.model';
import { AlertaService } from './alerta.service';

type AlertaState = {
  status: AlertaStatus | null;
  excluindoId: number | null;
  erroExclusao: string | null;
};

const initialState: AlertaState = { status: null, excluindoId: null, erroExclusao: null };

const pesoSeveridade: Record<AlertaSeveridade, number> = { ALTA: 3, MEDIA: 2, BAIXA: 1 };

export const AlertaStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withProps((store) => ({
    _alertasResource: httpResource<Alerta[]>(() => {
      const status = store.status();
      return {
        url: `${environment.riskEngineApiUrl}/boleto/alertas`,
        params: status ? { status } : undefined,
      };
    }),
  })),
  withComputed((store) => {
    const alertas = computed(() => store._alertasResource.value() ?? []);

    const boletosComAlertas = computed<AlertasDoBoleto[]>(() => {
      const grupos = new Map<number, AlertasDoBoleto>();

      for (const alerta of alertas()) {
        let grupo = grupos.get(alerta.analiseRiscoId);
        if (!grupo) {
          grupo = {
            analiseRiscoId: alerta.analiseRiscoId,
            linhaDigitavel: alerta.linhaDigitavel,
            beneficiarioNome: alerta.beneficiarioNome,
            beneficiarioDocumento: alerta.beneficiarioDocumento,
            valor: alerta.valor,
            vencimento: alerta.vencimento,
            scoreTotal: alerta.scoreTotal,
            nivelRisco: alerta.nivelRisco,
            titulo: alerta.titulo,
            alertas: [],
          };
          grupos.set(alerta.analiseRiscoId, grupo);
        }
        grupo.alertas.push(alerta);
      }

      return [...grupos.values()]
        .map((grupo) => ({
          ...grupo,
          alertas: [...grupo.alertas].sort(
            (a, b) => pesoSeveridade[b.severidade] - pesoSeveridade[a.severidade],
          ),
        }))
        .sort((a, b) => b.analiseRiscoId - a.analiseRiscoId);
    });

    return {
      alertas,
      boletosComAlertas,
      carregando: computed(() => store._alertasResource.isLoading()),
      erro: computed(() =>
        store._alertasResource.error() ? 'Não foi possível carregar os alertas' : null,
      ),
    };
  }),
  withMethods((store, alertaService = inject(AlertaService)) => ({
    filtrarPorStatus(status: AlertaStatus | null): void {
      patchState(store, { status });
    },

    recarregar(): void {
      store._alertasResource.reload();
    },

    // Exclui os alertas do boleto de um card e atualiza a lista.
    excluirDoBoleto: rxMethod<number>(
      pipe(
        tap((analiseRiscoId) =>
          patchState(store, { excluindoId: analiseRiscoId, erroExclusao: null }),
        ),
        concatMap((analiseRiscoId) =>
          alertaService.excluirDoBoleto(analiseRiscoId).pipe(
            tap(() => {
              patchState(store, { excluindoId: null });
              store._alertasResource.reload();
            }),
            catchError(() => {
              patchState(store, {
                excluindoId: null,
                erroExclusao: 'Não foi possível excluir os alertas deste boleto.',
              });
              return of(null);
            }),
          ),
        ),
      ),
    ),
  })),
);