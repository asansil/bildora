import type { ToolParameter } from '@bildora/protocol';
import type { ParameterView } from './ipc-contract.js';

function deliveryOf(parameter: ToolParameter): ParameterView['delivery'] {
  if (parameter.stdin) {
    return 'script';
  }
  return parameter.env === undefined ? 'argument' : 'environment';
}

/** What a form needs to know of a declared parameter, for the tool's form and its preview. */
export function viewOfParameter(parameter: ToolParameter): ParameterView {
  const { name, label, type, required, description } = parameter;
  return {
    name,
    label,
    type,
    required,
    delivery: deliveryOf(parameter),
    ...(description === undefined ? {} : { description }),
    ...(parameter.default === undefined ? {} : { default: parameter.default }),
    ...(type === 'choice' ? { choices: parameter.choices } : {}),
    ...(type === 'path' && parameter.pick !== undefined ? { pick: parameter.pick } : {}),
    ...(type === 'path' && parameter.extensions !== undefined
      ? { extensions: parameter.extensions }
      : {}),
    ...(type === 'string' && parameter.secret ? { secret: true } : {}),
    ...(parameter.offer === false ? { offer: false as const } : {}),
  };
}
