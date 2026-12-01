import type { RegisterTools, RegistrationView } from '../../shared/ipc-contract.js';

/**
 * The ids of the tools whose form editor opens after an import, in the order they were added.
 * Programs are registered in the order given and a failed one gets no id, so the ids that came
 * back line up with the programs that did not fail.
 */
export function formsToOpen(
  programs: RegisterTools['programs'],
  registration: RegistrationView,
  forms: readonly string[],
): readonly string[] {
  const failed = new Set(registration.failures.map(({ program }) => program));
  const added = programs.filter(({ program }) => !failed.has(program));
  return added.flatMap(({ program }, index) => {
    const id = registration.registeredIds[index];
    return id !== undefined && forms.includes(program) ? [id] : [];
  });
}
