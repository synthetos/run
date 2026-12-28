import { h, type ComponentChild, type RefObject } from 'preact';
import type { ReportSummary } from './compose.ts';
import type { GcodeFacts, GcodeScope, ItemId, ReportItem } from './items.ts';

function ItemRow({ item, on, onToggle, children }: { readonly item: ReportItem; readonly on: boolean; readonly onToggle: (v: boolean) => void; readonly children?: ComponentChild }): ComponentChild {
  const id = `report-item-${item.id}`;
  return h(
    'li',
    { class: `report-item${item.available ? '' : ' is-missing'}${on && item.available ? ' is-on' : ''}`, 'data-report-item': item.id },
    h(
      'div',
      { class: 'report-item-head' },
      h('input', { type: 'checkbox', id, checked: on && item.available, disabled: !item.available, onChange: (e: Event) => onToggle((e.currentTarget as HTMLInputElement).checked) }),
      h('label', { for: id }, h('strong', null, item.title), h('small', null, item.available ? item.description : item.missing)),
    ),
    children,
    item.available
      ? h(
          'details',
          { class: 'report-preview' },
          h('summary', null, on ? 'Preview' : 'Preview (not included)'),
          h('pre', { 'data-report-preview': item.id }, item.text),
        )
      : null,
  );
}

function transcriptStatus(props: WriteProps): ComponentChild {
  if (props.retryTail) return h('button', { type: 'button', 'data-action': 'retry-transcript', onClick: props.retryTail }, 'Retry');
  return props.loadingTail ? h('p', { role: 'status' }, 'Loading transcript…') : null;
}

interface Field {
  readonly key: keyof ReportSummary;
  readonly label: string;
  readonly hint: string;
  readonly rows: number;
  readonly required: boolean;
}

type Choices = Partial<Record<ItemId, boolean>>;
interface WriteProps {
  readonly retryTail: (() => void) | null;
  readonly loadingTail: boolean;
  readonly github: boolean;
  readonly retryFile: (() => void) | null;
  readonly first: RefObject<HTMLElement | null>;
  readonly summary: ReportSummary;
  readonly setSummary: (next: ReportSummary) => void;
  readonly items: readonly ReportItem[];
  readonly included: Choices;
  readonly chosen: Choices;
  readonly setChosen: (next: Choices) => void;
  readonly facts: GcodeFacts | null;
  readonly scope: GcodeScope;
  readonly setScope: (scope: GcodeScope) => void;
  readonly setAsking: (asking: boolean) => void;
}

function failedFile(props: WriteProps, retry: () => void): ComponentChild {
  const id = 'report-item-gcode';
  const checked = props.included.gcode === true;
  return h('li', { class: 'report-item', 'data-report-item': 'gcode' },
    h('div', { class: 'report-item-head' },
      h('input', {
        type: 'checkbox', id, checked,
        onChange: (event: Event) => props.setChosen({ ...props.chosen, gcode: (event.currentTarget as HTMLInputElement).checked }),
      }),
      h('label', { for: id }, h('strong', null, 'G-code'), h('small', null, checked ? 'Retry or untick G-code to continue.' : 'Report preparation interrupted.')),
    ),
    h('button', { type: 'button', 'data-action': 'report-retry-file', onClick: retry }, 'Retry'),
  );
}

export function reportWrite(props: WriteProps): ComponentChild {
  const { first, summary, setSummary, items, included, chosen, setChosen, facts, scope, setScope, setAsking } = props;
  const githubFile = props.github && facts !== null;
  const field = ({ key, label, hint, rows, required }: Field): ComponentChild =>
    h(
      'div',
      { class: 'field' },
      h('label', { for: `report-${key}` }, label, required ? h('span', { class: 'req' }, ' required') : null),
      rows === 1
        ? h('input', { id: `report-${key}`, type: 'text', value: summary[key], placeholder: hint, maxLength: 200, ref: key === 'title' ? first : undefined, onInput: (e: Event) => setSummary({ ...summary, [key]: (e.currentTarget as HTMLInputElement).value }) })
        : h('textarea', { id: `report-${key}`, rows, value: summary[key], placeholder: hint, onInput: (e: Event) => setSummary({ ...summary, [key]: (e.currentTarget as HTMLTextAreaElement).value }) }),
    );

  return h(
    'div',
    { class: 'report-write' },
    h(
      'div',
      { class: 'report-words' },
      h('h3', { class: 'tan-label' }, 'In your words'),
      field({ key: 'title', label: 'Title', hint: 'One line: what went wrong', rows: 1, required: true }),
      field({ key: 'happened', label: 'What happened', hint: 'What you saw, and when', rows: 4, required: true }),
      field({ key: 'steps', label: 'Steps to reproduce', hint: '1. Open …  2. Click …', rows: 3, required: false }),
      field({ key: 'expected', label: 'What you expected', hint: 'What should have happened instead', rows: 2, required: false }),
    ),
    h(
      'div',
      { class: 'report-collected' },
      h('h3', { class: 'tan-label' }, 'What’s included'),
      h('p', { class: 'fine' }, props.github
        ? 'Opening the link sends the report to GitHub before you post. Posted issues are public.'
        : 'Check the items to copy into your forum post.'),
      h(
        'ul',
        { class: 'report-items' },
        githubFile ? githubChoice(props, facts) : null,
        props.retryFile ? failedFile(props, props.retryFile) : null,
        items.filter(item => item.id !== 'gcode' || (!githubFile && !props.retryFile)).map((item) =>
          h(
            ItemRow,
            { key: item.id, item, on: included[item.id] === true, onToggle: (v: boolean) => setChosen({ ...chosen, [item.id]: v }) },
            item.id === 'transcript' ? transcriptStatus(props) : null,
            item.id === 'gcode' && facts !== null
              ? h(
                  'div',
                  { class: 'gcode-facts' },
                  h('p', { class: 'gcode-name' }, 'File name: ', h('code', { 'data-report': 'file-name' }, facts.name)),
                  facts.comments.length === 0
                    ? h('p', { class: 'fine' }, 'No comments in what would be posted.')
                    : h('div', { class: 'gcode-comments', 'data-report': 'comments' }, h('p', { class: 'fine' }, 'Comments in what would be posted (they can name customers or parts):'), h('ul', null, facts.comments.slice(0, 12).map((c) => h('li', { key: c }, c)))),
                  h(
                    'div',
                    { class: 'scope-pick', role: 'radiogroup', 'aria-label': 'How much G-code' },
                    h('label', { class: 'pick' }, h('input', { type: 'radio', name: 'report-scope', value: 'excerpt', checked: scope === 'excerpt', 'data-report': 'scope-excerpt', onChange: () => setScope('excerpt') }), '25 lines around the problem'),
                    h('label', { class: 'pick' }, h('input', { type: 'radio', name: 'report-scope', value: 'whole', checked: scope === 'whole', 'data-report': 'scope-whole', onChange: () => setAsking(true) }), 'The whole file'),
                  ),
                )
              : null,
          ),
        ),
      ),
    ),
  );
}

function githubChoice(props: WriteProps, facts: GcodeFacts): ComponentChild {
  const { excerpt, name } = facts;
  const on = props.included.gcode === true;
  const choose = (include: boolean): void => {
    props.setChosen({ ...props.chosen, gcode: include });
    props.setScope('excerpt');
  };
  const option = (value: 'omit' | GcodeScope, label: string, onChange: () => void): ComponentChild =>
    h('label', { class: 'pick' }, h('input', {
      type: 'radio', name: 'report-scope', value, checked: value === 'omit' ? !on : on && props.scope === value,
      'data-report': `scope-${value}`, onChange,
    }), label);
  const count = Math.max(0, excerpt.to - excerpt.from + 1);
  return h('li', { class: `report-item github-file${on ? ' is-on' : ''}`, 'data-report-item': 'gcode' },
    h('strong', null, 'G-code'),
    h('div', { class: 'scope-pick', role: 'radiogroup', 'aria-label': 'How much G-code' },
      option('omit', 'Leave the G-code out', () => choose(false)),
      option('excerpt', 'Include excerpt', () => choose(true)),
      option('whole', 'Excerpt + full file in ZIP', () => props.setAsking(true)),
    ),
    h('div', { class: 'report-preview' },
      h('p', null, 'Excerpt from ', h('code', { 'data-report': 'file-name' }, name), ` · ${count} of ${excerpt.total} lines`),
      h('pre', { 'data-report': 'first-lines' }, excerpt.text.split('\n', 3).join('\n')),
      h('details', { class: 'report-preview' },
        h('summary', null, 'Review excerpt and comments'),
        h('pre', { 'data-report-preview': 'gcode' }, excerpt.text),
        facts.comments.length ? h('pre', { 'data-report': 'comments' }, facts.comments.join('\n')) : null,
      ),
    ),
  );
}
