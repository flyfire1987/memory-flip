/**
 * 翻翻乐 — 牌面生成
 * 6 种牌面类型, 每种提供足够多的候选图案以便配对到 60 张 (30 对)
 */

// 每种类型给出一个较大的图案池; 配对时按需要取用
const DECKS = {
  poker: {
    name: '扑克牌',
    icon: '🃏',
    // 标准牌面只有 13 点数 + 大小王 = 15 种; 用花色区分点数, 扩展到 30 种 (52 张扑克)
    items: [
      '🃏A', '🃏2', '🃏3', '🃏4', '🃏5', '🃏6', '🃏7', '🃏8', '🃏9', '🃏10',
      '🂡J', '🂡Q', '🂡K', '👑小王', '👑大王',
      '♠️A', '♠️K', '♠️Q', '♠️J', '♠️10',
      '♥️A', '♥️K', '♥️Q', '♥️J', '♥️10',
      '♣️A', '♣️K', '♣️Q', '♣️J', '♣️10',
      '♦️A', '♦️K', '♦️Q', '♦️J', '♦️10',
    ],
  },
  mahjong: {
    name: '麻将牌',
    icon: '🀄',
    items: [
      '🀙一萬', '🀙二萬', '🀙三萬', '🀙四萬', '🀙五萬',
      '🀙六萬', '🀙七萬', '🀙八萬', '🀙九萬',
      '🀐一筒', '🀐二筒', '🀐三筒', '🀐四筒', '🀐五筒',
      '🀑一索', '🀑二索', '🀑三索', '🀑四索', '🀑五索',
      '🀄红中', '🀄发财', '🀄白板',
      '🌸一春', '🌸二春', '🌸三春', '🌸四春',
      '🍀一夏', '🍀二夏', '🍀三夏',
      '🍂一秋', '🍂二秋', '🍂三秋',
      '❄️一冬', '❄️二冬', '❄️三冬',
    ],
  },
  animal: {
    name: '动物',
    icon: '🐼',
    // 注意: 避免 ZWJ 组合符(如 🐼‍❄️), 部分手机会渲染成两个 emoji 而裂开
    items: [
      '🐼', '🐨', '🦁', '🐯', '🐮', '🐷', '🐸', '🐵', '🦊', '🐰',
      '🐻', '🦌', '🐴', '🦄', '🐝', '🦋', '🐞', '🐢',
      '🐙', '🦑', '🦀', '🐡', '🐠', '🐬', '🦈', '🐳',
      '🦅', '🦉', '🦢', '🐦', '🦜', '🐤', '🦆', '🦩',
      '🐘', '🦒', '🦓', '🦘', '🐄', '🐖', '🐑', '🐐',
      '🐕', '🐈', '🐇', '🐿️', '🦫', '🦡', '🐁', '🐀',
    ],
  },
  fruit: {
    name: '水果',
    icon: '🍎',
    items: [
      '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🫐', '🍈',
      '🍒', '🍑', '🥭', '🍍', '🥥', '🥝', '🍅', '🥑', '🍆', '🍠',
      '🥔', '🥕', '🌽', '🌶️', '🥒', '🥬', '🧄', '🧅',
      '🍏', '🫒', '🫑', '🍘', '🍙', '🍢', '🍡', '🥧',
    ],
  },
  emoji: {
    name: '表情',
    icon: '😀',
    items: [
      '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂',
      '🙂', '🙃', '😉', '😊', '😇', '🥰', '😍', '🤩',
      '😘', '😗', '😚', '😙', '😋', '😛', '😜', '🤪',
      '😝', '🤗', '🤭', '🤫', '🤔', '🤐', '😐', '😑',
      '😶', '😏', '😒', '🙄', '😬', '😴', '😪', '😵',
      '🤯', '🥱', '😢', '😭', '😤', '😠', '😡', '🤬',
    ],
  },
  symbol: {
    name: '符号',
    icon: '⭐',
    items: [
      '⭐', '🌟', '✨', '💫', '🔥', '💥', '🌈', '☀️',
      '🌙', '⛅', '🌧️', '⛈️', '❄️', '🌊', '🌸', '🌺',
      '🌻', '🌹', '🍀', '🍁', '🍂', '💎', '🔔', '🎵',
      '⚽', '🏀', '🎾', '🏓', '🎱', '🎯', '🎲', '🎮',
      '🚗', '✈️', '🚀', '⛵', '🏠', '🎁', '🎈', '🏆',
    ],
  },
};

// 牌数上限: 60 张 = 30 对
const MAX_PAIRS = 30;
const MIN_PAIRS = 2;   // 4 张起

/** 校验牌数: 必须偶数, 且在 [4,60] */
function validateCardCount(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return { ok: false, msg: '请输入整数' };
  }
  if (num % 2 !== 0) {
    return { ok: false, msg: '牌数必须是偶数' };
  }
  if (num < MIN_PAIRS * 2) {
    return { ok: false, msg: `最少 ${MIN_PAIRS * 2} 张` };
  }
  if (num > MAX_PAIRS * 2) {
    return { ok: false, msg: `最多 ${MAX_PAIRS * 2} 张` };
  }
  return { ok: true, pairs: num / 2 };
}

/** 取指定类型的牌面列表 */
function facesFor(deckType) {
  const deck = DECKS[deckType] || DECKS.animal;
  return deck.items;
}

/**
 * 生成一副打乱后的牌
 * @param {string} deckType 牌面类型 key
 * @param {number} cardCount 牌数(偶数)
 * @returns {{ok:boolean, msg?:string, cards?:Array}}
 */
function buildDeck(deckType, cardCount) {
  const check = validateCardCount(cardCount);
  if (!check.ok) return { ok: false, msg: check.msg };

  const pairs = check.pairs;
  // (2026-12-17 修) 图案池去重:
  //   同一个池里若有重复图案, buildDeck 可能同时选中同一个图案两次,
  //   生成两张一模一样的牌, 玩家翻开看到相同图案却配不上。
  const faces = Array.from(new Set(facesFor(deckType)));
  const deckName = DECKS[deckType] ? DECKS[deckType].name : '该类型';
  if (faces.length < pairs) {
    return { ok: false, msg: `「${deckName}」图案不够，需要 ${pairs} 对（去重后仅 ${faces.length} 种）` };
  }

  // 取前 pairs 个图案 (打乱图案顺序, 避免总是前几个)
  const shuffledFaces = shuffle(faces.slice());
  const chosen = shuffledFaces.slice(0, pairs);

  // 每张牌复制两份
  const cards = [];
  chosen.forEach((f, i) => {
    cards.push({ id: `c${i}a`, face: f, pairKey: f });
    cards.push({ id: `c${i}b`, face: f, pairKey: f });
  });

  return { ok: true, cards: shuffle(cards) };
}

/** Fisher-Yates 洗牌 */
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 难度档位 (建议牌数) */
const PRESETS = [
  { label: '简单', cards: 8 },
  { label: '普通', cards: 12 },
  { label: '困难', cards: 20 },
  { label: '地狱', cards: 30 },
];

module.exports = {
  DECKS,
  PRESETS,
  MAX_PAIRS,
  MIN_PAIRS,
  validateCardCount,
  facesFor,
  buildDeck,
  shuffle,
};