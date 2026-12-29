import { h, type ComponentChild } from 'preact';
import { advisorOperations, advisorRows, operationFields } from '../../advisorState.ts';
import { viewRequest } from '../../boardNavigation.ts';
import { operationQuestion } from '../../cuttingQuestions.ts';
import { selectedMachine, toolStore } from '../../library.ts';

/** Point to the same inputs Operations uses, without adding another tool selector. */
export function CuttingChoices(): ComponentChild {
  const rows = advisorRows.value;
  if (!rows.length || advisorOperations.value.problem !== null) return null;
  const machine = selectedMachine.value === null;
  const questions = rows.map(({ operation: op }) =>
    operationQuestion(op.tool, operationFields(op.id), toolStore.value.value)?.key);
  const choose = rows.some(({ operation }) => operation.tool === null);
  const missing = questions.includes('tool-library');
  if (!machine && !choose && !missing) return null;
  return h('div', { class: 'analyze-links' },
    h('span', { class: 'fine' }, 'For cutting speeds'),
    machine ? h('button', { type: 'button', class: 'small', onClick: () => { viewRequest.value = 'machines'; } }, 'Choose machine') : null,
    choose ? h('button', { type: 'button', class: 'small', onClick: () => {
      document.querySelector<HTMLSelectElement>('[data-analyze="advice"] [data-advisor-field="tool"]')?.focus();
    } }, 'Choose tool') : null,
    missing ? h('button', { type: 'button', class: 'small', onClick: () => { viewRequest.value = 'tools'; } }, 'Add missing tool') : null,
  );
}
