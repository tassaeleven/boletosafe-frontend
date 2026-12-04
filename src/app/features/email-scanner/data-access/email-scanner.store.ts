import { computed, effect, inject } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { catchError, of, pipe, switchMap, tap } from 'rxjs';
import { environment } from '../../../../environments/environment';
import {
  BoletoEncontrado,
  CadastrarPerfilSenhaRequest,
  ResumoAnalise,
} from '../../../core/models/email-scanner.model';
import { EmailScannerService } from './email-scanner.service';

type EmailScannerState = {
  boletosSincronizados: BoletoEncontrado[] | null;
  sincronizando: boolean;
  erroSincronizacao: string | null;
  mensagemSincronizacao: string | null;
  googleConectado: boolean;
  desbloqueandoId: number | null;
  erroDesbloqueioId: number | null;
  erroDesbloqueio: string | null;
  salvandoPerfilSenha: boolean;
  perfilSenhaSalvo: boolean;
  erroPerfilSenha: string | null;
};

const initialState: EmailScannerState = {
  boletosSincronizados: null,
  sincronizando: false,
  erroSincronizacao: null,
  mensagemSincronizacao: null,
  googleConectado: false,
  desbloqueandoId: null,
  erroDesbloqueioId: null,
  erroDesbloqueio: null,
  salvandoPerfilSenha: false,
  perfilSenhaSalvo: false,
  erroPerfilSenha: null,
};

// Mostra o motivo real devolvido pelo back ({ mensagem }) em vez de um texto genérico.
function mensagemDeErro(erro: unknown): string {
  if (erro instanceof HttpErrorResponse) {
    if (erro.status === 0) {
      return 'Não foi possível falar com o serviço de e-mail. Se ele estava hibernando, aguarde cerca de 1 minuto e tente de novo.';
    }
    const mensagem = erro.error?.mensagem;
    if (typeof mensagem === 'string' && mensagem) {
      return mensagem;
    }
    if (erro.status === 401) {
      return 'Sua sessão com o Google não foi reconhecida. Clique em "Conectar com o Google" e tente de novo.';
    }
  }
  return 'Não foi possível sincronizar com o Gmail. Tente novamente em instantes.';
}

const MAX_TENTATIVAS_ANALISE = 8;
const INTERVALO_ANALISE_MS = 3000;

// GET /boletos é leitura -> httpResource() (mesmo padrão do AlertaStore).
// A resposta do POST /sincronizar já traz a lista completa do usuário, então ela
// tem prioridade na tela (boletosSincronizados); o GET cobre a abertura da página.
export const EmailScannerStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  // Os resources ficam em withProps (e não em withComputed): tudo que sai de
  // withComputed vira um computed() memoizado, e um "recarregar" dentro dele
  // executaria só uma vez e depois devolveria o valor em cache.
  withProps(({ boletosSincronizados }) => {
    const boletosResource = httpResource<BoletoEncontrado[]>(
      () => `${environment.emailScannerApiUrl}/email-scanner/boletos`,
    );

    const boletos = computed(
      () => boletosSincronizados() ?? (boletosResource.hasValue() ? boletosResource.value() : []),
    );

    // Linhas dos boletos já enviados para análise: é o que perguntamos ao risk-engine.
    const linhasAnalisadas = computed(() =>
      boletos()
        .filter((b) => b.status === 'ANALISADO' && !!b.linhaDigitavel)
        .map((b) => b.linhaDigitavel as string),
    );

    const analisesResource = httpResource<ResumoAnalise[]>(() => {
      const linhas = linhasAnalisadas();
      return linhas.length
        ? { url: `${environment.riskEngineApiUrl}/boleto/analises`, params: { linhas } }
        : undefined;
    });

    return {
      _boletosResource: boletosResource,
      _analisesResource: analisesResource,
      _linhasAnalisadas: linhasAnalisadas,
      boletos,
    };
  }),
  withComputed((store) => {
    const analisePorLinha = computed(
      () =>
        new Map<string, ResumoAnalise>(
          (store._analisesResource.hasValue() ? store._analisesResource.value() : []).map((a) => [
            a.linhaDigitavel,
            a,
          ]),
        ),
    );

    return {
      carregandoLista: computed(
        () => store.boletosSincronizados() === null && store._boletosResource.isLoading(),
      ),
      erroLista: computed(() =>
        store.boletosSincronizados() === null && store._boletosResource.error()
          ? 'Não foi possível carregar os boletos encontrados.'
          : null,
      ),
      analisePorLinha,
      // Enviados para análise, mas o resultado ainda não chegou do risk-engine.
      analisesPendentes: computed(
        () => store._linhasAnalisadas().filter((linha) => !analisePorLinha().has(linha)).length,
      ),
      carregandoAnalises: computed(() => store._analisesResource.isLoading()),
    };
  }),
  // Métodos de verdade (rodam a cada chamada); ficam antes do bloco abaixo
  // para o sincronizar/desbloquear poderem usar store.recarregar().
  withMethods((store) => ({
    recarregar(): void {
      store._boletosResource.reload();
    },
    recarregarAnalises(): void {
      store._analisesResource.reload();
    },
  })),
  withMethods((store, emailScannerService = inject(EmailScannerService)) => ({
        // Pergunta ao back se esta sessão já está conectada ao Google.
    verificarGoogle: rxMethod<number>(
      pipe(
        switchMap((usuarioId) =>
          emailScannerService.statusGoogle(usuarioId).pipe(
            tap(({ conectado }) => patchState(store, { googleConectado: conectado })),
            catchError(() => of(null)),
          ),
        ),
      ),
    ),

    sincronizar: rxMethod<number>(
      pipe(
        tap(() =>
          patchState(store, {
            sincronizando: true,
            erroSincronizacao: null,
            mensagemSincronizacao: null,
          }),
        ),
        switchMap((usuarioId) => {
          // ids que já estavam na tela antes de sincronizar
          const idsAntes = new Set(store.boletos().map((b) => b.id));
          return emailScannerService.sincronizar(usuarioId).pipe(
            tap((boletos) => {
              const novos = boletos.filter((b) => !idsAntes.has(b.id)).length;
              patchState(store, {
                sincronizando: false,
                boletosSincronizados: boletos,
                googleConectado: true,
                mensagemSincronizacao:
                  novos > 0
                    ? `Sincronizado! ${novos} ${novos === 1 ? 'novo boleto encontrado' : 'novos boletos encontrados'} e enviado${novos === 1 ? '' : 's'} para análise.`
                    : 'Sincronizado! Não foram encontrados novos boletos para análise.',
              });
              store.recarregar();
            }),
            catchError((erro) => {
              patchState(store, {
                sincronizando: false,
                erroSincronizacao: mensagemDeErro(erro),
                googleConectado:
                  erro instanceof HttpErrorResponse && (erro.status === 409 || erro.status === 401)
                    ? false
                    : store.googleConectado(),
              });
              return of(null);
            }),
          );
        }),
      ),
    ),

    cadastrarPerfilSenha: rxMethod<CadastrarPerfilSenhaRequest>(
      pipe(
        tap(() =>
          patchState(store, {
            salvandoPerfilSenha: true,
            erroPerfilSenha: null,
            perfilSenhaSalvo: false,
          }),
        ),
        switchMap((payload) =>
          emailScannerService.cadastrarPerfilSenha(payload).pipe(
            tap(() => patchState(store, { salvandoPerfilSenha: false, perfilSenhaSalvo: true })),
            catchError(() => {
              patchState(store, {
                salvandoPerfilSenha: false,
                erroPerfilSenha: 'Não foi possível salvar seus dados.',
              });
              return of(null);
            }),
          ),
        ),
      ),
    ),

    desbloquear: rxMethod<{ id: number; senha: string }>(
      pipe(
        tap(({ id }) =>
          patchState(store, { desbloqueandoId: id, erroDesbloqueioId: null, erroDesbloqueio: null }),
        ),
        switchMap(({ id, senha }) =>
          emailScannerService.desbloquear(id, { senha }).pipe(
            tap((atualizado) => {
              patchState(store, (estado) => ({
                desbloqueandoId: null,
                boletosSincronizados:
                  estado.boletosSincronizados?.map((b) => (b.id === atualizado.id ? atualizado : b)) ??
                  null,
              }));
              store.recarregar();
            }),
            catchError(() => {
              patchState(store, {
                desbloqueandoId: null,
                erroDesbloqueioId: id,
                erroDesbloqueio: 'Senha incorreta ou o PDF não pôde ser lido.',
              });
              return of(null);
            }),
          ),
        ),
      ),
    ),
  })),
  withHooks({
    // A análise é assíncrona (fila): enquanto houver boleto sem resultado,
    // consulta de novo a cada 3s, no máximo 8 vezes.
    onInit(store) {
      let tentativas = 0;

      effect((onCleanup) => {
        if (store.carregandoAnalises()) {
          return;
        }
        if (store.analisesPendentes() === 0) {
          tentativas = 0;
          return;
        }
        if (tentativas >= MAX_TENTATIVAS_ANALISE) {
          return;
        }

        const timer = setTimeout(() => {
          tentativas++;
          store.recarregarAnalises();
        }, INTERVALO_ANALISE_MS);
        onCleanup(() => clearTimeout(timer));
      });
    },
  }),
);