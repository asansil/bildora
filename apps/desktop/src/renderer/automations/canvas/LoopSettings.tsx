import { useId, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import {
  LOOP_PATTERN_MAX_LENGTH,
  LOOP_ROUNDS_MAX,
  WAIT_SECONDS_MAX,
  fitsParameter,
  isExpressionValue,
  isLoopType,
  loopChain,
} from '@bildora/protocol';
import type {
  AutomationCondition,
  ForBlock,
  ForItems,
  LoopBlock,
  ValueType,
  WhileBlock,
} from '@bildora/protocol';
import { t } from '../../../shared/i18n/translate.js';
import { without } from '../automation-draft.js';
import { expressionSentence } from './block-text.js';
import { ConditionEditor } from './ConditionEditor.js';
import { ExpressionField } from './ExpressionField.js';
import { choicesForPick, withPicked } from './expression-picks.js';
import { NumberField, Select } from './fields.js';
import { PanelSection } from './PanelSection.js';
import { WithPickWhip } from './PickWhipButton.js';
import { conditionAsExpression, conditionFromExpression } from './rule-expressions.js';
import { expressionType, ruleChoices, shownValue } from './values.js';
import type { ValueChoice, ValueContext } from './values.js';

const api = window.bildora;

/** What every loop panel needs to read values and name blocks. */
interface LoopFieldsProps<Block extends LoopBlock> {
  readonly block: Block;
  readonly sources: readonly { readonly id: string; readonly name: string }[];
  readonly choices: readonly ValueChoice[];
  readonly context: ValueContext;
  /** Problems of the flow about this block's values, worded, by the label they name. */
  readonly problems: ReadonlyMap<string, string>;
  readonly nameOf: (id: string) => string;
  readonly onChange: (block: Block) => void;
  readonly onError: (error: unknown) => void;
}

/** What a failed round does: end the loop, or go on with the next round. */
function RoundFailure<Block extends LoopBlock>({
  block,
  onChange,
}: Pick<LoopFieldsProps<Block>, 'block' | 'onChange'>) {
  return (
    <PanelSection id="loop.failure" title={t('canvas.sectionRoundFailure')}>
      <Select
        label={t('canvas.roundFailure')}
        value={block.onRoundFailure ?? 'stop'}
        options={[
          { value: 'stop', label: t('canvas.roundFailureStop') },
          { value: 'continue', label: t('canvas.roundFailureContinue') },
        ]}
        onChange={(choice) => {
          const rest = without(block, 'onRoundFailure') as Block;
          onChange(choice === 'stop' ? rest : { ...rest, onRoundFailure: choice });
        }}
      />
    </PanelSection>
  );
}

/**
 * The items of a new kind, keeping what can be kept. A list needs its expression first, so it has
 * none until one is written.
 */
function itemsOfKind(
  kind: ForItems['kind'],
  current: ForItems,
  rows: readonly ValueChoice[],
): ForItems | undefined {
  if (kind === current.kind) return current;
  switch (kind) {
    case 'count':
      return { kind, count: 3 };
    case 'list':
      return undefined;
    case 'folder':
      return { kind, folder: '' };
    case 'rows': {
      // The first rows on offer, or none until a tool leaves some.
      const [first] = rows;
      return first === undefined ? undefined : { kind, rows: { expression: first.expression } };
    }
  }
}

/**
 * What a field of a loop can pick: every value but the loop's own rounds, each marked by `fits`, or
 * all of them once the pick goes into a longer expression.
 */
function pickable(
  choices: readonly ValueChoice[],
  loop: string,
  fits: (choice: ValueChoice) => boolean,
  text?: string,
): readonly ValueChoice[] {
  return choicesForPick(
    choices
      .filter((choice) => !(choice.group === 'loop' && choice.block === loop))
      .map((choice) => ({ ...choice, fits: fits(choice) })),
    text,
  );
}

const fitsCount = (choice: ValueChoice): boolean => fitsParameter(choice.type, 'integer');
const fitsList = (choice: ValueChoice): boolean => choice.type === 'list';
const fitsFolder = (choice: ValueChoice): boolean =>
  fitsParameter(choice.type, 'path') && (choice.pick ?? 'folder') === 'folder';

/** A For: what it goes through, one round each, and what a failed round does. */
export function ForSettings({
  block,
  choices,
  context,
  problems,
  nameOf,
  onChange,
  onError,
}: LoopFieldsProps<ForBlock>) {
  const folderId = useId();
  const patternId = useId();
  const subfoldersId = useId();
  const { items } = block;
  /** The kind chosen, which a list keeps before its expression is written, and rows before any. */
  const [kind, setKind] = useState(items.kind);
  if (kind !== items.kind && kind !== 'list' && kind !== 'rows') setKind(items.kind);
  /** The CSV results this For can go through: those read once, before it. */
  const rowChoices = choices.filter(
    (choice) => choice.rows === true && choice.group === 'result' && choice.block !== block.id,
  );
  const rowsText = items.kind === 'rows' ? items.rows.expression : '';
  const rowsLabel = t('canvas.loopItemsRows');
  const setItems = (next: ForItems): void => {
    setKind(next.kind);
    onChange({ ...block, items: next });
  };
  /** The folder, as typed; text starting with `=` turns it into an expression. */
  const [folderText, setFolderText] = useState(
    items.kind === 'folder' && typeof items.folder === 'string' ? items.folder : '',
  );
  const timesLabel = t('canvas.loopTimes');
  const listLabel = t('canvas.loopItemsList');
  const folderLabel = t('canvas.loopItemsFolder');
  /** The expressions the fields hold, which a pick adds to. */
  const countText =
    items.kind === 'count' && typeof items.count !== 'number' ? items.count.expression : undefined;
  const listText = items.kind === 'list' ? items.list.expression : '';
  const folderExpression =
    items.kind === 'folder' && isExpressionValue(items.folder)
      ? items.folder.expression
      : undefined;
  return (
    <>
      <PanelSection id="loop.items" title={t('canvas.sectionItems')}>
        <Select
          label={t('canvas.loopItemsKind')}
          value={kind}
          options={[
            { value: 'count', label: t('canvas.loopKindCount') },
            { value: 'list', label: t('canvas.loopKindList') },
            { value: 'folder', label: t('canvas.loopKindFolder') },
            { value: 'rows', label: t('canvas.loopKindRows') },
          ]}
          onChange={(chosen) => {
            const next = itemsOfKind(chosen, items, rowChoices);
            if (next === undefined) setKind(chosen);
            else setItems(next);
          }}
        />
        {kind === 'count' && items.kind === 'count' ? (
          <WithPickWhip
            label={timesLabel}
            choices={pickable(choices, block.id, fitsCount, countText)}
            nameOf={nameOf}
            onPick={(choice) => {
              const expression =
                countText === undefined
                  ? choice.expression
                  : withPicked(countText, choice.expression);
              setItems({ kind: 'count', count: { expression } });
            }}
          >
            {typeof items.count === 'number' ? (
              <NumberField
                label={timesLabel}
                value={items.count}
                min={0}
                max={LOOP_ROUNDS_MAX}
                onChange={(count) => {
                  setItems({ kind: 'count', count });
                }}
              />
            ) : (
              <ExpressionField
                label={timesLabel}
                text={items.count.expression}
                shown={shownValue(context, items.count.expression)}
                problem={problems.get(timesLabel)}
                choices={choices}
                nameOf={nameOf}
                onChange={(expression) => {
                  setItems({ kind: 'count', count: { expression } });
                }}
                onUnlink={() => {
                  setItems({ kind: 'count', count: 3 });
                }}
              />
            )}
          </WithPickWhip>
        ) : null}
        {kind === 'list' ? (
          <WithPickWhip
            label={listLabel}
            choices={pickable(choices, block.id, fitsList, listText)}
            nameOf={nameOf}
            onPick={(choice) => {
              const expression = withPicked(listText, choice.expression);
              setItems({ kind: 'list', list: { expression } });
            }}
          >
            <ExpressionField
              label={listLabel}
              text={listText}
              shown={shownValue(context, listText)}
              problem={problems.get(listLabel)}
              choices={choices}
              nameOf={nameOf}
              autoFocus={items.kind !== 'list'}
              onChange={(expression) => {
                if (expression.trim() === '') return;
                setItems({ kind: 'list', list: { expression } });
              }}
              onUnlink={() => undefined}
            />
          </WithPickWhip>
        ) : null}
        {kind === 'rows' ? (
          rowChoices.length === 0 && items.kind !== 'rows' ? (
            <p className="field-hint" data-testid="loop-rows-none">
              {t('canvas.loopRowsNone')}
            </p>
          ) : (
            <>
              <Select
                label={rowsLabel}
                value={rowsText}
                options={[
                  // One that is no longer on offer stays shown, so the problem below makes sense.
                  ...(rowsText !== '' &&
                  !rowChoices.some(({ expression }) => expression === rowsText)
                    ? [{ value: rowsText, label: rowsText }]
                    : []),
                  ...rowChoices.map((choice) => ({
                    value: choice.expression,
                    label: `${nameOf(choice.block ?? '')} › ${choice.label}`,
                  })),
                ]}
                onChange={(expression) => {
                  setItems({ kind: 'rows', rows: { expression } });
                }}
              />
              {problems.has(block.id) ? (
                <p className="field-problem">{problems.get(block.id)}</p>
              ) : null}
            </>
          )
        ) : null}
        {kind === 'folder' && items.kind === 'folder' ? (
          <>
            <WithPickWhip
              label={folderLabel}
              choices={pickable(choices, block.id, fitsFolder, folderExpression)}
              nameOf={nameOf}
              onPick={(choice) => {
                const expression =
                  folderExpression === undefined
                    ? choice.expression
                    : withPicked(folderExpression, choice.expression);
                setItems({ ...items, folder: { expression } });
              }}
            >
              {isExpressionValue(items.folder) ? (
                <ExpressionField
                  label={folderLabel}
                  text={items.folder.expression}
                  shown={shownValue(context, items.folder.expression)}
                  problem={problems.get(folderLabel)}
                  choices={choices}
                  nameOf={nameOf}
                  onChange={(expression) => {
                    setItems({ ...items, folder: { expression } });
                  }}
                  onUnlink={() => {
                    setFolderText('');
                    setItems({ ...items, folder: '' });
                  }}
                />
              ) : (
                <div className="field">
                  <label className="field-label" htmlFor={folderId}>
                    {folderLabel}
                  </label>
                  <div className="field-row">
                    <input
                      id={folderId}
                      value={folderText}
                      aria-invalid={problems.has(folderLabel)}
                      onChange={(event) => {
                        const text = event.target.value;
                        if (text.trimStart().startsWith('=')) {
                          const expression = text.trimStart().slice(1).trimStart();
                          setItems({ ...items, folder: { expression } });
                          return;
                        }
                        setFolderText(text);
                        setItems({ ...items, folder: text });
                      }}
                    />
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={t('canvas.browseFolder')}
                      title={t('canvas.browseFolder')}
                      onClick={() => {
                        void api
                          .pickPath({ pick: 'folder' })
                          .then((path) => {
                            if (path === undefined) return;
                            setFolderText(path);
                            setItems({ ...items, folder: path });
                          })
                          .catch(onError);
                      }}
                    >
                      <FolderOpen className="icon" aria-hidden="true" />
                    </button>
                  </div>
                  {problems.has(folderLabel) ? (
                    <p className="field-problem">{problems.get(folderLabel)}</p>
                  ) : null}
                </div>
              )}
            </WithPickWhip>
            <div className="field">
              <label className="field-label" htmlFor={patternId}>
                {t('canvas.loopPattern')}
              </label>
              <input
                id={patternId}
                value={items.pattern ?? ''}
                placeholder="*.pdf"
                maxLength={LOOP_PATTERN_MAX_LENGTH}
                onChange={(event) => {
                  const pattern = event.target.value.trim();
                  const rest = without(items, 'pattern');
                  setItems(pattern === '' ? rest : { ...rest, pattern });
                }}
              />
            </div>
            <div className="field field-check">
              <input
                id={subfoldersId}
                type="checkbox"
                checked={items.subfolders === true}
                onChange={(event) => {
                  const rest = without(items, 'subfolders');
                  setItems(event.target.checked ? { ...rest, subfolders: true } : rest);
                }}
              />
              <label htmlFor={subfoldersId}>{t('canvas.loopSubfolders')}</label>
            </div>
          </>
        ) : null}
      </PanelSection>
      <RoundFailure block={block} onChange={onChange} />
    </>
  );
}

/**
 * The yes/no condition a While checks before each round, as rules like an If's, with what it reads
 * back as. The file keeps one expression: the rules joined by `and` or `or`, and a rule's menu
 * writes it as an expression for anything rules cannot say. A rule reads values from before the
 * loop, what the last round left, which is empty on the first check, and the rounds done.
 */
function WhileCondition({
  block,
  context,
  problems,
  nameOf,
  onChange,
}: Omit<LoopFieldsProps<WhileBlock>, 'sources' | 'onError' | 'choices'>) {
  const own = (choice: ValueChoice): boolean =>
    choice.group === 'loop' && choice.block === block.id;
  const before = ruleChoices(context, block.id);
  const lastRound = context.blocks
    .filter(({ id, type }) => !isLoopType(type) && loopChain(context.blocks, id).includes(block.id))
    .map((inner): ValueChoice => ({
      group: 'result',
      block: inner.id,
      label: t('canvas.choiceResult'),
      expression: `steps.${inner.id}.result`,
      type: 'text',
      reads: 'result',
      fits: true,
    }));
  const offered = [
    ...before.filter(({ reads }) => reads !== undefined),
    ...lastRound,
    ...before
      .filter((choice) => choice.reads === undefined)
      .flatMap((choice) => {
        if (!own(choice)) return [choice];
        return choice.expression === 'loop.index'
          ? [{ ...choice, label: t('canvas.says.rounds') }]
          : [];
      }),
  ];
  const typeOf = (expression: string): ValueType | undefined =>
    offered.find((choice) => choice.expression === expression)?.type ??
    expressionType(context, expression, block.id);

  const { expression } = block.condition;
  /** The rules as edited, kept while the file holds what they last wrote. */
  const [held, setHeld] = useState<{ expression: string; condition: AutomationCondition }>();
  const condition =
    held?.expression === expression ? held.condition : conditionFromExpression(expression, typeOf);
  const problem = problems.get(block.id);
  return (
    <>
      <ConditionEditor
        condition={condition}
        blockId={block.id}
        choices={offered}
        context={context}
        nameOf={nameOf}
        matchLabel={t('canvas.whileMatch')}
        onChange={(next) => {
          const written = conditionAsExpression(next);
          setHeld({ expression: written, condition: next });
          // A condition cannot be empty; the last one written stays until a new one is.
          if (written.trim() !== '') onChange({ ...block, condition: { expression: written } });
        }}
      />
      {problem === undefined ? (
        <p className="while-readback" data-testid="while-readback">
          {t('canvas.whileReadBack', { sentence: expressionSentence(expression, nameOf, true) })}
        </p>
      ) : (
        <p className="field-problem" data-testid="while-problem">
          {problem}
        </p>
      )}
    </>
  );
}

/** A While: its condition, checked before each round, its maximum and its wait. */
export function WhileSettings({
  block,
  context,
  problems,
  nameOf,
  onChange,
}: LoopFieldsProps<WhileBlock>) {
  return (
    <>
      <PanelSection id="loop.condition" title={t('canvas.sectionWhile')}>
        <WhileCondition
          block={block}
          context={context}
          problems={problems}
          nameOf={nameOf}
          onChange={onChange}
        />
      </PanelSection>
      <PanelSection id="loop.rounds" title={t('canvas.sectionRounds')}>
        <NumberField
          label={t('canvas.loopMaxRounds')}
          value={block.maxRounds}
          min={1}
          max={LOOP_ROUNDS_MAX}
          onChange={(maxRounds) => {
            onChange({ ...block, maxRounds });
          }}
        />
        <NumberField
          label={t('canvas.loopWait')}
          value={block.waitSeconds ?? 0}
          min={0}
          max={WAIT_SECONDS_MAX}
          onChange={(waitSeconds) => {
            const rest = without(block, 'waitSeconds');
            onChange(waitSeconds === 0 ? rest : { ...rest, waitSeconds });
          }}
        />
      </PanelSection>
      <RoundFailure block={block} onChange={onChange} />
    </>
  );
}
