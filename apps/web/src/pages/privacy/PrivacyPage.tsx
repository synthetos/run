import { h, type ComponentChild } from 'preact';
import type { BuildInfo } from '../../build-info/buildInfo.ts';
import { StaticPage } from '../StaticPage.tsx';

// Keep the public copy in docs/privacy/PRIVACY_DRAFT.md in sync for owner review.
const sections = [
  {
    title: 'Signing in',
    paragraphs: [
      'Run sends you to accounts.synthetos.com to sign in with GitHub. Synthetos Accounts saves your GitHub ID, login and display name. It also saves your avatar link when available.',
      'Accounts records which app you used, when you signed in and when you last used the session. It also saves a browser and operating system summary and your country when available. Run links a device ID and a label such as “Chrome on macOS” to your account.',
      'Both services use a keyed hash of your IP address to limit sign-in attempts. Accounts keeps security events such as session creation for at least 365 days. Older entries may remain longer.',
    ],
  },
  {
    title: 'In your browser',
    paragraphs: [
      'Run can save machine profiles, tools, materials, projects and their files in this browser. It also keeps your theme, safety acknowledgements, terminal history and firmware settings backups here.',
      'The browser connects directly to your board over Web Serial. When you run a job, the browser sends G-code to the board without routing it through Synthetos servers.',
    ],
  },
  {
    title: 'In your account',
    paragraphs: [
      'The app at run.synthetos.com does not automatically sync your library or projects. Signing in alone does not back up your work.',
      'On the staging site and in local development, sync can save machine profiles, setup choices, tools, materials, projects and files in your account. Project files can include G-code and images. Saving a file this way is separate from sending commands to the board.',
    ],
  },
  {
    title: 'Sharing a report',
    paragraphs: [
      'Review the selected items before opening a GitHub issue. Run can select recent serial messages and a G-code excerpt by default. Opening the prefilled issue sends the title and report text to GitHub, even if you never post it.',
    ],
  },
  {
    title: 'Sign-in cookies',
    paragraphs: [
      'Each service sets its own cookies. Your browser sends them over HTTPS. Page scripts cannot read them.',
      '__Host-run_oauth ties the sign-in attempt to this browser for up to 10 minutes.',
      '__Host-run_sid keeps you signed in to Run for up to 7 days. The session expires after 12 hours of inactivity. In shared computer mode, the cookie lasts for the browser session and the idle limit is 1 hour.',
      '__Host-acct_oauth tracks GitHub sign-in. __Host-acct_authorize remembers which app requested sign-in. __Host-acct_manage tracks account verification or linking. Each lasts up to 10 minutes.',
      '__Host-acct_sid keeps you signed in to Accounts for up to 30 days. The session expires after 14 days of inactivity.',
    ],
  },
  {
    title: 'Export and deletion',
    paragraphs: [
      'You cannot yet export or delete your whole account from the account page. Removing a synced record archives it. Earlier versions and backup copies can remain.',
    ],
  },
];

export function PrivacyPage({ build }: { readonly build: BuildInfo }): ComponentChild {
  return h(
    StaticPage,
    { build, current: '/privacy/' },
    h(
      'div',
      { class: 'page-head' },
      h('p', { class: 'label' }, 'run.synthetos.com · Privacy'),
      h('h1', null, 'Privacy'),
      h('p', { class: 'lede' }, 'Draft — not yet approved'),
    ),
    sections.map(({ title, paragraphs }, index) => {
      const id = 'privacy-' + index;
      return h(
        'section',
        { key: id, class: 'sheet', 'aria-labelledby': id },
        h('div', { class: 'title-block' }, h('h2', { id }, title)),
        h('div', { class: 'sheet-body' }, paragraphs.map(line => h('p', { key: line }, line))),
      );
    }),
  );
}
