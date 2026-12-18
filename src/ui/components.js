'use strict';

/**
 * Components V2 primitives and limit validation.
 *
 * Builders emit Discord's documented JSON shapes. validate() checks a whole
 * message against Discord's limits (40 components, 4,000 characters of text,
 * row sizes, id and label lengths) so a violation is caught with a precise
 * description before Discord answers with an opaque "Invalid Form Body".
 */
const { COLORS, LIMITS } = require('./tokens');

const FLAGS = Object.freeze({ EPHEMERAL: 1 << 6, IS_COMPONENTS_V2: 1 << 15 });
const TYPES = Object.freeze({
  ACTION_ROW: 1, BUTTON: 2, STRING_SELECT: 3, TEXT_INPUT: 4, USER_SELECT: 5, ROLE_SELECT: 6,
  MENTIONABLE_SELECT: 7, CHANNEL_SELECT: 8, SECTION: 9, TEXT_DISPLAY: 10, THUMBNAIL: 11,
  MEDIA_GALLERY: 12, FILE: 13, SEPARATOR: 14, CONTAINER: 17,
});
const V2_LAYOUT_TYPES = new Set([9, 10, 11, 12, 13, 14, 17]);
const SELECT_TYPES = new Set([3, 5, 6, 7, 8]);

function json(component) {
  return typeof component?.toJSON === 'function' ? component.toJSON() : component;
}

function encodable(component) {
  return { toJSON: () => component };
}

function textDisplay(content) {
  const value = String(content ?? '').trim();
  if (!value) throw new TypeError('Text display content cannot be empty.');
  if (value.length > LIMITS.textDisplay) throw new RangeError('A text display cannot exceed 4,000 characters.');
  return { type: TYPES.TEXT_DISPLAY, content: value };
}

function separator(spacing = 2, divider = true) {
  return { type: TYPES.SEPARATOR, divider: Boolean(divider), spacing: spacing === 1 ? 1 : 2 };
}

function checkId(id, what) {
  const value = String(id || '');
  if (!value || value.length > LIMITS.customId) throw new TypeError(`${what} custom id must contain 1–100 characters.`);
  return value;
}

function button(customId, label, style = 2, options = {}) {
  const id = checkId(customId, 'Button');
  const caption = String(label || '').trim();
  if (!caption || caption.length > LIMITS.buttonLabel) throw new TypeError('Button label must contain 1–80 characters.');
  if (![1, 2, 3, 4].includes(style)) throw new TypeError('Button style must be primary, secondary, success or danger.');
  return {
    type: TYPES.BUTTON,
    style,
    custom_id: id,
    label: caption,
    ...(options.disabled ? { disabled: true } : {}),
    ...(options.emoji ? { emoji: options.emoji } : {}),
  };
}

function linkButton(url, label, options = {}) {
  const target = String(url || '').trim();
  const caption = String(label || '').trim();
  if (!/^https:\/\//i.test(target) || target.length > 512) throw new TypeError('Link buttons require a valid HTTPS URL.');
  if (!caption || caption.length > LIMITS.buttonLabel) throw new TypeError('Button label must contain 1–80 characters.');
  return { type: TYPES.BUTTON, style: 5, label: caption, url: target, ...(options.emoji ? { emoji: options.emoji } : {}) };
}

function actionRow(...items) {
  const components = items.flat().filter(Boolean).map(json);
  if (components.length < 1 || components.length > LIMITS.rowButtons) {
    throw new RangeError('An action row must contain between one and five components.');
  }
  const selects = components.filter((item) => SELECT_TYPES.has(item?.type));
  if (selects.length && (selects.length !== 1 || components.length !== 1)) {
    throw new TypeError('A select menu must be the only component in its action row.');
  }
  return { type: TYPES.ACTION_ROW, components };
}

function selectBounds(config, max, what) {
  const minValues = Number.isInteger(config.minValues) ? config.minValues : 1;
  const maxValues = Number.isInteger(config.maxValues) ? config.maxValues : 1;
  if (minValues < 0 || maxValues < 1 || minValues > maxValues || maxValues > max) {
    throw new RangeError(`${what} min/max values are out of range.`);
  }
  return { min_values: minValues, max_values: maxValues };
}

function select(customId, placeholder, options, config = {}) {
  const id = checkId(customId, 'Select');
  const list = Array.isArray(options) ? options.slice(0, LIMITS.selectOptions) : [];
  if (!list.length) throw new RangeError('A string select menu needs at least one option.');
  return {
    type: TYPES.STRING_SELECT,
    custom_id: id,
    placeholder: String(placeholder || 'Choose an option').slice(0, LIMITS.selectPlaceholder),
    ...selectBounds(config, list.length, 'String select'),
    ...(config.disabled ? { disabled: true } : {}),
    options: list.map((item) => ({
      label: String(item.label ?? '').trim().slice(0, LIMITS.optionLabel) || 'Option',
      value: String(item.value ?? '').trim().slice(0, 100),
      ...(item.description ? { description: String(item.description).slice(0, 100) } : {}),
      ...(item.emoji ? { emoji: item.emoji } : {}),
      ...(item.default ? { default: true } : {}),
    })),
  };
}

const DEFAULT_VALUE_TYPE = { [TYPES.USER_SELECT]: 'user', [TYPES.ROLE_SELECT]: 'role', [TYPES.CHANNEL_SELECT]: 'channel' };

function entitySelect(type, what, fallback) {
  return (customId, placeholder, config = {}) => {
    const bounds = selectBounds(config, 25, what);
    const defaults = (Array.isArray(config.defaults) ? config.defaults : [])
      .map(String).filter((id) => /^\d{15,25}$/.test(id)).slice(0, bounds.max_values);
    return {
      type,
      custom_id: checkId(customId, what),
      placeholder: String(placeholder || fallback).slice(0, LIMITS.selectPlaceholder),
      ...bounds,
      ...(type === TYPES.CHANNEL_SELECT ? { channel_types: Array.isArray(config.channelTypes) ? config.channelTypes : [0, 5] } : {}),
      ...(defaults.length ? { default_values: defaults.map((id) => ({ id, type: DEFAULT_VALUE_TYPE[type] })) } : {}),
      ...(config.disabled ? { disabled: true } : {}),
    };
  };
}

const userSelect = entitySelect(TYPES.USER_SELECT, 'User select', 'Select a member');
const roleSelect = entitySelect(TYPES.ROLE_SELECT, 'Role select', 'Select a role');
const channelSelect = entitySelect(TYPES.CHANNEL_SELECT, 'Channel select', 'Select a channel');

function thumbnail(url, description = '') {
  if (!/^(https:\/\/|attachment:\/\/)/i.test(String(url || ''))) return null;
  return { type: TYPES.THUMBNAIL, media: { url: String(url) }, ...(description ? { description: String(description).slice(0, 1024) } : {}) };
}

function mediaGallery(url) {
  const source = String(url || '');
  if (!/^(https:\/\/|attachment:\/\/)/i.test(source)) return null;
  return { type: TYPES.MEDIA_GALLERY, items: [{ media: { url: source } }] };
}

function section(header, accessory) {
  const content = (Array.isArray(header) ? header : [header]).map(json);
  if (content.length < 1 || content.length > 3 || content.some((entry) => entry?.type !== TYPES.TEXT_DISPLAY)) {
    throw new TypeError('A section requires one to three text display children.');
  }
  const extra = json(accessory);
  if (!extra || ![TYPES.BUTTON, TYPES.THUMBNAIL].includes(extra.type)) {
    throw new TypeError('A section accessory must be a button or thumbnail.');
  }
  return { type: TYPES.SECTION, components: content, accessory: extra };
}

function attachedFile(name) {
  if (!/^[\w.-]{1,100}$/.test(name)) throw new TypeError('Use a safe filename for a Discord attachment.');
  return encodable({ type: TYPES.FILE, file: { url: `attachment://${name}` } });
}

function container(children, accentColor = COLORS.bone) {
  const components = children.flat().filter(Boolean).map(json);
  if (!components.length || components.length > LIMITS.containerChildren) {
    throw new RangeError('A container must have between one and ten child components.');
  }
  return encodable({
    type: TYPES.CONTAINER,
    accent_color: Math.max(0, Math.min(0xffffff, Number(accentColor) || COLORS.bone)),
    components,
  });
}

function message(components, options = {}) {
  const list = (Array.isArray(components) ? components : [components]).filter(Boolean);
  if (!list.length) throw new RangeError('A Components V2 message needs at least one component.');
  return {
    flags: FLAGS.IS_COMPONENTS_V2 | (options.ephemeral ? FLAGS.EPHEMERAL : 0),
    components: list.map((component) => (typeof component?.toJSON === 'function' ? component : encodable(component))),
    ...(Array.isArray(options.files) && options.files.length ? { files: options.files } : {}),
    allowedMentions: options.allowedMentions || { parse: [] },
  };
}

function update(components, options = {}) {
  const list = (Array.isArray(components) ? components : [components]).filter(Boolean);
  if (!list.length) throw new RangeError('A Components V2 update needs at least one component.');
  return {
    components: list.map((component) => (typeof component?.toJSON === 'function' ? component : encodable(component))),
    ...(Array.isArray(options.files) && options.files.length ? { files: options.files } : {}),
    allowedMentions: options.allowedMentions || { parse: [] },
  };
}

function rowsOfButtons(buttons, perRow = 4) {
  const rows = [];
  for (let index = 0; index < buttons.length; index += perRow) rows.push(actionRow(buttons.slice(index, index + perRow)));
  return rows;
}

/* ------------------------------------------------------------ validation */

function walk(list, visit, depth = 0) {
  for (const raw of list || []) {
    const component = json(raw);
    if (!component || typeof component !== 'object') continue;
    visit(component, depth);
    if (Array.isArray(component.components)) walk(component.components, visit, depth + 1);
    if (component.accessory) walk([component.accessory], visit, depth + 1);
  }
}

function countComponents(list) {
  let count = 0;
  walk(list, () => { count += 1; });
  return count;
}

function textLength(list) {
  let total = 0;
  walk(list, (component) => {
    if (component.type === TYPES.TEXT_DISPLAY) total += String(component.content || '').length;
  });
  return total;
}

function isV2Layout(list) {
  return (list || []).some((raw) => V2_LAYOUT_TYPES.has(json(raw)?.type));
}

/** Problems with a Components V2 payload, as readable strings (empty = valid). */
function validate(payload) {
  const problems = [];
  const list = payload?.components || [];
  if (!list.length) problems.push('message has no components');
  const total = countComponents(list);
  if (total > LIMITS.componentsPerMessage) problems.push(`${total} components (limit ${LIMITS.componentsPerMessage})`);
  const text = textLength(list);
  if (text > LIMITS.textPerMessage) problems.push(`${text} characters of text (limit ${LIMITS.textPerMessage})`);
  walk(list, (component, depth) => {
    if (component.type === TYPES.ACTION_ROW) {
      const items = component.components || [];
      if (!items.length || items.length > LIMITS.rowButtons) problems.push(`action row with ${items.length} components`);
      if (items.some((item) => SELECT_TYPES.has(item.type)) && items.length !== 1) problems.push('select menu shares an action row');
    }
    if (component.type === TYPES.CONTAINER) {
      if (depth > 0) problems.push('container nested inside another component');
      const children = component.components || [];
      if (!children.length || children.length > LIMITS.containerChildren) problems.push(`container with ${children.length} children`);
    }
    if (component.custom_id !== undefined && (!component.custom_id || String(component.custom_id).length > LIMITS.customId)) {
      problems.push(`custom id "${String(component.custom_id).slice(0, 40)}" is empty or too long`);
    }
    if (component.type === TYPES.BUTTON && component.label !== undefined && String(component.label).length > LIMITS.buttonLabel) {
      problems.push(`button label "${String(component.label).slice(0, 40)}…" exceeds 80 characters`);
    }
    if (component.type === TYPES.TEXT_DISPLAY && !String(component.content || '').trim()) problems.push('empty text display');
    if (component.type === TYPES.STRING_SELECT && (!component.options?.length || component.options.length > LIMITS.selectOptions)) {
      problems.push(`select with ${component.options?.length || 0} options`);
    }
  });
  return problems;
}

function assertValid(payload, label = 'message') {
  const problems = validate(payload);
  if (problems.length) {
    const error = new RangeError(`Rendered ${label} exceeds Discord limits: ${problems.join('; ')}`);
    error.code = 'RENDER_LIMIT';
    error.problems = problems;
    throw error;
  }
  return payload;
}

module.exports = {
  FLAGS,
  TYPES,
  COLORS,
  V2_LAYOUT_TYPES,
  json,
  encodable,
  textDisplay,
  separator,
  button,
  linkButton,
  actionRow,
  select,
  userSelect,
  roleSelect,
  channelSelect,
  thumbnail,
  mediaGallery,
  section,
  attachedFile,
  container,
  message,
  update,
  rowsOfButtons,
  walk,
  countComponents,
  textLength,
  isV2Layout,
  validate,
  assertValid,
};
