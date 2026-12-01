import { useId } from 'react';
import type { ReactNode } from 'react';
import type { ToolParameter } from '@bildora/protocol';
import { t } from '../../shared/i18n/translate.js';
import type { MessageKey } from '../../shared/i18n/translate.js';
import { ParsedInput } from './ParsedInput.js';
import { FieldProblems, invalidProps } from './field-problems.js';
import { fieldMessages } from './form-problems.js';
import type { FormProblem } from './form-problems.js';
import {
  REACHES,
  SHOWN_TYPES,
  extensionsFromText,
  listFromText,
  reachOf,
  shownType,
  withField,
  withOffer,
  withReach,
  withSecret,
  withType,
} from './parameter-draft.js';
import type { Reach, ShownType } from './parameter-draft.js';
import { shownTypeText } from './form-text.js';

interface ParameterDetailsProps {
  readonly parameter: ToolParameter;
  /** The problems of this parameter, shown under their fields. */
  readonly problems: readonly FormProblem[];
  readonly onChange: (parameter: ToolParameter) => void;
}

const REACH_TEXT: Record<Reach, MessageKey> = {
  flag: 'formEditor.reachFlag',
  position: 'formEditor.reachPosition',
  env: 'formEditor.reachEnv',
  stdin: 'formEditor.reachStdin',
};

const formatNumber = (value: number | undefined): string =>
  value === undefined ? '' : String(value);
const parseNumber = (text: string): number | undefined =>
  text.trim() === '' ? undefined : Number(text.trim());
const formatList = (value: readonly string[] | undefined): string => value?.join(', ') ?? '';

/** Everything a parameter says, in an opened row: label and name, type, default, how it is sent. */
export function ParameterDetails({ parameter, problems, onChange }: ParameterDetailsProps) {
  const id = useId();
  const type = shownType(parameter);
  const reach = reachOf(parameter);
  const secret = parameter.type === 'string' && parameter.secret;

  /** A labelled field, with its problems and then its hint under it. */
  function field(key: string, label: string, control: ReactNode, hint?: string) {
    return (
      <div className="field" data-field={key}>
        <label className="field-label" htmlFor={`${id}-${key}`}>
          {label}
        </label>
        {control}
        <FieldProblems id={`${id}-${key}-problem`} messages={fieldMessages(problems, key)} />
        {hint === undefined ? null : (
          <span className="field-hint" id={`${id}-${key}-hint`}>
            {hint}
          </span>
        )}
      </div>
    );
  }

  /** The control's id, its problems and, when it has one, its hint. */
  function described(key: string, hint = true) {
    return {
      id: `${id}-${key}`,
      ...invalidProps(
        fieldMessages(problems, key),
        `${id}-${key}-problem`,
        hint ? `${id}-${key}-hint` : undefined,
      ),
    };
  }

  /** A check box with its label and a quieter hint on the same line. */
  function check(
    key: string,
    label: string,
    checked: boolean,
    hint: string,
    onCheck: (on: boolean) => void,
    disabled = false,
  ) {
    const messages = fieldMessages(problems, key);
    return (
      <div className="field" data-field={key}>
        <label className="field-check">
          <input
            type="checkbox"
            {...invalidProps(messages, `${id}-${key}-problem`, `${id}-${key}-hint`)}
            checked={checked}
            disabled={disabled}
            onChange={(event) => {
              onCheck(event.target.checked);
            }}
          />
          {label}
          <span className="field-hint" id={`${id}-${key}-hint`}>
            {hint}
          </span>
        </label>
        <FieldProblems id={`${id}-${key}-problem`} messages={messages} />
      </div>
    );
  }

  function defaultField(): ReactNode {
    const label = t('formEditor.default');
    switch (parameter.type) {
      case 'boolean':
        return field(
          'default',
          label,
          <select
            {...described('default', false)}
            value={parameter.default === true ? 'true' : 'false'}
            onChange={(event) => {
              onChange(
                withField(parameter, 'default', event.target.value === 'true' ? true : undefined),
              );
            }}
          >
            <option value="false">{t('formEditor.defaultOff')}</option>
            <option value="true">{t('formEditor.defaultOn')}</option>
          </select>,
        );
      case 'choice': {
        const options = [...parameter.choices];
        // A default the choices no longer hold stays listed until the person picks another.
        if (parameter.default !== undefined && !options.includes(parameter.default)) {
          options.push(parameter.default);
        }
        return field(
          'default',
          label,
          <select
            {...described('default', false)}
            value={parameter.default ?? ''}
            onChange={(event) => {
              onChange(withField(parameter, 'default', event.target.value || undefined));
            }}
          >
            <option value="">{t('formEditor.defaultNone')}</option>
            {options.map((choice) => (
              <option key={choice} value={choice}>
                {choice}
              </option>
            ))}
          </select>,
        );
      }
      case 'integer':
      case 'number':
        return field(
          'default',
          label,
          <ParsedInput
            {...described('default', false)}
            className="mono"
            inputMode={parameter.type === 'integer' ? 'numeric' : 'decimal'}
            value={parameter.default}
            format={formatNumber}
            parse={parseNumber}
            onChange={(value) => {
              onChange(withField(parameter, 'default', value));
            }}
          />,
        );
      case 'string':
      case 'path':
        return field(
          'default',
          label,
          <input
            {...described('default')}
            value={parameter.default ?? ''}
            disabled={secret}
            spellCheck={false}
            onChange={(event) => {
              onChange(withField(parameter, 'default', event.target.value || undefined));
            }}
          />,
          secret
            ? t('formEditor.secretNoDefault')
            : parameter.type === 'path'
              ? t('formEditor.defaultPathHint', { example: '{{paths.<name>}}' })
              : t('formEditor.defaultHint'),
        );
    }
  }

  function typeExtra(): ReactNode {
    if (parameter.type === 'path' && parameter.pick !== 'folder') {
      return field(
        'extensions',
        t('formEditor.extensions'),
        <ParsedInput
          {...described('extensions')}
          className="mono"
          spellCheck={false}
          value={parameter.extensions}
          format={formatList}
          parse={(text) => {
            const list = extensionsFromText(text);
            return list.length === 0 ? undefined : list;
          }}
          onChange={(value) => {
            onChange(withField(parameter, 'extensions', value));
          }}
        />,
        t('formEditor.extensionsHint'),
      );
    }
    if (parameter.type === 'choice') {
      return field(
        'choices',
        t('formEditor.choices'),
        <ParsedInput
          {...described('choices')}
          value={parameter.choices}
          format={formatList}
          parse={listFromText}
          onChange={(value) => {
            onChange(withField(parameter, 'choices', value));
          }}
        />,
        t('formEditor.choicesHint'),
      );
    }
    if (parameter.type === 'string') {
      return check('secret', t('formEditor.secret'), secret, t('formEditor.secretHint'), (on) => {
        onChange(withSecret(parameter, on));
      });
    }
    return null;
  }

  const boolean = parameter.type === 'boolean';
  const reachMessages = ['reach', 'flag', 'env'].flatMap((key) => fieldMessages(problems, key));
  return (
    <div className="parameter-details">
      <div className="form-editor-pair">
        {field(
          'label',
          t('formEditor.label'),
          <input
            {...described('label')}
            value={parameter.label}
            maxLength={200}
            onChange={(event) => {
              onChange({ ...parameter, label: event.target.value });
            }}
          />,
          t('formEditor.labelHint'),
        )}
        {field(
          'name',
          t('formEditor.nameInLinks'),
          <input
            {...described('name')}
            className="mono"
            value={parameter.name}
            maxLength={64}
            spellCheck={false}
            onChange={(event) => {
              onChange({ ...parameter, name: event.target.value });
            }}
          />,
          t('formEditor.nameInLinksHint', { reference: `{{params.${parameter.name}}}` }),
        )}
      </div>
      <div className="form-editor-pair">
        {field(
          'type',
          t('formEditor.type'),
          <select
            {...described('type', false)}
            value={type}
            onChange={(event) => {
              onChange(withType(parameter, event.target.value as ShownType));
            }}
          >
            {SHOWN_TYPES.map((item) => (
              <option key={item} value={item}>
                {shownTypeText(item)}
              </option>
            ))}
          </select>,
        )}
        {defaultField()}
      </div>
      {typeExtra()}
      {check(
        'required',
        t('formEditor.requiredCheck'),
        parameter.required,
        t('formEditor.requiredHint'),
        (on) => {
          onChange({ ...parameter, required: on });
        },
      )}
      {check(
        'offer',
        t('formEditor.offer'),
        parameter.offer !== false && !secret,
        t(secret ? 'formEditor.offerSecretHint' : 'formEditor.offerHint'),
        (on) => {
          onChange(withOffer(parameter, on));
        },
        secret,
      )}

      <fieldset
        className="field parameter-reach"
        data-field="reach"
        {...invalidProps(reachMessages, `${id}-reach-problem`, `${id}-reach-hint`)}
      >
        <legend className="field-label">{t('formEditor.reachesLabel')}</legend>
        {REACHES.map((item) => {
          const off = boolean && item !== 'flag';
          return (
            <div
              key={item}
              className={off ? 'parameter-reach-option is-off' : 'parameter-reach-option'}
            >
              <label>
                <input
                  type="radio"
                  name={`${id}-reach`}
                  value={item}
                  checked={reach === item}
                  disabled={off}
                  onChange={() => {
                    onChange(withReach(parameter, item));
                  }}
                />
                {t(REACH_TEXT[item])}
              </label>
              {item === 'flag' ? (
                <input
                  className="mono"
                  data-field="flag"
                  {...invalidProps(fieldMessages(problems, 'flag'), `${id}-reach-problem`)}
                  aria-label={t('formEditor.flag')}
                  placeholder="--name"
                  spellCheck={false}
                  value={reach === 'flag' ? (parameter.flag ?? '') : ''}
                  disabled={reach !== 'flag'}
                  onChange={(event) => {
                    onChange({ ...parameter, flag: event.target.value });
                  }}
                />
              ) : item === 'env' ? (
                <input
                  className="mono"
                  data-field="env"
                  {...invalidProps(fieldMessages(problems, 'env'), `${id}-reach-problem`)}
                  aria-label={t('formEditor.variable')}
                  placeholder="NAME"
                  spellCheck={false}
                  value={reach === 'env' ? (parameter.env ?? '') : ''}
                  disabled={reach !== 'env'}
                  onChange={(event) => {
                    onChange({ ...parameter, env: event.target.value } as ToolParameter);
                  }}
                />
              ) : (
                <span className="field-hint">
                  {t(
                    item === 'position'
                      ? 'formEditor.reachPositionHint'
                      : 'formEditor.reachStdinHint',
                  )}
                </span>
              )}
            </div>
          );
        })}
        <FieldProblems id={`${id}-reach-problem`} messages={reachMessages} />
        <span className="field-hint" id={`${id}-reach-hint`}>
          {boolean ? t('formEditor.reachBooleanHint') : ''}
        </span>
      </fieldset>

      {field(
        'description',
        t('formEditor.helpText'),
        <input
          {...described('description')}
          value={parameter.description ?? ''}
          maxLength={1000}
          onChange={(event) => {
            onChange(withField(parameter, 'description', event.target.value || undefined));
          }}
        />,
        t('formEditor.helpTextHint'),
      )}
    </div>
  );
}
