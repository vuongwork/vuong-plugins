import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { checkSchema, loadSchema } from '../core/schema-check.mjs';

const ok = (s, d) => assert.deepEqual(checkSchema(s, d), []);
const bad = (s, d, re) => {
  const e = checkSchema(s, d);
  assert.ok(e.length > 0, 'expected errors');
  if (re) assert.match(e.join('\n'), re);
  return e;
};

test('type', () => {
  ok({ type: 'string' }, 'a');
  bad({ type: 'string' }, 1, /string/);
  ok({ type: 'integer' }, 3);
  bad({ type: 'integer' }, 3.5);
  ok({ type: ['string', 'null'] }, null);
  bad({ type: ['string', 'null'] }, 2);
  ok({ type: 'array' }, []);
  bad({ type: 'object' }, []);
  bad({ type: 'object' }, null);
  ok({ type: 'boolean' }, false);
  ok({ type: 'number' }, 1.5);
});

test('properties and required', () => {
  const s = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] };
  ok(s, { a: 'x' });
  ok({ properties: { a: { type: 'string' } } }, {});
  const e = bad(s, {}, /a/);
  assert.match(e[0], /^\$/);
  bad(s, { a: 1 }, /\$\.a/);
});

test('items', () => {
  const s = { type: 'array', items: { type: 'integer' } };
  ok(s, [1, 2]);
  bad(s, [1, 'x'], /\$\[1\]/);
});

test('enum and const', () => {
  ok({ enum: ['a', 'b'] }, 'a');
  bad({ enum: ['a', 'b'] }, 'c', /enum/);
  ok({ const: 1 }, 1);
  bad({ const: 1 }, 2, /const/);
});

test('pattern', () => {
  const s = { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9-]*$' };
  ok(s, 'ABC1002-IN-01');
  bad(s, '1abc', /pattern/);
  ok({ pattern: 'x' }, 5); // only applies to strings
});

test('additionalProperties false', () => {
  const s = { properties: { a: {} }, additionalProperties: false };
  ok(s, { a: 1 });
  bad(s, { a: 1, b: 2 }, /\$\.b/);
  ok({ properties: { a: {} } }, { a: 1, b: 2 });
});

test('$ref to $defs', () => {
  const s = { $defs: { id: { type: 'string', pattern: '^[A-Z]+$' } }, type: 'array', items: { $ref: '#/$defs/id' } };
  ok(s, ['AB']);
  bad(s, ['ab'], /\$\[0\]/);
  assert.throws(() => checkSchema({ $ref: '#/$defs/nope' }, 1), /\$ref/);
});

test('oneOf', () => {
  const s = { oneOf: [{ type: 'string' }, { type: 'integer' }] };
  ok(s, 'a');
  ok(s, 2);
  bad(s, true, /oneOf/);
  bad({ oneOf: [{ type: 'integer' }, { minimum: 0 }] }, 1, /oneOf/); // matches two
});

test('if/then (and else)', () => {
  const s = { if: { properties: { k: { const: 'a' } }, required: ['k'] }, then: { required: ['x'] }, else: { required: ['y'] } };
  ok(s, { k: 'a', x: 1 });
  bad(s, { k: 'a' }, /x/);
  ok(s, { k: 'b', y: 1 });
  bad(s, { k: 'b' }, /y/);
});

test('minimum, minLength, minItems', () => {
  bad({ minimum: 1 }, 0);
  ok({ minimum: 1 }, 1);
  bad({ minLength: 1 }, '');
  bad({ minItems: 1 }, []);
});

test('inherited Object.prototype keys do not count', () => {
  bad({ type: 'object', additionalProperties: false, properties: { a: {} } }, JSON.parse('{"constructor":1,"toString":2}'), /constructor/);
  bad({ type: 'object', required: ['toString'] }, {}, /toString/);
  ok({ type: 'object', required: ['toString'] }, { toString: 1 });
  ok({ properties: { constructor: { type: 'string' } } }, {});
});

test('unsupported keywords throw', () => {
  assert.throws(() => checkSchema({ minProperties: 1 }, {}), /unsupported schema keyword/);
  assert.throws(() => checkSchema({ properties: { a: { format: 'date' } } }, { a: 'x' }), /format/);
  assert.throws(() => checkSchema({ additionalProperties: { type: 'string' } }, {}), /additionalProperties/);
  assert.throws(() => checkSchema({ additionalProperties: true }, {}), /additionalProperties/);
  for (const n of ['design-data', 'spec-data']) assert.deepEqual(checkSchema(loadSchema(n), {}).length > 0, true); // both schemas use only supported keywords
});

test('loadSchema', () => {
  assert.equal(loadSchema('design-data').$id.includes('design-data'), true);
  assert.equal(loadSchema('spec-data', 1).properties.schemaVersion.const, 1);
  assert.throws(() => loadSchema('nope', 1));
  assert.throws(() => loadSchema('design-data', 9));
});

test('plugin copy of schemas is byte-identical to the repo-root schemas', () => {
  const root = new URL('../../../schemas/', import.meta.url);
  const copy = new URL('../schemas/', import.meta.url);
  const names = readdirSync(root).filter((f) => f.endsWith('.json'));
  assert.deepEqual(readdirSync(copy).filter((f) => f.endsWith('.json')), names);
  assert.ok(names.length >= 2);
  for (const n of names) assert.ok(readFileSync(new URL(n, root)).equals(readFileSync(new URL(n, copy))), n);
});

// ---- design-data ----
const box = { x: 0, y: 0, w: 100, h: 20 };
const node = (id, extra = {}) => ({ id, kind: 'text', status: 'official', parent: 'ABC1002-IN', name: 'title', figma: '12:34', box, cmp: null, tokens: { color: ['text/primary'], text: ['body'], spacing: [] }, optional: false, origin: 'html', ...extra });
const design = () => ({
  schemaVersion: 1, project: 'demo', generatedAt: '2026-11-30T00:00:00Z',
  screens: [
    {
      code: 'ABC1002', name: 'Login', source: 'build', image: 'shots/ABC1002.png',
      sections: [{ code: 'IN', name: 'header', root: 'ABC1002-IN' }],
      nodes: [node('ABC1002-IN-01'), node('ABC1002-IN-02', { loop: 'ABC1002-IN-L01', inCopy: '2', cmp: { id: 'C-btn', node: 'C-btn-02' } })],
      loops: [{ tpl: 'ABC1002-IN-L01', parentLoop: null, level: 1, copies: [{ i: '1', figma: '12:40', box }, { i: '2', figma: null }] }],
    },
    {
      code: 'XYZ01', name: 'List', source: 'scan', images: ['shots/XYZ01-IN.png'],
      sections: [{ code: 'IN', name: 'body', root: 'XYZ01-IN' }],
      nodes: [{ id: 'XYZ01-IN-01', kind: 'frame', status: 'official', parent: 'XYZ01-IN', name: 'x', figma: '1:2', box }],
      loops: [],
    },
  ],
  components: [{ id: 'C-btn', key: 'button', nodes: [{ id: 'C-btn-02', name: 'label' }] }],
});

test('design-data: valid sample (build + scan without tokens)', () => {
  ok(loadSchema('design-data'), design());
  const d = design();
  d.ds = { file: 'ds/ABC.json', hash: 'abc' };
  d.components[0].figma = '5:6';
  d.screens[0].size = { w: 900, h: 1200 };
  Object.assign(d.screens[0].nodes[0], { text: 'Hello', copies: [{ i: '1', figma: '1:1' }, { i: '2', figma: null }] });
  d.screens[0].nodes.push(node('ABC1002', { kind: 'screen', parent: null }));
  ok(loadSchema('design-data'), d);
  d.screens[0].size = { w: 900 };
  bad(loadSchema('design-data'), d, /size/);
});
test('design-data: missing schemaVersion / wrong version', () => {
  const d = design(); delete d.schemaVersion;
  bad(loadSchema('design-data'), d, /schemaVersion/);
  const d2 = design(); d2.schemaVersion = 2;
  bad(loadSchema('design-data'), d2, /schemaVersion/);
});
test('design-data: build screen needs tokens and cmp, scan does not', () => {
  const d = design(); delete d.screens[0].nodes[0].tokens;
  bad(loadSchema('design-data'), d, /tokens/);
  const d2 = design(); delete d2.screens[0].nodes[0].cmp;
  bad(loadSchema('design-data'), d2, /cmp/);
});
test('design-data: bad IDs, status, source, unknown field', () => {
  const s = loadSchema('design-data');
  const d = design(); d.screens[0].nodes[0].id = '1ABC-IN-01';
  bad(s, d, /id/);
  const d2 = design(); d2.screens[0].nodes[0].parent = 'bad id';
  bad(s, d2, /parent/);
  const d3 = design(); d3.screens[0].nodes[0].status = 'proposed';
  bad(s, d3, /status/);
  const d4 = design(); d4.screens[0].source = 'hand';
  bad(s, d4, /source/);
  const d5 = design(); d5.screens[0].nodes[0].extra = 1;
  bad(s, d5, /extra/);
  const d6 = design(); d6.components[0].id = 'btn';
  bad(s, d6, /components/);
  const d7 = design(); d7.screens[0].loops[0].tpl = 'x y';
  bad(s, d7, /tpl/);
});

// ---- spec-data ----
test('spec-data: valid sample and rejections', () => {
  const s = loadSchema('spec-data');
  const d = {
    schemaVersion: 1, project: 'demo',
    screens: [{ code: 'ABC1002', name: 'Login', sections: [{ code: 'IN', name: 'header', items: [
      { no: 1, name: 'User name', type: 'TextBox', id: 'ABC1002-IN-01', messageId: null },
      { no: 2, name: 'Submit', type: 'Button', id: null, messageId: 'MSG-001' },
    ] }] }],
  };
  ok(s, d);
  const dm = JSON.parse(JSON.stringify(d)); dm.screens[0].sections[0].items[1].messageId = 'E.001';
  ok(s, dm);
  dm.screens[0].sections[0].items[1].messageId = '';
  bad(s, dm, /messageId/);
  const d1 = JSON.parse(JSON.stringify(d)); delete d1.schemaVersion;
  bad(s, d1, /schemaVersion/);
  const d2 = JSON.parse(JSON.stringify(d)); d2.screens[0].sections[0].items[0].id = '01 x';
  bad(s, d2, /id/);
  const d3 = JSON.parse(JSON.stringify(d)); delete d3.screens[0].sections[0].items[0].type;
  bad(s, d3, /type/);
});
