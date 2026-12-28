export function outcome(run: () => unknown): unknown {
  try {
    return { result: run() };
  } catch (error) {
    return { thrown: error instanceof Error ? [error.name, error.message] : String(error) };
  }
}
