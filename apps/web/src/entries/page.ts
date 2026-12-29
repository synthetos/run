/**
 * Entry point for the static pages (/safety/, /privacy/, the 404 page). Their
 * content is prerendered at build time and needs
 * no script; this entry claims the Trusted Types policy names (first
 * statement, security/tt.ts) and wires the theme toggle and optional installation prompt. Entries must never
 * import @synthetos/testkit (RUN_PLAN §5.3).
 */
import { installTrustedTypes } from '../security/tt.ts';
import { offerInstall } from '../pages/safety/installOffer.ts';
import { startTheme } from '../theme/theme.ts';
import '../styles/base.css';

installTrustedTypes();
startTheme();
const item = document.getElementById('install-run');
const install = item?.querySelector('button');
if (item && install) offerInstall({ addEventListener: (type, listener) => window.addEventListener(type, listener) }, matchMedia('(display-mode: standalone)'), install, item);
document.documentElement.dataset['ready'] = 'true';
