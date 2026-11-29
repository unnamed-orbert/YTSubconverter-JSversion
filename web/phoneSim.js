// "Testar como usuário de smartphone" (experimental): o preview desenha as legendas com as limitações dos apps de
// celular que o README do YTSubConverter original documenta (seções "ASS feature support" e "Limitations"):
// - "The mobile apps don't support background customization; they show a black rectangle no matter what color or
//   transparency you specify." -> fundo sempre preto opaco (o wfo/bo do .ytt não vale).
// - "the Android app ignores transparency" -> no Android o fo não vale: texto transparente aparece opaco. O texto
//   escuro, que o conversor acompanha de uma cópia clara invisível, aparece claro (a cópia fica por cima).
//   No iOS "the app doesn't show the invisible subtitle, leaving only unreadable black-on-black text".
// - Tamanho: "the Android app always uses the same size no matter what you specify" -> sz ignorado no Android.
// - \ytruby: "mobile apps will display これは漢(かん)字(じ)です instead" -> ruby vira texto com parênteses.
// - \ytsub, \ytsup, \ytvert, \ytpack: "only works on PC" -> texto normal, horizontal.
// O README não diz nada de sombra/contorno nem de posição no celular, então isso fica como está.

import { OffsetType, RubyPart, VerticalTextType } from '../src/enums.js';
import { brighten, Color, isDark } from '../src/util/color.js';

export const PhoneMode = { Off: '', Android: 'android', Ios: 'ios' };

const BLACK = Color.fromArgb(255, 0, 0, 0);

/**
 * Linhas como o app de celular desenha (cópias; as originais não mudam). A ordem e a quantidade são as mesmas.
 * @param {import('../src/model.js').Line[]} lines
 * @param {string} mode PhoneMode
 */
export function phoneLines(lines, mode) {
  if (!mode) return lines;
  const android = mode === PhoneMode.Android;
  return lines.map((line) => {
    const copy = line.clone();
    copy.verticalTextType = VerticalTextType.None;
    // Escuro com a cópia clara (o leitor marca androidDarkTextHackAllowed = false quando ela não existe)
    const brightCopy = android && line.androidDarkTextHackAllowed;
    for (const s of copy.sections) {
      s.backColor = BLACK;
      if (android) {
        if (brightCopy && s.foreColor.a > 0 && isDark(s.foreColor)) s.foreColor = brighten(s.foreColor);
        s.foreColor = Color.fromArgb(255, s.foreColor.r, s.foreColor.g, s.foreColor.b);
        s.scale = 1;
      }
      s.offset = OffsetType.Regular;
      s.rubyPart = RubyPart.None;
    }
    return copy;
  });
}
