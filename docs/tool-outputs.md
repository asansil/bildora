# Returning values from a tool

A level 1 tool can hand values to the automations that run it. It writes them to a file, as JSON, CSV or `key=value` lines, or prints them in its console, and its manifest says where they are and what they hold. Bildora reads them when the tool ends, checks every value against its declared type, and offers them to later blocks: in a value, such as `= steps.check.outputs.summary.lines`, in the rules of an If or a Switch, and, for the rows of a CSV file, in a For.

The tool needs nothing from Bildora to do this. Run by hand, it writes the same file, and a person can open it.

The sample in [`examples/level-1-file-check`](../examples/level-1-file-check) does all of this with JSON in about thirty lines.

## In the form editor

Every result below can be declared without writing the manifest. Open the tool's form with **Edit form…**, or **Create form…** for a tool without one, and go to **Results**, which shows everything later blocks can use, in the order the pick-whip offers it:

- **Always:** the result of the run and its exit code, which every tool has.
- **From the form:** the tool's parameters, which later blocks can link to as they are. A parameter not offered is struck through, and a secret is never shared; see [Keeping a parameter out of links](#keeping-a-parameter-out-of-links).
- **What it creates:** the results this page describes. Add one as a **File**, a **Folder** or **Data**, and pick the format of the data: JSON, CSV, Key = value or Text from its console.

**Fill from a sample file…** reads a file the program wrote, up to 1 MiB, and fills in the fields, columns or keys with their types. Check what it found: a column is a whole number, a number, Yes / No or a path only when every value in the sample reads as one, and text otherwise.

Typing `{` in a path lists the parameters and path variables, and inserts the one you choose. The editor writes the same manifest keys this page shows.

## JSON

Add an output with `json` and `fields`:

```yaml
outputs:
  - name: summary
    description: What the check found.
    json: '{{params.out}}/summary.json'
    fields:
      - { name: lines, type: integer, description: Lines in the file. }
      - { name: empty, type: boolean }
      - { name: tooLong, type: list }
      - { name: name, type: string }
```

- `json` is where the file is. It can use the values the tool ran with, as `{{params.<name>}}`, and path variables, as `{{paths.<name>}}`. A relative path is read from the folder of the tool's program. Give the tool a parameter for its output folder, and point an automation at the run's own folder with `= run.folder`.
- `fields` lists what the file holds, from 1 to 100 fields. Each has a `name`, a `type` and an optional `description` for people reading the manifest.

| Type      | JSON value                       |
| --------- | -------------------------------- |
| `string`  | Text                             |
| `path`    | Text that names a file or folder |
| `integer` | A whole number                   |
| `number`  | Any number                       |
| `boolean` | `true` or `false`                |
| `list`    | An array of texts, up to 10,000  |

The output itself, without a field, is the path of the file, so a later tool can read the whole file: `= steps.check.outputs.summary`.

The tool writes one JSON object, with every declared field:

```json
{ "lines": 3, "empty": false, "tooLong": ["2"], "name": "notes.txt" }
```

Fields the manifest does not declare are ignored, so a tool can add more for people to read.

### Secret fields

Mark a text field `secret: true` when it holds something that must not be kept:

```yaml
- { name: token, type: string, secret: true }
```

Bildora leaves a secret field out of run history, where it shows only that the field was there, and no block of an automation can read it, because automations are shared. A tool that also prints the value to its console is beyond this protection. Only text fields of a JSON file can be secret.

## CSV

Add an output with `csv` and `columns`:

```yaml
outputs:
  - name: sizes
    csv: '{{params.out}}/sizes.csv'
    separator: ';'
    columns:
      - { name: file, type: path, heading: File name }
      - { name: bytes, type: integer }
```

- `csv` is where the file is, written as for JSON.
- `columns` lists the columns Bildora reads, each with a `name` and a `type`. A column is found by its heading, which is its `name` unless `heading` gives the text the file writes, such as `File name`, which is not a valid name. Columns can be in any order in the file, and columns not declared are ignored.
- `header` is `true` when left out: the first row holds the headings. With `header: false`, every row is data and the columns are read by position, in the order declared, so `heading` is not allowed.
- `separator` is `,`, `;`, a tab (`"\t"`) or `|`. Left out, Bildora takes the one the first line uses most.

Quoting works as spreadsheets write it: a quoted cell can hold the separator and line breaks, and `""` stands for a quote. Empty lines and a byte order mark are skipped. A file holds at most 10,000 rows.

Later blocks get each column as a list of texts, such as `= steps.measure.outputs.sizes.bytes`, and the number of rows as `length()` of a column, which the pick-whip offers as **Number of rows**. To go through the rows one by one, use a For with **Each row of a result**; see [Loops and calls](loops-and-calls.md#loops). Inside it, `loop.item.<column>` reads a column of the round's row with the column's type, such as `= loop.item.bytes > 1000`.

## Key = value

Add an output with `keyValue` and `keys`, for `.ini`, `.env` and `.properties` files and anything else written as `key=value` lines:

```yaml
outputs:
  - name: build
    keyValue: '{{params.out}}/build.properties'
    keys:
      - { name: version, type: string }
      - { name: buildNumber, type: integer, key: build.number }
```

Each key has a `name` and a `type`, and `key` when the file writes it differently, such as `build.number`. Blank lines and lines starting with `#` or `;` are skipped, one pair of quotes around a value comes off, and when a key appears twice, the last line wins. Keys the manifest does not declare are ignored. Later blocks get each key, such as `= steps.package.outputs.build.version`.

## Text from its console

Some programs only print their numbers. Add an output with `console`, listing the values and the text printed right before each one:

```yaml
outputs:
  - name: stats
    console:
      - { name: total, type: integer, after: 'Total:' }
      - { name: report, type: path, after: 'Report written to' }
```

When the tool prints `Total: 42`, `total` is `42`. Each value is the rest of the line after its text, without the spaces around it, taken from the last line that has the text. `after` is literal text, not a pattern.

Bildora reads the console as run history keeps it, after colors and other escape codes are gone and with secrets hidden. A value printed early in a very long output may have been cut from history, and is then not found.

A console result has no file, so it can only be read by its values: `= steps.measure.outputs.stats.total` works, and `= steps.measure.outputs.stats` alone is a problem.

## Types of columns, keys and console values

A column, a key and a console value hold one value each, so they take the types of JSON fields except `list`, and none can be secret for now. Booleans are `true` or `false` in any case, and numbers use a dot for decimals. An empty cell or value fails a column whose type is not text.

## Files and folders

A tool that creates a file or a folder can offer its path to later blocks:

```yaml
outputs:
  - { name: report, path: '{{params.out}}/report.pdf' }
  - { name: pages, path: '{{params.out}}/pages', pick: folder }
```

`path` is written as for JSON. With `pick: folder`, later blocks are offered it where a folder is asked for, such as the folder a For goes through.

The path of a result can use only parameters the form declares, and none that is secret: a run keeps no value for a secret, so the path would come out empty.

## What fails the block

The tool's exit code still decides whether it succeeded. When it exits with 0, its block also fails, with a message that says why, if:

- the file is not there;
- it is larger than 1 MiB;
- a JSON file is not valid JSON, or not one object;
- a CSV file has more than 10,000 rows, or lacks a declared column;
- a declared field, key or console text is missing;
- a value holds another type than declared.

A block that fails follows its failure policy, as any failed block does: it stops the automation, retries, or leads to its Error output.

## Keeping a parameter out of links

Every parameter is offered to later blocks, which can link to the value the tool ran with. To keep one out, such as a working folder nobody else should use, set `offer: false`, or untick **Offer to later blocks** in the editor:

```yaml
parameters:
  - { name: scratch, type: path, pick: folder, label: Scratch folder, offer: false }
```

The pick-whip leaves it out, and a link that already points to it becomes a problem, as a link to a secret does. A secret is never offered, so `offer: true` on a secret is a problem too.

## Older outputs

- `param: <parameter>` is the value the tool ran with for that parameter, such as the file it was told to write. It still works, but later blocks can link to the parameter itself, so the editor shows these results and lets you change them into a file, a folder or data, but adds no new ones. It cannot come from a parameter with `offer: false`.
- `path: <path>` without parameters is a fixed path, relative to the tool's folder, which may use path variables.

## Checking your manifest

The JSON Schema for manifests, `tool-manifest.schema.json`, describes every kind of output, so an editor that reads JSON Schema can check the manifest as you write it. Bildora checks the rest when it imports the tool, and the form editor checks it as you type, listing each problem at the top: names must be unique in each list, headings only go with a header, only text fields of a JSON file can be secret, and a path can only use parameters the form declares.
