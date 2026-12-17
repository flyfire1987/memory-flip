/**
 * 翻翻乐 — 服务端
 *
 * 两种模式:
 *   1. 单人计时赛: 纯前端本地玩, 不需要服务端
 *   2. 双人房号对战: Socket.IO 实时同步, 4 位数字房号 (机制参考 UNO)
 *
 * 对战核心状态:
 *   - 牌面布局由服务端生成并洗牌, 两端看到完全一样的排列
 *   - 每次翻牌由服务端裁决并广播, 客户端不自行判定, 避免作弊/不同步
 */
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const { DECKS, PRESETS, buildDeck, validateCardCount } = require('./deck');

const PORT = process.env.PORT || 3300;
const ROOM_TTL_MS = 30 * 60 * 1000;      // 空房 30 分钟回收

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ───────────────────────── 房间 ─────────────────────────
/** code -> Room */
const rooms = new Map();
/** socket.id -> { code, playerId } */
const socketCtx = new Map();

class Room {
  constructor(code, hostSocketId, nickname, options) {
    this.code = code;
    this.state = 'waiting';              // waiting | playing | finished
    this.options = options;              // { deckType, cardCount, turnRule }
    this.players = [];
    this.cards = null;
    this.matched = [];                   // 已配对成功的 index
    this.flipUp = [];                    // 当前翻开(未判定)的 index, 最多 2
    this.currentIdx = 0;                 // 当前轮到谁 (players 数组下标)
    this.turns = 0;                      // 已翻牌次数
    this.startedAt = 0;
    this.finishedAt = 0;
    this.lastActivity = Date.now();
    this.addPlayer(hostSocketId, nickname);
  }

  static generateCode() {
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  addPlayer(socketId, nickname) {
    if (this.state !== 'waiting') return { ok: false, reason: '游戏已开始' };
    if (this.players.length >= 2) return { ok: false, reason: '房间已满' };
    const name = String(nickname || '').trim().slice(0, 10) || `玩家${this.players.length + 1}`;
    const player = {
      id: socketId,
      nickname: name,
      score: 0,
      matchedPairs: 0,
      wrongFlips: 0,
    };
    this.players.push(player);
    return { ok: true, player };
  }

  removePlayer(playerId) {
    const idx = this.players.findIndex(p => p.id === playerId);
    if (idx === -1) return;
    const wasCurrent = idx === this.currentIdx;
    this.players.splice(idx, 1);

    if (this.players.length === 0) {
      return; // 空房, 交给定时器回收
    }
    // 当前玩家离开 -> 回合交给剩下的人
    if (wasCurrent || this.currentIdx > this.players.length - 1) {
      this.currentIdx = 0;
    }
    // 掉线中: 把未翻开的牌复位
    this.flipUp = [];
    if (this.state === 'finished') this.broadcastGameOver();
  }

  start() {
    const deck = buildDeck(this.options.deckType, this.options.cardCount);
    if (!deck.ok) return { ok: false, reason: deck.msg };

    this.cards = deck.cards.map((c, i) => ({
      id: c.id,
      pairKey: c.pairKey,
      index: i,          // 真实位置
      // face 不下发, 客户端按 pairKey 映射(同一 pairKey 同一图案)
      pairIndex: i,
    }));
    // 只下发 pairKey, 由客户端查表得到图案, 避免重复传输
    this.matched = [];
    this.flipUp = [];
    this.currentIdx = 0;
    this.turns = 0;
    this.state = 'playing';
    this.startedAt = Date.now();
    this.players.forEach(p => { p.score = 0; p.matchedPairs = 0; p.wrongFlips = 0; });
    return { ok: true };
  }

  /** 翻开一张牌 */
  flip(playerId, cardIndex) {
    if (this.state !== 'playing') return { ok: false, reason: '游戏未开始' };
    // (2026-12-17 修) index:-1 = 复位当前翻开的牌。
    //   客户端在翻错后会发这个请求, 原先服务端按普通翻牌处理,
    //   cards[-1] 不存在 -> 直接回 "无效的牌", 翻错的牌永远落不回背面。
    //   复位不校验回合归属: 翻错后回合已交给对手, 只有发起者才知道何时复位。
    if (cardIndex === -1) {
      const had = this.flipUp.length > 0;
      this.flipUp = [];
      return { ok: true, needJudge: false, reset: had };
    }
    if (this.players[this.currentIdx]?.id !== playerId) {
      return { ok: false, reason: '还没轮到你' };
    }
    const card = this.cards[cardIndex];
    if (!card) return { ok: false, reason: '无效的牌' };
    if (this.matched.includes(cardIndex)) return { ok: false, reason: '这张已配对' };
    if (this.flipUp.includes(cardIndex)) return { ok: false, reason: '这张已翻开' };
    if (this.flipUp.length >= 2) return { ok: false, reason: '先处理已翻开的牌' };

    this.flipUp.push(cardIndex);
    this.turns++;

    // 翻开一张 -> 还不到判定点
    if (this.flipUp.length === 1) {
      return { ok: true, needJudge: false };
    }

    // 翻开两张 -> 判定
    const [a, b] = this.flipUp;
    const matched = this.cards[a].pairKey === this.cards[b].pairKey;
    const player = this.players.find(p => p.id === playerId);

    if (matched) {
      this.matched.push(a, b);
      this.flipUp = [];
      player.matchedPairs++;
      player.score += 10;   // 配对基础分
    } else {
      player.wrongFlips++;
      player.score = Math.max(0, player.score - 2);   // 翻错扣分
      // (2026-12-17 修) 翻错后必须清空 flipUp:
      //   原先只在配对成功时清空, 翻错后 flipUp 一直留着那两张,
      //   下一位玩家再翻一张就被 "先处理已翻开的牌" 拒绝 -> 整局永久卡死。
      this.flipUp = [];
    }

    // 轮流规则
    const rule = this.options.turnRule;   // 'keep' 配对连翻 | 'strict' 每轮换人
    let passTurn = false;
    if (rule === 'strict') {
      passTurn = true;                       // 不论配没配对都换人
    } else {
      passTurn = !matched;                   // 配对连翻, 翻错才换人
    }
    if (passTurn && this.players.length > 1) {
      this.currentIdx = (this.currentIdx + 1) % this.players.length;
    }

    // 全部配对完成 -> 结束
    if (this.matched.length === this.cards.length) {
      this.state = 'finished';
      this.finishedAt = Date.now();
    }

    return {
      ok: true,
      needJudge: true,
      matched,
      passTurn,
      finished: this.state === 'finished',
      a, b,
    };
  }

  /** 计算最终得分: 基础分 + 时间奖励 - 错误惩罚 */
  finalScores() {
    // (2026-12-17 修) 原式: (this.finishedAt || Date.now() - this.startedAt) / 1000
    //   运算符优先级 || 低于 -, 实际算成 finishedAt / 1000 (约 1.7e9),
    //   duration 变成荒谬大数 -> 时间奖励 timeBonus 恒为 0。
    const endAt = this.finishedAt || Date.now();
    const duration = (endAt - this.startedAt) / 1000;
    return this.players.map(p => {
      const timeBonus = p.matchedPairs > 0 ? Math.max(0, Math.round(30 - duration)) : 0;
      const total = p.score + timeBonus;
      return { ...p, total, duration: Math.round(duration) };
    });
  }

  /** 发给客户端的公开快照(不含其他玩家的 socketId) */
  snapshot() {
    return {
      code: this.code,
      state: this.state,
      options: this.options,
      players: this.players.map(p => ({
        id: p.id,
        nickname: p.nickname,
        score: p.score,
        matchedPairs: p.matchedPairs,
        wrongFlips: p.wrongFlips,
      })),
      currentPlayerId: this.players[this.currentIdx]?.id || null,
      cards: this.cards ? this.cards.map(c => ({ index: c.index, pairKey: c.pairKey })) : null,
      matched: this.matched,
      flipUp: this.flipUp,
      turns: this.turns,
      total: this.cards ? this.cards.length : 0,
      startedAt: this.startedAt,
      finalScores: this.state === 'finished' ? this.finalScores() : null,
    };
  }

  broadcast() {
    this.lastActivity = Date.now();
    io.to(this.code).emit('roomUpdate', this.snapshot());
  }

  broadcastGameOver() {
    io.to(this.code).emit('gameOver', {
      ...this.snapshot(),
      finalScores: this.finalScores(),
    });
  }
}

// ───────────────────────── Socket 事件 ─────────────────────────
io.on('connection', (socket) => {
  console.log(`[+] 连接 ${socket.id}`);

  socket.on('createRoom', ({ nickname, deckType, cardCount, turnRule }, cb) => {
    // 校验选项
    const check = validateCardCount(cardCount);
    if (!check.ok) return cb?.({ ok: false, reason: check.msg });
    if (!DECKS[deckType]) deckType = 'animal';
    if (!['keep', 'strict'].includes(turnRule)) turnRule = 'keep';

    let code;
    let guard = 0;
    do {
      code = Room.generateCode();
      guard++;
    } while (rooms.has(code) && guard < 100);
    if (rooms.has(code)) return cb?.({ ok: false, reason: '房间号冲突, 请重试' });

    const room = new Room(code, socket.id, nickname, { deckType, cardCount: check.pairs * 2, turnRule });
    rooms.set(code, room);
    socket.join(code);
    socketCtx.set(socket.id, { code, playerId: socket.id });
    cb?.({ ok: true, code, playerId: socket.id });
    room.broadcast();
    console.log(`[房间] ${code} 创建 · ${check.pairs * 2}张 · ${deckType} · ${turnRule}`);
  });

  socket.on('joinRoom', ({ code, nickname }, cb) => {
    const room = rooms.get(String(code || '').trim());
    if (!room) return cb?.({ ok: false, reason: '房间不存在' });
    if (room.state !== 'waiting') return cb?.({ ok: false, reason: '游戏已开始' });
    if (room.players.length >= 2) return cb?.({ ok: false, reason: '房间已满' });

    const r = room.addPlayer(socket.id, nickname);
    if (!r.ok) return cb?.({ ok: false, reason: r.reason });

    socket.join(room.code);
    socketCtx.set(socket.id, { code: room.code, playerId: socket.id });
    cb?.({ ok: true, code: room.code, playerId: socket.id });
    room.broadcast();
    console.log(`[房间] ${room.code} 加入 ${r.player.nickname}`);
  });

  socket.on('startGame', (_, cb) => {
    const ctx = socketCtx.get(socket.id);
    if (!ctx) return cb?.({ ok: false, reason: '不在房间中' });
    const room = rooms.get(ctx.code);
    if (!room) return cb?.({ ok: false, reason: '房间不存在' });
    if (room.players[0]?.id !== socket.id) return cb?.({ ok: false, reason: '只有房主能开始' });
    if (room.players.length < 2) return cb?.({ ok: false, reason: '等对手加入' });

    const r = room.start();
    if (!r.ok) return cb?.({ ok: false, reason: r.reason });
    cb?.({ ok: true });
    room.broadcast();
    console.log(`[房间] ${room.code} 开局`);
  });

  socket.on('flip', ({ index }, cb) => {
    const ctx = socketCtx.get(socket.id);
    if (!ctx) return cb?.({ ok: false, reason: '不在房间中' });
    const room = rooms.get(ctx.code);
    if (!room) return cb?.({ ok: false, reason: '房间不存在' });

    const r = room.flip(socket.id, Number(index));
    if (!r.ok) return cb?.({ ok: false, reason: r.reason });

    room.broadcast();
    if (r.finished) room.broadcastGameOver();
    cb?.(r);
  });

  // 玩家要求重开(双方都同意后重开)
  socket.on('rematch', (_, cb) => {
    const ctx = socketCtx.get(socket.id);
    if (!ctx) return cb?.({ ok: false, reason: '不在房间中' });
    const room = rooms.get(ctx.code);
    if (!room) return cb?.({ ok: false, reason: '房间不存在' });
    room.rematchVotes = room.rematchVotes || new Set();
    room.rematchVotes.add(socket.id);
    if (room.rematchVotes.size >= 2) {
      const r = room.start();
      if (r.ok) {
        room.rematchVotes.clear();
        room.broadcast();
      }
    } else {
      room.broadcast();
    }
    cb?.({ ok: true });
  });

  socket.on('leaveRoom', () => {
    const ctx = socketCtx.get(socket.id);
    if (!ctx) return;
    const room = rooms.get(ctx.code);
    if (room) {
      room.removePlayer(socket.id);
      socket.leave(room.code);
      room.broadcast();
      if (room.players.length === 0) {
        rooms.delete(room.code);
        console.log(`[房间] ${room.code} 已解散`);
      }
    }
    socketCtx.delete(socket.id);
  });

  socket.on('disconnect', () => {
    const ctx = socketCtx.get(socket.id);
    if (ctx) {
      const room = rooms.get(ctx.code);
      if (room) {
        room.removePlayer(socket.id);
        room.broadcast();
        if (room.players.length === 0) rooms.delete(room.code);
      }
      socketCtx.delete(socket.id);
    }
    console.log(`[-] 断开 ${socket.id}`);
  });
});

// 空房回收
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.players.length === 0 && now - room.lastActivity > ROOM_TTL_MS) {
      rooms.delete(code);
      console.log(`[回收] 房间 ${code} 超时删除`);
    }
  }
}, 60 * 1000);

// HTTP 接口
app.get('/api/meta', (req, res) => {
  res.json({
    decks: Object.entries(DECKS).map(([key, v]) => ({ key, name: v.name, icon: v.icon, count: v.items.length })),
    presets: PRESETS,
    minCards: 4,
    maxCards: 60,
    turnRules: [
      { key: 'keep', name: '配对连翻', desc: '配对成功继续翻, 翻错才换人' },
      { key: 'strict', name: '每轮换人', desc: '不管配没配对, 翻完两张就换人' },
    ],
  });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[翻翻乐] 服务已启动 http://127.0.0.1:${PORT}`);
});