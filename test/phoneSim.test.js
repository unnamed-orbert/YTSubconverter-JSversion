import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Line, Section } from '../src/model.js';
import { Color } from '../src/util/color.js';
import { OffsetType, RubyPart } from '../src/enums.js';
import { phoneLines, PhoneMode } from '../web/phoneSim.js';

function line(fore, { back = Color.fromArgb(0, 255, 0, 0), scale = 1.5 } = {}) {
  const s = new Section('Texto');
  s.foreColor = fore;
  s.backColor = back;
  s.scale = scale;
  s.offset = OffsetType.Superscript;
  s.rubyPart = RubyPart.Base;
  const l = new Line(0, 1000);
  l.sections.push(s);
  return l;
}

test('desligado: as mesmas linhas', () => {
  const lines = [line(Color.fromArgb(128, 255, 255, 255))];
  assert.equal(phoneLines(lines, PhoneMode.Off), lines);
});

test('celular: fundo preto opaco, sem ruby/sobrescrito; original não muda', () => {
  const original = line(Color.fromArgb(128, 255, 255, 255));
  for (const mode of [PhoneMode.Android, PhoneMode.Ios]) {
    const [s] = phoneLines([original], mode)[0].sections;
    assert.equal(s.backColor.toArgb() >>> 0, 0xff000000);
    assert.equal(s.offset, OffsetType.Regular);
    assert.equal(s.rubyPart, RubyPart.None);
  }
  assert.equal(original.sections[0].backColor.a, 0);
});

test('Android ignora a transparência e o tamanho; iOS não', () => {
  const original = line(Color.fromArgb(128, 255, 255, 255));
  const [a] = phoneLines([original], PhoneMode.Android)[0].sections;
  assert.equal(a.foreColor.a, 255);
  assert.equal(a.scale, 1);
  const [i] = phoneLines([original], PhoneMode.Ios)[0].sections;
  assert.equal(i.foreColor.a, 128);
  assert.equal(i.scale, 1.5);
});

test('Android: texto escuro aparece claro (cópia clara do conversor); iOS fica escuro', () => {
  const dark = line(Color.fromArgb(254, 20, 20, 20));
  const [a] = phoneLines([dark], PhoneMode.Android)[0].sections;
  assert.ok(a.foreColor.r > 100, `r ${a.foreColor.r}`);
  const [i] = phoneLines([dark], PhoneMode.Ios)[0].sections;
  assert.equal(i.foreColor.r, 20);
});
