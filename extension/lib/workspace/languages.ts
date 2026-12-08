// Language table and script-based detection ported from the desktop app
// (crates/core/data/languages.json and src/lang.rs). It is separate from the
// five page-translation targets in lib/settings/schema.ts: the workspace offers
// the desktop language set.

export interface WorkspaceLanguage {
  code: string;
  name: string;
  nameZh: string;
}

export const WORKSPACE_LANGUAGES: readonly WorkspaceLanguage[] = [
  { code: 'zh', name: 'Chinese (Simplified)', nameZh: '中文（简体）' },
  { code: 'zh-Hant', name: 'Chinese (Traditional)', nameZh: '中文（繁体）' },
  { code: 'en', name: 'English', nameZh: '英语' },
  { code: 'ja', name: 'Japanese', nameZh: '日语' },
  { code: 'ko', name: 'Korean', nameZh: '韩语' },
  { code: 'fr', name: 'French', nameZh: '法语' },
  { code: 'de', name: 'German', nameZh: '德语' },
  { code: 'es', name: 'Spanish', nameZh: '西班牙语' },
  { code: 'ru', name: 'Russian', nameZh: '俄语' },
  { code: 'pt', name: 'Portuguese', nameZh: '葡萄牙语' },
  { code: 'it', name: 'Italian', nameZh: '意大利语' },
  { code: 'ar', name: 'Arabic', nameZh: '阿拉伯语' },
  { code: 'th', name: 'Thai', nameZh: '泰语' },
  { code: 'vi', name: 'Vietnamese', nameZh: '越南语' },
  { code: 'id', name: 'Indonesian', nameZh: '印尼语' },
  { code: 'ms', name: 'Malay', nameZh: '马来语' },
  { code: 'tr', name: 'Turkish', nameZh: '土耳其语' },
  { code: 'pl', name: 'Polish', nameZh: '波兰语' },
  { code: 'nl', name: 'Dutch', nameZh: '荷兰语' },
  { code: 'cs', name: 'Czech', nameZh: '捷克语' },
  { code: 'uk', name: 'Ukrainian', nameZh: '乌克兰语' },
  { code: 'hi', name: 'Hindi', nameZh: '印地语' },
  { code: 'bn', name: 'Bengali', nameZh: '孟加拉语' },
  { code: 'ta', name: 'Tamil', nameZh: '泰米尔语' },
  { code: 'te', name: 'Telugu', nameZh: '泰卢固语' },
  { code: 'mr', name: 'Marathi', nameZh: '马拉地语' },
  { code: 'gu', name: 'Gujarati', nameZh: '古吉拉特语' },
  { code: 'ur', name: 'Urdu', nameZh: '乌尔都语' },
  { code: 'fa', name: 'Persian', nameZh: '波斯语' },
  { code: 'he', name: 'Hebrew', nameZh: '希伯来语' },
  { code: 'tl', name: 'Filipino', nameZh: '菲律宾语' },
  { code: 'km', name: 'Khmer', nameZh: '高棉语' },
  { code: 'my', name: 'Burmese', nameZh: '缅甸语' },
  { code: 'yue', name: 'Cantonese', nameZh: '粤语' },
  { code: 'bo', name: 'Tibetan', nameZh: '藏语' },
  { code: 'kk', name: 'Kazakh', nameZh: '哈萨克语' },
  { code: 'mn', name: 'Mongolian', nameZh: '蒙古语' },
  { code: 'ug', name: 'Uyghur', nameZh: '维吾尔语' },
];

export function isLanguageCode(code: string): boolean {
  return WORKSPACE_LANGUAGES.some((language) => language.code === code);
}

/** Display name; unknown codes are shown as is. */
export function languageName(code: string, zh: boolean): string {
  const language = WORKSPACE_LANGUAGES.find((item) => item.code === code);
  if (!language) return code;
  return zh ? language.nameZh : language.name;
}

/** A tag that fits a table cell: one character in Chinese, the upper-case code otherwise. */
export function shortLanguageName(code: string, zh: boolean): string {
  if (zh) return code === 'zh-Hant' ? '繁' : [...languageName(code, true)][0] ?? code;
  return code === 'zh-Hant' ? 'ZH-T' : code.toUpperCase();
}

/** Name used inside prompts; the Chinese variants are written the way the model was tuned on. */
export function promptLanguageName(code: string, zh: boolean): string {
  if (code === 'zh') return zh ? '中文' : 'Chinese';
  if (code === 'zh-Hant') return zh ? '繁体中文' : 'Traditional Chinese';
  return languageName(code, zh);
}

export function isChineseCode(code: string): boolean {
  return code === 'zh' || code === 'zh-Hant' || code === 'yue';
}

/** Scripts unambiguous enough to trust script-based detection. */
export function isNonLatin(code: string): boolean {
  return ['zh', 'zh-Hant', 'yue', 'ja', 'ko', 'ru', 'ar', 'th', 'hi', 'el', 'he', 'uk', 'fa', 'ur', 'kk'].includes(code);
}

const TRADITIONAL = new Set('們來個這時實過發會學國車長說對給與關麼應當後從電開間點樣經現無問見話謝讀認為處還邊裡麗體幾書買賣東門馬魚鳥龍愛氣萬歲歷終風飛飯貓錢鐵響頭題願顏鬆開愛臺灣區');
const SIMPLIFIED = new Set('们来个这时实过发会学国车长说对给与关么应当后从电开间点样经现无问见话谢读认为处还边里丽体几书买卖东门马鱼鸟龙爱气万岁历终风飞饭猫钱铁响头题愿颜松台湾区');

const STOP_WORDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['en', ['the', 'and', 'is', 'are', 'of', 'to', 'in', 'that', 'it', 'you', 'for', 'with', 'this', 'was', 'have']],
  ['de', ['der', 'die', 'das', 'und', 'ist', 'nicht', 'ein', 'eine', 'ich', 'mit', 'zu', 'den', 'auf', 'für']],
  ['fr', ['le', 'la', 'les', 'des', 'est', 'et', 'une', 'un', 'je', 'vous', 'nous', 'pour', 'dans', 'que', 'pas', 'bonjour']],
  ['es', ['el', 'la', 'los', 'las', 'que', 'y', 'de', 'una', 'es', 'por', 'con', 'para', 'hola', 'está', 'pero']],
  ['pt', ['o', 'os', 'as', 'que', 'e', 'do', 'da', 'não', 'uma', 'é', 'com', 'para', 'você', 'olá', 'obrigado']],
  ['it', ['il', 'di', 'che', 'è', 'per', 'una', 'non', 'sono', 'con', 'ciao', 'gli', 'della', 'questo']],
  ['nl', ['de', 'het', 'een', 'van', 'en', 'is', 'niet', 'ik', 'je', 'dat', 'met', 'zijn', 'voor']],
  ['tr', ['ve', 'bir', 'bu', 'için', 'ile', 'değil', 'merhaba', 'çok', 'ben', 'sen']],
  ['id', ['yang', 'dan', 'di', 'ini', 'itu', 'dengan', 'untuk', 'tidak', 'saya', 'anda', 'dari', 'halo']],
  ['pl', ['nie', 'jest', 'się', 'to', 'na', 'że', 'jak', 'ale', 'czy', 'dzień', 'dobry']],
  ['cs', ['je', 'se', 'na', 'že', 'to', 'jsem', 'ale', 'jako', 'nebo', 'dobrý']],
  ['vi', ['và', 'của', 'là', 'không', 'một', 'những', 'các', 'tôi', 'bạn', 'xin', 'chào']],
];

const CHARACTER_HINTS: ReadonlyArray<readonly [string, RegExp]> = [
  ['de', /[äöüß]/giu], ['fr', /[àâçèéêëîïôùûœ]/giu], ['es', /[ñ¿¡áéíóú]/giu], ['pt', /[ãõçâêô]/giu],
  ['it', /[àèéìòù]/giu], ['tr', /[ğışİ]/giu], ['pl', /[ąćęłńśźż]/giu], ['cs', /[ěščřžůď]/giu],
  ['vi', /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữự]/giu],
];

function inRange(code: number, ranges: ReadonlyArray<readonly [number, number]>): boolean {
  return ranges.some(([low, high]) => code >= low && code <= high);
}

/** Best guess of the language of `text`; falls back to English. */
export function detectLang(text: string): string {
  const sample = text.slice(0, 3000);
  let han = 0, kana = 0, hangul = 0, cyrillic = 0, arabic = 0, thai = 0, devanagari = 0, greek = 0, hebrew = 0, latin = 0;
  let traditional = 0, simplified = 0;
  for (const char of sample) {
    const code = char.codePointAt(0)!;
    if (inRange(code, [[0x4e00, 0x9fff], [0x3400, 0x4dbf]])) {
      han++;
      if (TRADITIONAL.has(char)) traditional++;
      else if (SIMPLIFIED.has(char)) simplified++;
    } else if (inRange(code, [[0x3040, 0x30ff], [0x31f0, 0x31ff]])) kana++;
    else if (inRange(code, [[0xac00, 0xd7af], [0x1100, 0x11ff], [0x3130, 0x318f]])) hangul++;
    else if (inRange(code, [[0x0400, 0x04ff]])) cyrillic++;
    else if (inRange(code, [[0x0600, 0x06ff], [0x0750, 0x077f]])) arabic++;
    else if (inRange(code, [[0x0e00, 0x0e7f]])) thai++;
    else if (inRange(code, [[0x0900, 0x097f]])) devanagari++;
    else if (inRange(code, [[0x0370, 0x03ff]])) greek++;
    else if (inRange(code, [[0x0590, 0x05ff]])) hebrew++;
    else if (inRange(code, [[0x41, 0x5a], [0x61, 0x7a], [0xc0, 0x24f], [0x1e00, 0x1eff]])) latin++;
  }
  if (kana > 0 && kana >= hangul) return 'ja';
  if (hangul > 0 && hangul >= han / 2) return 'ko';

  // Ties resolve to the earlier script, as in the desktop implementation.
  const counts: Array<readonly [string, number]> = [
    ['han', han], ['kana', kana], ['hangul', hangul], ['cyrillic', cyrillic], ['arabic', arabic],
    ['thai', thai], ['devanagari', devanagari], ['greek', greek], ['hebrew', hebrew], ['latin', latin],
  ];
  let top = counts[0]!;
  for (const entry of counts.slice(1)) if (entry[1] > top[1]) top = entry;
  if (top[1] === 0) return 'en';

  const has = (chars: string) => [...sample].some((char) => chars.includes(char));
  switch (top[0]) {
    case 'han':
      if (has('嘅咗嘢唔哋冇啲嚟喺佢')) return 'yue';
      return traditional > simplified ? 'zh-Hant' : 'zh';
    case 'cyrillic': {
      const lower = sample.toLowerCase();
      if ([...lower].some((char) => 'іїєґ'.includes(char))) return 'uk';
      if ([...lower].some((char) => 'әғқңөұүһ'.includes(char))) return 'kk';
      return 'ru';
    }
    case 'arabic':
      if (has('پچژگ')) return 'fa';
      if (has('ٹڈڑے')) return 'ur';
      return 'ar';
    case 'thai': return 'th';
    case 'devanagari': return 'hi';
    case 'greek': return 'en';
    case 'hebrew': return 'he';
    default: return detectLatin(sample);
  }
}

function detectLatin(sample: string): string {
  const words = sample.toLowerCase().match(/\p{L}+/gu) ?? [];
  const score = new Map<string, number>(
    STOP_WORDS.map(([lang, list]) => [lang, words.filter((word) => list.includes(word)).length * 2]),
  );
  const bump = (lang: string, amount: number) => {
    if (score.has(lang)) score.set(lang, score.get(lang)! + amount);
  };
  for (const [lang, pattern] of CHARACTER_HINTS) bump(lang, sample.match(pattern)?.length ?? 0);
  if (/[¿¡]/u.test(sample)) bump('es', 3);
  if (/[ığĞ]/u.test(sample)) bump('tr', 3);
  let best = 'en';
  let bestScore = score.get('en') ?? 0;
  for (const [lang, value] of score) {
    if (value > bestScore) {
      best = lang;
      bestScore = value;
    }
  }
  return bestScore > 0 ? best : 'en';
}
