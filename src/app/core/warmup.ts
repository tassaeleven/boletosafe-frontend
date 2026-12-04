import { environment } from '../../environments/environment';

export function aquecerServicos(): void {
  if (!environment.production) {
    return;
  }
  const raizes = [
    environment.authApiUrl,
    environment.riskEngineApiUrl,
    environment.emailScannerApiUrl,
  ].map((url) => url.replace('/api/v1', ''));

  for (const raiz of raizes) {
    fetch(`${raiz}/actuator/health`, { mode: 'no-cors' }).catch(() => {});
  }
}