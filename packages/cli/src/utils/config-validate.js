import fs from 'fs';
import Ajv from 'ajv';
import pc from 'picocolors';
import { resolveConfigSchemaPath, stripSchemaKey } from './config-paths.js';

let cachedValidate = null;

/**
 * Load and compile the ShellUIConfig JSON Schema (cached).
 * @returns {import('ajv').ValidateFunction}
 */
export function getConfigValidator() {
  if (cachedValidate) return cachedValidate;
  const schemaPath = resolveConfigSchemaPath();
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  const ajv = new Ajv({
    allErrors: true,
    strict: false,
    allowUnionTypes: true,
  });
  cachedValidate = ajv.compile(schema);
  return cachedValidate;
}

/** The `NavigationItem.path` pattern in the schema. It refuses `app` and `app/...`. */
const APP_SEGMENT_PATTERN = '^(?!/*[Aa][Pp][Pp](/|$))';

/** @param {unknown} node @param {string[]} keys */
function valueAt(node, keys) {
  return keys.reduce(
    (value, key) => (value && typeof value === 'object' ? value[key] : undefined),
    node,
  );
}

/**
 * Say what is wrong with a navigation path that starts with `app`, which the shell keeps for
 * installed apps, and what to rename it to.
 * @param {import('ajv').ErrorObject} err
 * @param {unknown} data
 */
function reservedAppPathMessage(err, data) {
  const keys = err.instancePath
    .split('/')
    .slice(1)
    .map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~'));
  const path = String(valueAt(data, keys) ?? '');
  const label = valueAt(data, keys.slice(0, -1))?.label;
  const rest = path
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .slice(1)
    .join('/');
  const slug = String(label ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const suggestion = rest || (slug && slug !== 'app' ? slug : 'my-app');
  const item = label ? ` (${label})` : '';
  return (
    `${err.instancePath.replace(/\/path$/, '')}${item}: the path "${path}" uses "app", ` +
    `which the shell reserves for apps installed from the marketplace. Rename it, for example to "${suggestion}".`
  );
}

/**
 * Format Ajv errors into actionable messages. Pass the validated data to name a reserved path.
 * @param {import('ajv').ErrorObject[] | null | undefined} errors
 * @param {unknown} [data]
 * @returns {string[]}
 */
export function formatConfigValidationErrors(errors, data) {
  if (!errors?.length) return ['Unknown validation error'];
  const reserved = errors.filter(
    (err) => err.keyword === 'pattern' && err.params?.pattern === APP_SEGMENT_PATTERN,
  );
  // An item that fails only on its path also fails each branch of the `anyOf`. Those lines on the
  // item and its parents say nothing useful, so they are left out.
  const noisy = (err) =>
    ['required', 'additionalProperties', 'anyOf'].includes(err.keyword) &&
    reserved.some((hit) => `${hit.instancePath}/`.startsWith(`${err.instancePath}/`));
  return errors
    .filter((err) => !noisy(err))
    .map((err) => {
      if (reserved.includes(err)) return reservedAppPathMessage(err, data);
      const path = err.instancePath || '/';
      const msg = err.message || 'is invalid';
      if (err.params?.additionalProperty) {
        return `${path}: must NOT have additional property '${err.params.additionalProperty}'`;
      }
      if (err.params?.allowedValues) {
        return `${path} ${msg}: ${err.params.allowedValues.join(', ')}`;
      }
      return `${path} ${msg}`;
    });
}

/**
 * Validate a config object against the JSON Schema.
 * Throws with a clear multi-line message on failure.
 * @param {unknown} config
 * @param {{ source?: string }} [options]
 */
export function validateConfig(config, options = {}) {
  const validate = getConfigValidator();
  const toValidate = stripSchemaKey(
    config && typeof config === 'object' && !Array.isArray(config)
      ? /** @type {Record<string, unknown>} */ (config)
      : {},
  );

  const valid = validate(toValidate);
  if (valid) return toValidate;

  const lines = formatConfigValidationErrors(validate.errors, toValidate);
  const source = options.source ? ` (${options.source})` : '';
  const message =
    `Invalid Shellui configuration${source}:\n` +
    lines.map((line) => `  - ${line}`).join('\n') +
    `\nFix the configuration or run ${pc.bold('shellui config migrate')} / check the schema at @shellui/core/schemas/shellui.config.schema.json.`;

  const err = new Error(message);
  err.code = 'CONFIG_VALIDATION';
  err.validationErrors = lines;
  throw err;
}
