'use strict';
// 翻翻乐 (memory-flip) 缺陷复现测试 - 2026-12-16
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
let BROKEN = 0;
function broken(name, cond, detail) {
  if (cond) { BROKEN++; console.log('  [缺陷已证实] ' + name + (detail ? '  -> ' + detail : '')); }
  else { console.log('  [未证实] ' + name + (detail ? '  -> ' + detail : '')); }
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

console.log('=== 1. 翻错配对后 flipUp 不清空 -> 下一次翻牌被永久拒绝 ===');
{
  const room = mkRoom(8);
  const keys = room.cards.map(c => c.pairKey);
  const a = 0, b = keys.findIndex(k => k !== keys[a]);
  room.flip('s1', a);
  const r2 = room.flip('s1', b);
  const afterLen = room.flipUp.length;
  const r3 = room.flip('s1', b === 0 ? 1 : 0);
  broken('翻错后 flipUp 仍有 2 张, 第三次翻牌被拒 -> 整局卡死',
         r2.ok === true && r2.matched === false && afterLen === 2 && r3.ok === false,
         'flipUp=' + afterLen + ' 第三次=' + JSON.stringify(r3));
}

console.log('');
console.log('=== 2. 客户端的 index:-1 重置请求无效 ===');
{
  const room = mkRoom(8);
  const r = room.flip('s1', -1);
  broken('客户端用 flip(index=-1) 想清空翻开的牌, 服务端直接拒绝',
         r.ok === false && /无效的牌/.test(r.reason || ''),
         JSON.stringify(r));
}

console.log('');
console.log('=== 3. 翻错的牌永远不落回背面 ===');
{
  const room = mkRoom(8);
  const keys = room.cards.map(c => c.pairKey);
  const a = 0, b = keys.findIndex(k => k !== keys[a]);
  room.flip('s1', a);
  room.flip('s1', b);
  room.flip('s1', -1);
  broken('翻错的 2 张牌仍留在 flipUp 里, 无法复位',
         room.flipUp.length === 2, 'flipUp=' + JSON.stringify(room.flipUp));
}

console.log('');
console.log('=== 4. fruit 牌面池有重复图案 ===');
{
  const fruit = deckMod.DECKS.fruit.items;
  const seen = new Map();
  for (const f of fruit) seen.set(f, (seen.get(f) || 0) + 1);
  const dups = [...seen.entries()].filter(([, n]) => n > 1);
  broken('fruit 牌面池存在重复图案', dups.length > 0, '重复=' + JSON.stringify(dups));
}

console.log('');
console.log('=== 5. buildDeck 选图案不去重 -> 出现两张一样的牌 ===');
{
  const r = deckMod.buildDeck('fruit', 60);
  const faces = r.ok ? [...new Set(r.cards.map(c => c.pairKey))] : [];
  const pairs = r.ok ? r.cards.length / 2 : -1;
  const dupPairs = r.ok ? pairs - faces.length : -1;
  broken('60 张里有图案重复的对, 玩家看到两张一样的牌',
         dupPairs > 0, '总对数=' + pairs + ' 唯一图案=' + faces.length + ' 重复对=' + dupPairs);
}

console.log('');
console.log('=== 6. finalScores 运算符优先级 bug ===');
{
  const room = mkRoom(8);
  room.startedAt = Date.now() - 5000;
  room.finishedAt = Date.now();
  const sc = room.finalScores();
  broken('duration 变成时间戳/1000 的荒谬大数',
         sc[0].duration > 100000,
         'duration=' + sc[0].duration + ' timeBonus=' + (sc[0].total - sc[0].score));
}

console.log('');
console.log('=== 已证实缺陷数 = ' + BROKEN + ' ===');
process.exit(BROKEN > 0 ? 1 : 0);
