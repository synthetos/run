/** @jsxImportSource preact */
/** The card on the right of Analyze: a title, one short line, the content, and the footer with one next step. */
import type { ComponentChild, ComponentChildren } from 'preact';

export interface CardProps {
  readonly name: string;
  readonly title: string;
  readonly lead?: ComponentChild;
  readonly operation?: string;
  readonly footer?: ComponentChild;
  readonly children?: ComponentChildren;
}

export function Card({ name, title, lead, operation, footer, children }: CardProps) {
  const id = `analyze-${name}-title`;
  return <section class="analyze-card" data-analyze={name} data-advisor-operation={operation} aria-labelledby={id} tabIndex={-1}>
    <header class="analyze-card-head">
      <h2 id={id} title={title}>{title}</h2>
      {lead ? <p>{lead}</p> : null}
    </header>
    <div class="analyze-card-body">{children}</div>
    {footer ? <footer class="analyze-card-foot">{footer}</footer> : null}
  </section>;
}
