import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { decodeEntities, parseXml } from '../../src/ingest/xml.ts';

describe('parseXml', () => {
  test('reads elements, both quote styles, self-closing tags and nesting', () => {
    const root = parseXml(`<?xml version="1.0"?><a x="1" y='two'><b/><c z="3">hi</c></a>`);
    assert.equal(root.name, 'a');
    assert.deepEqual(root.attrs, { x: '1', y: 'two' });
    assert.deepEqual(root.children.map((c) => c.name), ['b', 'c']);
    assert.equal(root.children[1]?.text, 'hi');
  });

  test('decodes entities in text and attributes, and keeps CDATA verbatim', () => {
    const root = parseXml('<a msg="a &lt; b &amp;&#10;c">x &gt; y<![CDATA[<not> & a tag]]></a>');
    assert.equal(root.attrs['msg'], 'a < b &\nc');
    assert.equal(root.text, 'x > y<not> & a tag');
  });

  test('ignores comments and a doctype', () => {
    const root = parseXml('<!DOCTYPE x><!-- note --><a><!-- <b/> --></a>');
    assert.equal(root.children.length, 0);
  });

  test('accepts ">" inside a quoted attribute', () => {
    assert.equal(parseXml('<a cond="x > 1"/>').attrs['cond'], 'x > 1');
  });

  test('rejects malformed documents', () => {
    assert.throws(() => parseXml('<a><b></a>'), /unexpected closing tag/);
    assert.throws(() => parseXml('<a>'), /unclosed tag/);
    assert.throws(() => parseXml('<a><![CDATA[x</a>'), /CDATA/);
    assert.throws(() => parseXml('   '), /no root element/);
  });
});

test('decodeEntities leaves unknown entities alone', () => {
  assert.equal(decodeEntities('&nbsp;&#x41;&#66;'), '&nbsp;AB');
});
