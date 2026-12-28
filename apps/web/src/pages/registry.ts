import { h, type ComponentChild } from 'preact';
import type { BuildInfo } from '../build-info/buildInfo.ts';
import { AppShell } from '../workspace/AppShell.ts';
import { NotFoundPage } from './not-found/NotFoundPage.tsx';
import { PrivacyPage } from './privacy/PrivacyPage.tsx';
import { SafetyPage } from './safety/SafetyPage.ts';
import { UpdatePage } from './update/UpdatePage.tsx';
import { WiringPage } from './wiring/WiringPage.tsx';

/**
 * Every HTML page of the build and what is prerendered into it, keyed by the
 * page's path relative to the web root (the Vite inputs in vite.config.ts).
 */
export const PAGES: Readonly<Record<string, (build: BuildInfo) => ComponentChild>> = Object.freeze({
  '/index.html': (build: BuildInfo) => h(AppShell, { build }),
  '/safety/index.html': (build: BuildInfo) => h(SafetyPage, { build }),
  '/privacy/index.html': (build: BuildInfo) => h(PrivacyPage, { build }),
  '/wiring/index.html': (build: BuildInfo) => h(WiringPage, { build }),
  '/update/index.html': (build: BuildInfo) => h(UpdatePage, { build }),
  '/404.html': (build: BuildInfo) => h(NotFoundPage, { build }),
});
