/** Step 1 (spec §6.3): what the account now covers and how long setup takes. Not skippable. */
import { LOCAL_STORAGE_NOTE, supportsAccountSync } from '../../workspace/cloud/syncHost.ts';
import { h, type ComponentChild } from 'preact';

export const WELCOME_TITLE = 'Welcome to Run';
export const WELCOME_LEAD = 'Your Synthetos account is ready. One sign-in now covers three things.';
export const WELCOME_TIME = 'Setup takes about five minutes. You can reopen setup from Preferences.';

const OTHER_SERVICES: readonly string[] = [
  'The forum: post and reply as you',
  'Bug reports: file them from Run, straight to GitHub',
];

interface WelcomeProps {
  readonly onOpen?: (view: 'tools' | 'projects') => void;
}

export function Welcome({ onOpen }: WelcomeProps = {}): ComponentChild {
  const run = supportsAccountSync() ? 'Run: your machines, tools, materials and projects, saved to your account' : LOCAL_STORAGE_NOTE;
  return h(
    'div',
    { class: 'wizard-welcome' },
    h('ul', { class: 'wizard-covers' }, [run, ...OTHER_SERVICES].map((line) => h('li', { key: line }, line))),
    h('p', { class: 'wizard-line' }, WELCOME_TIME),
    onOpen ? h('div', null,
      h('p', { class: 'wizard-line' }, 'Connecting a machine is open to testers for now. You can work on tools and projects without connecting.'),
      h('div', { class: 'wizard-actions' },
        h('button', { type: 'button', onClick: () => onOpen('tools') }, 'My tools'),
        h('button', { type: 'button', onClick: () => onOpen('projects') }, 'Projects'),
      ),
    ) : null,
  );
}
