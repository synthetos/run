import { h, type ComponentChild } from 'preact';
import type { PostFlashView } from '../machine-worker/flashTypes.ts';

/** Both update pages show the worker's actual restore comparison, including omissions. */
export function comparisonDetails(post?: PostFlashView | null): ComponentChild {
  const list = (title: string, keys: readonly string[]) => keys.length
    ? h('details', { key: title }, h('summary', null, `${title} (${keys.length})`), h('p', null, keys.join(', ')))
    : null;
  return [
    post?.restoreNotes?.map(note => h('p', { key: note }, note)),
    post?.comparison && list('Settings compared', post.comparison.compared),
    post?.comparison && list('Settings not compared', post.comparison.excluded),
  ];
}
