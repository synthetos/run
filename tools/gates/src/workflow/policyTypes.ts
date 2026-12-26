export type PolicyRule =
  | 'd1-credentials'
  | 'secret-outside-deploy'
  | 'deploy-gate'
  | 'environment-outside-deploy'
  | 'unpinned-action'
  | 'banned-trigger'
  | 'expression-in-run'
  | 'write-permission'
  | 'continue-on-error'
  | 'mutation-job'
  | 'verify-job'
  | 'e2e-job'
  | 'fake-serial-job'
  | 'artifact-digest'
  | 'deploy-rollback'
  | 'deploy-config'
  | 'smoke-credentials'
  | 'safety-review-job'
  | 'bundle-scan-target'
  | 'bench-never-in-ci'
  | 'yaml-subset';

export interface PolicyFinding {
  readonly file: string;
  readonly line: number;
  readonly rule: PolicyRule;
  readonly message: string;
}

export type AddFinding = (line: number, rule: PolicyRule, message: string) => void;
export type Flag = (line: number, message: string) => void;
