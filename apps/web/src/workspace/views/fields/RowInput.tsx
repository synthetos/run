/** @jsxImportSource preact */
import { DecimalControl, type FieldProps } from './ReadoutField.tsx';

export function RowInput(props: FieldProps) {
  return <DecimalControl {...props} row />;
}
