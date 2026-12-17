'use strict';
// 翻翻乐 (memory-flip) 回归测试
// 2026-12-17 由"缺陷复现"翻转为"验证修复后行为正确"
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
let FAILED = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  [PASS] ' + name + (detail ? '  -> ' + detail : '')); }
  else { FAILED++; console.log('  [FAIL] ' + name + (detail ? '  -> ' + detail : '')); }
}

const deckMod = require(path.join(HERE, 'deck.js'));
const src = fs.readFileSync(path.join(HERE, 'server.js'), 'utf8');
const clsStart = src.indexOf('class Room {');
const clsEnd = src.indexOf('// ───────────────────────── Socket 事件');
if (clsStart < 0 || clsEnd < 0) { console.error('无法定位 Room 类'); process.exit(2); }
const clsSrc = src.slice(clsStart, clsEnd);
const stubIo = { to: () => ({ emit: () => {} }) };
const Room = new Function(
  'io', 'buildDeck', 'validateCardCount', 'DECKS', 'PRESETS',
  clsSrc + '\nreturn Room;'
)(stubIo, deckMod.buildDeck, deckMod.validateCardCount, deckMod.DECKS, deckMod.PRESETS);

function mkRoom(count, rule) {
  const room = new Room('1234', 's1', 'A', { deckType: 'animal', cardCount: count, turnRule: rule || 'keep' });
  room.addPlayer('s2', 'B');
  room.start();
  return room;
}

console.log('=== 1. 翻错配对后 flipUp 必须清空 (修复前整局卡死) ===');
{
  const room = mkRoom(8);
  const keys = room.cards.map(c => c.pairKey);
  const a = 0, b = keys.findIndex(k => k !== keys[a]);
  room.flip('s1', a);
  const r2 = room.flip('s1', b);
  check('翻错被正确判定', r2.ok === true && r2.matched === false, JSON.stringify({ok:r2.ok, matched:r2.matched}));
  check('翻错后 flipUp 已清空', room.flipUp.length === 0, 'flipUp=' + JSON.stringify(room.flipUp));
  // 翻错后按设计 (keep 规则) 回合交给对手, 所以应当由 s2 继续翻
  check('翻错后回合交给对手 (keep 规则)', room.players[room.currentIdx].id === 's2',
    'currentIdx=' + room.currentIdx);
  const r3 = room.flip('s2', b === 0 ? 1 : 0);
  check('对手能继续翻牌 (不再被"先处理已翻开的牌"拒绝)', r3.ok === true, JSON.stringify(r3));
}

console.log('');
console.log('=== 2. 客户端 index:-1 复位请求被正确处理 ===');
{
  const room = mkRoom(8);
  const r = room.flip('s1', -1);
  check('index=-1 被接受', r.ok === true, JSON.stringify(r));
  check('index=-1 返回 needJudge=false', r.needJudge === false, JSON.stringify(r));
  const keys = room.cards.map(c => c.pairKey);
  const a = 0, b = keys.findIndex(k => k !== keys[a]);
  room.flip('s1', a);
  room.flip('s1', b);
  const r2 = room.flip('s1', -1);
  check('复位请求清空 flipUp', r2.ok === true && room.flipUp.length === 0, 'flipUp=' + JSON.stringify(room.flipUp));
}

console.log('');
console.log('=== 3. 翻错的牌能落回背面 ===');
{
  const room = mkRoom(8);
  const keys = room.cards.map(c => c.pairKey);
  const a = 0, b = keys.findIndex(k => k !== keys[a]);
  room.flip('s1', a);
  room.flip('s1', b);
  check('翻错的两张牌都不在 flipUp 里', room.flipUp.length === 0, 'flipUp=' + JSON.stringify(room.flipUp));
  check('翻错的牌也不在 matched 里 (确实没配上)', room.matched.length === 0, 'matched=' + JSON.stringify(room.matched));
}

console.log('');
console.log('=== 4. fruit 牌面池无重复图案 ===');
{
  const fruit = deckMod.DECKS.fruit.items;
  const seen = new Map();
  for (const f of fruit) seen.set(f, (seen.get(f) || 0) + 1);
  const dups = [...seen.entries()].filter(([, n]) => n > 1);
  check('fruit 牌面池不存在重复图案', dups.length === 0, '重复=' + JSON.stringify(dups));
  const allDups = [];
  for (const [k, v] of Object.entries(deckMod.DECKS)) {
    const s = new Set();
    for (const f of v.items) { if (s.has(f)) allDups.push(k + ':' + f); s.add(f); }
  }
  check('全部 6 种牌面池都无重复', allDups.length === 0, '重复=' + JSON.stringify(allDups));
}

console.log('');
console.log('=== 5. buildDeck 不会生成两张一样的牌 ===');
{
  const r = deckMod.buildDeck('fruit', 60);
  check('buildDeck(fruit,60) 成功', r.ok === true, r.msg || '');
  if (r.ok) {
    const faces = [...new Set(r.cards.map(c => c.pairKey))];
    const pairs = r.cards.length / 2;
    check('60 张 = 30 对且图案互不相同', pairs === 30 && faces.length === 30,
      '总对数=' + pairs + ' 唯一图案=' + faces.length);
    const counts = new Map();
    for (const c of r.cards) counts.set(c.pairKey, (counts.get(c.pairKey) || 0) + 1);
    const notTwo = [...counts.values()].filter(n => n !== 2);
    check('每个图案恰好出现 2 次', notTwo.length === 0, '异常=' + JSON.stringify(notTwo));
  }
  const r2 = deckMod.buildDeck('animal', 60);
  check('buildDeck(animal,60) 成功', r2.ok === true, r2.msg || '');
  if (r2.ok) {
    const counts = new Map();
    for (const c of r2.cards) counts.set(c.pairKey, (counts.get(c.pairKey) || 0) + 1);
    check('animal 每个图案恰好 2 次', [...counts.values()].every(n => n === 2), '');
  }
}

console.log('');
console.log('=== 6. finalScores 运算符优先级修正 ===');
{
  const room = mkRoom(8);
  room.startedAt = Date.now() - 5000;
  room.finishedAt = Date.now();
  // 时间奖励按设计要求 matchedPairs > 0
  room.players[0].matchedPairs = 3;
  room.players[0].score = 30;
  const sc = room.finalScores();
  check('duration 是合理的秒数', sc[0].duration >= 4 && sc[0].duration <= 10, 'duration=' + sc[0].duration);
  const bonus = sc[0].total - sc[0].score;
  check('时间奖励不再恒为 0 (30 秒内完成有奖励)', bonus > 0, 'timeBonus=' + bonus);
  check('时间奖励约等于 30 - duration', Math.abs(bonus - (30 - sc[0].duration)) <= 1,
    'bonus=' + bonus + ' duration=' + sc[0].duration);
  const room2 = mkRoom(8);
  room2.startedAt = Date.now() - 60000;
  room2.finishedAt = Date.now();
  room2.players[0].matchedPairs = 3;
  room2.players[0].score = 30;
  const sc2 = room2.finalScores();
  check('超过 30 秒时奖励归零 (符合设计)', (sc2[0].total - sc2[0].score) === 0, 'timeBonus=' + (sc2[0].total - sc2[0].score));
}

console.log('');
console.log('=== 失败数 = ' + FAILED + ' ===');
process.exit(FAILED > 0 ? 1 : 0);
