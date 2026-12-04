import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { aquecerServicos } from './app/core/warmup';

aquecerServicos();

bootstrapApplication(App, appConfig)
  .catch((err) => console.error(err));
