window.OdysseyModels = window.OdysseyModels || {};
window.OdysseyModels['odyssey-v1'] = (() => {
  const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
  const FILES = 'abcdefgh';
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const TYPE_BY_CHAR = { p: PAWN, n: KNIGHT, b: BISHOP, r: ROOK, q: QUEEN, k: KING };
  const CHAR_BY_TYPE = ['', 'p', 'n', 'b', 'r', 'q', 'k'];
  const KNIGHT_STEPS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const KING_STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const RAY_STEPS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];
  const PROMOTIONS = [QUEEN, ROOK, BISHOP, KNIGHT];
  const VALUE = [0, 100, 320, 330, 500, 900, 0];
  const MATE = 100000;
  const INF = 1000000000;

  const knightTargets = [];
  const kingTargets = [];
  const rays = [];
  const centerScore = new Int8Array(64);

  function inBounds(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
  }

  for (let sq = 0; sq < 64; sq++) {
    const r = sq >> 3;
    const c = sq & 7;
    knightTargets[sq] = KNIGHT_STEPS.filter(([dr, dc]) => inBounds(r + dr, c + dc)).map(([dr, dc]) => (r + dr) * 8 + c + dc);
    kingTargets[sq] = KING_STEPS.filter(([dr, dc]) => inBounds(r + dr, c + dc)).map(([dr, dc]) => (r + dr) * 8 + c + dc);
    rays[sq] = RAY_STEPS.map(([dr, dc]) => {
      const line = [];
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc)) {
        line.push(nr * 8 + nc);
        nr += dr;
        nc += dc;
      }
      return line;
    });
    centerScore[sq] = 3.5 - Math.max(Math.abs(r - 3.5), Math.abs(c - 3.5));
  }

  function squareName(sq) {
    return FILES[sq & 7] + (8 - (sq >> 3));
  }

  function fromFen(fen) {
    const parts = fen.trim().split(/\s+/);
    const board = new Int8Array(64);
    let wk = -1;
    let bk = -1;
    parts[0].split('/').forEach((row, r) => {
      let c = 0;
      for (const ch of row) {
        if (ch >= '1' && ch <= '8') {
          c += Number(ch);
          continue;
        }
        const type = TYPE_BY_CHAR[ch.toLowerCase()];
        const white = ch === ch.toUpperCase();
        const sq = r * 8 + c;
        board[sq] = white ? type : -type;
        if (type === KING) {
          if (white) wk = sq;
          else bk = sq;
        }
        c++;
      }
    });
    let castle = 0;
    for (const ch of parts[2] || '-') castle |= { K: 1, Q: 2, k: 4, q: 8 }[ch] || 0;
    const ep = parts[3] && parts[3] !== '-' ? FILES.indexOf(parts[3][0]) + (8 - Number(parts[3][1])) * 8 : -1;
    return {
      board,
      turn: parts[1] === 'b' ? -1 : 1,
      castle,
      ep,
      half: Number(parts[4]) || 0,
      full: Number(parts[5]) || 1,
      wk,
      bk
    };
  }

  function toFen(pos) {
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let row = '';
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = pos.board[r * 8 + c];
        if (p === 0) {
          empty++;
          continue;
        }
        if (empty) {
          row += empty;
          empty = 0;
        }
        const ch = CHAR_BY_TYPE[Math.abs(p)];
        row += p > 0 ? ch.toUpperCase() : ch;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    let castle = '';
    if (pos.castle & 1) castle += 'K';
    if (pos.castle & 2) castle += 'Q';
    if (pos.castle & 4) castle += 'k';
    if (pos.castle & 8) castle += 'q';
    const ep = pos.ep >= 0 ? squareName(pos.ep) : '-';
    return `${rows.join('/')} ${pos.turn > 0 ? 'w' : 'b'} ${castle || '-'} ${ep} ${pos.half} ${pos.full}`;
  }

  function isAttacked(pos, sq, by) {
    const b = pos.board;
    const r = sq >> 3;
    const c = sq & 7;
    const pr = r + by;
    if (pr >= 0 && pr < 8) {
      if (c > 0 && b[pr * 8 + c - 1] === by * PAWN) return true;
      if (c < 7 && b[pr * 8 + c + 1] === by * PAWN) return true;
    }
    const kn = knightTargets[sq];
    for (let i = 0; i < kn.length; i++) if (b[kn[i]] === by * KNIGHT) return true;
    const kg = kingTargets[sq];
    for (let i = 0; i < kg.length; i++) if (b[kg[i]] === by * KING) return true;
    for (let d = 0; d < 8; d++) {
      const line = rays[sq][d];
      for (let i = 0; i < line.length; i++) {
        const p = b[line[i]];
        if (p === 0) continue;
        const t = p * by;
        if (t > 0 && (t === QUEEN || (d >= 4 ? t === BISHOP : t === ROOK))) return true;
        break;
      }
    }
    return false;
  }

  function mk(from, to, piece, cap, promo, ep, castle) {
    return { from, to, piece, cap, promo, ep, castle };
  }

  function addCastling(pos, sq, piece, moves) {
    const b = pos.board;
    const us = pos.turn;
    const them = -us;
    const home = us > 0 ? 60 : 4;
    if (sq !== home) return;
    const kingside = us > 0 ? 1 : 4;
    const queenside = us > 0 ? 2 : 8;
    const rook = us * ROOK;
    if ((pos.castle & kingside) && b[home + 1] === 0 && b[home + 2] === 0 && b[home + 3] === rook &&
        !isAttacked(pos, home, them) && !isAttacked(pos, home + 1, them) && !isAttacked(pos, home + 2, them)) {
      moves.push(mk(home, home + 2, piece, 0, 0, false, 1));
    }
    if ((pos.castle & queenside) && b[home - 1] === 0 && b[home - 2] === 0 && b[home - 3] === 0 && b[home - 4] === rook &&
        !isAttacked(pos, home, them) && !isAttacked(pos, home - 1, them) && !isAttacked(pos, home - 2, them)) {
      moves.push(mk(home, home - 2, piece, 0, 0, false, 2));
    }
  }

  function genMoves(pos, capsOnly) {
    const b = pos.board;
    const us = pos.turn;
    const moves = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq];
      if (p === 0 || p * us < 0) continue;
      const t = p > 0 ? p : -p;
      if (t === PAWN) {
        const r = sq >> 3;
        const c = sq & 7;
        const fwd = sq - us * 8;
        const promoting = r === (us > 0 ? 1 : 6);
        if (b[fwd] === 0) {
          if (promoting) {
            for (const pr of PROMOTIONS) moves.push(mk(sq, fwd, p, 0, pr, false, 0));
          } else if (!capsOnly) {
            moves.push(mk(sq, fwd, p, 0, 0, false, 0));
            if (r === (us > 0 ? 6 : 1) && b[fwd - us * 8] === 0) moves.push(mk(sq, fwd - us * 8, p, 0, 0, false, 0));
          }
        }
        for (let dc = -1; dc <= 1; dc += 2) {
          const nc = c + dc;
          if (nc < 0 || nc > 7) continue;
          const to = fwd + dc;
          const target = b[to];
          if (target !== 0 && target * us < 0) {
            if (promoting) {
              for (const pr of PROMOTIONS) moves.push(mk(sq, to, p, target, pr, false, 0));
            } else {
              moves.push(mk(sq, to, p, target, 0, false, 0));
            }
          } else if (target === 0 && to === pos.ep) {
            moves.push(mk(sq, to, p, -us * PAWN, 0, true, 0));
          }
        }
        continue;
      }
      if (t === KNIGHT || t === KING) {
        const list = t === KNIGHT ? knightTargets[sq] : kingTargets[sq];
        for (let i = 0; i < list.length; i++) {
          const to = list[i];
          const target = b[to];
          if (target === 0) {
            if (!capsOnly) moves.push(mk(sq, to, p, 0, 0, false, 0));
          } else if (target * us < 0) {
            moves.push(mk(sq, to, p, target, 0, false, 0));
          }
        }
        if (t === KING && !capsOnly) addCastling(pos, sq, p, moves);
        continue;
      }
      const dFrom = t === BISHOP ? 4 : 0;
      const dTo = t === ROOK ? 4 : 8;
      for (let d = dFrom; d < dTo; d++) {
        const line = rays[sq][d];
        for (let i = 0; i < line.length; i++) {
          const to = line[i];
          const target = b[to];
          if (target === 0) {
            if (!capsOnly) moves.push(mk(sq, to, p, 0, 0, false, 0));
            continue;
          }
          if (target * us < 0) moves.push(mk(sq, to, p, target, 0, false, 0));
          break;
        }
      }
    }
    return moves;
  }

  function moveRook(b, m, us, undo) {
    const home = m.from;
    const from = m.castle === 1 ? home + 3 : home - 4;
    const to = m.castle === 1 ? home + 1 : home - 1;
    if (undo) {
      b[from] = us * ROOK;
      b[to] = 0;
    } else {
      b[to] = us * ROOK;
      b[from] = 0;
    }
  }

  function make(pos, m) {
    const b = pos.board;
    const us = pos.turn;
    const undo = { castle: pos.castle, ep: pos.ep, half: pos.half, full: pos.full, wk: pos.wk, bk: pos.bk };
    const type = m.piece > 0 ? m.piece : -m.piece;
    b[m.from] = 0;
    if (m.ep) b[m.to + us * 8] = 0;
    b[m.to] = m.promo ? us * m.promo : m.piece;
    if (m.castle) moveRook(b, m, us, false);
    if (type === KING) {
      if (us > 0) {
        pos.wk = m.to;
        pos.castle &= ~3;
      } else {
        pos.bk = m.to;
        pos.castle &= ~12;
      }
    }
    if (m.from === 63 || m.to === 63) pos.castle &= ~1;
    if (m.from === 56 || m.to === 56) pos.castle &= ~2;
    if (m.from === 7 || m.to === 7) pos.castle &= ~4;
    if (m.from === 0 || m.to === 0) pos.castle &= ~8;
    pos.ep = type === PAWN && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) >> 1 : -1;
    pos.half = type === PAWN || m.cap ? 0 : pos.half + 1;
    if (us < 0) pos.full++;
    pos.turn = -us;
    return undo;
  }

  function unmake(pos, m, undo) {
    const b = pos.board;
    const us = -pos.turn;
    pos.turn = us;
    b[m.from] = m.piece;
    b[m.to] = 0;
    if (m.ep) b[m.to + us * 8] = -us * PAWN;
    else if (m.cap) b[m.to] = m.cap;
    if (m.castle) moveRook(b, m, us, true);
    pos.castle = undo.castle;
    pos.ep = undo.ep;
    pos.half = undo.half;
    pos.full = undo.full;
    pos.wk = undo.wk;
    pos.bk = undo.bk;
  }

  function inCheck(pos) {
    return isAttacked(pos, pos.turn > 0 ? pos.wk : pos.bk, -pos.turn);
  }

  function legalMoves(pos, capsOnly) {
    const us = pos.turn;
    const out = [];
    const moves = genMoves(pos, capsOnly);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const undo = make(pos, m);
      if (!isAttacked(pos, us > 0 ? pos.wk : pos.bk, -us)) out.push(m);
      unmake(pos, m, undo);
    }
    return out;
  }

  function key(pos) {
    const b = pos.board;
    let s = '';
    for (let i = 0; i < 64; i++) s += String.fromCharCode(b[i] + 71);
    let ep = -1;
    if (pos.ep >= 0) {
      const us = pos.turn;
      const base = pos.ep + us * 8;
      const c = pos.ep & 7;
      if ((c > 0 && b[base - 1] === us * PAWN) || (c < 7 && b[base + 1] === us * PAWN)) ep = pos.ep;
    }
    return s + (pos.turn > 0 ? 'w' : 'b') + pos.castle + ',' + ep;
  }

  function insufficient(pos) {
    const minors = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = pos.board[sq];
      const t = p > 0 ? p : -p;
      if (t === 0 || t === KING) continue;
      if (t !== KNIGHT && t !== BISHOP) return false;
      minors.push({ t, shade: ((sq >> 3) + (sq & 7)) & 1 });
    }
    if (minors.length <= 1) return true;
    return minors.every(m => m.t === BISHOP && m.shade === minors[0].shade);
  }

  function status(pos, keys) {
    if (legalMoves(pos).length === 0) {
      return inCheck(pos)
        ? { over: true, type: 'checkmate', winner: -pos.turn }
        : { over: true, type: 'stalemate', winner: 0 };
    }
    if (insufficient(pos)) return { over: true, type: 'insufficient', winner: 0 };
    if (pos.half >= 100) return { over: true, type: 'fifty', winner: 0 };
    if (keys) {
      const k = key(pos);
      let n = 0;
      for (const x of keys) if (x === k) n++;
      if (n >= 3) return { over: true, type: 'repetition', winner: 0 };
    }
    return { over: false };
  }

  function evaluate(pos) {
    const b = pos.board;
    let score = 0;
    let wPieces = 0;
    let bPieces = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq];
      if (p === 0) continue;
      const white = p > 0;
      const t = white ? p : -p;
      if (t !== PAWN && t !== KING) {
        if (white) wPieces += VALUE[t];
        else bPieces += VALUE[t];
      }
    }
    const endgame = wPieces + bPieces <= 1300;
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq];
      if (p === 0) continue;
      const white = p > 0;
      const t = white ? p : -p;
      let v = VALUE[t];
      const center = centerScore[sq];
      if (t === PAWN) {
        const advance = white ? 6 - (sq >> 3) : (sq >> 3) - 1;
        v += advance * 6 + center * 2;
      } else if (t === KNIGHT) {
        v += center * 10;
      } else if (t === BISHOP) {
        v += center * 5;
      } else if (t === QUEEN) {
        v += center * 2;
      } else if (t === KING) {
        v += endgame ? center * 10 : -center * 6;
      }
      score += white ? v : -v;
    }
    if (bPieces === 0 && wPieces >= 500) score += mopUp(pos.wk, pos.bk);
    if (wPieces === 0 && bPieces >= 500) score -= mopUp(pos.bk, pos.wk);
    return pos.turn > 0 ? score : -score;
  }

  function mopUp(winnerKing, loserKing) {
    const dr = Math.abs((winnerKing >> 3) - (loserKing >> 3));
    const dc = Math.abs((winnerKing & 7) - (loserKing & 7));
    return 12 * (3 - centerScore[loserKing]) + 5 * (14 - dr - dc);
  }

  function orderScore(m) {
    let s = 0;
    if (m.cap) s += 10 * VALUE[m.cap > 0 ? m.cap : -m.cap] - VALUE[m.piece > 0 ? m.piece : -m.piece];
    if (m.promo) s += VALUE[m.promo];
    return s;
  }

  function order(moves) {
    for (const m of moves) m.score = orderScore(m);
    return moves.sort((a, b) => b.score - a.score);
  }

  function quiesce(pos, alpha, beta, ply, depth) {
    const checked = inCheck(pos);
    let best;
    let moves;
    if (checked) {
      moves = order(legalMoves(pos, false));
      if (moves.length === 0) return -MATE + ply;
      best = -INF;
    } else {
      best = evaluate(pos);
      if (best >= beta) return best;
      if (best > alpha) alpha = best;
      if (depth >= 6) return best;
      moves = order(legalMoves(pos, true));
    }
    if (depth >= 12) return evaluate(pos);
    for (const m of moves) {
      const undo = make(pos, m);
      const score = -quiesce(pos, -beta, -alpha, ply + 1, depth + 1);
      unmake(pos, m, undo);
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  function negamax(pos, depth, alpha, beta, ply) {
    if (depth <= 0) return quiesce(pos, alpha, beta, ply, 0);
    const moves = order(legalMoves(pos, false));
    if (moves.length === 0) return inCheck(pos) ? -MATE + ply : 0;
    let best = -INF;
    for (const m of moves) {
      const undo = make(pos, m);
      const score = -negamax(pos, depth - 1, -beta, -alpha, ply + 1);
      unmake(pos, m, undo);
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  function pickDepth(pos) {
    let count = 0;
    for (let i = 0; i < 64; i++) if (pos.board[i] !== 0) count++;
    if (count <= 6) return 5;
    if (count <= 12) return 4;
    return 3;
  }

  function think(pos, depth) {
    const moves = order(legalMoves(pos, false));
    if (moves.length === 0) return null;
    if (moves.length === 1) return moves[0];
    const searchDepth = depth || pickDepth(pos);
    const margin = 6;
    let best = -INF;
    let candidates = [];
    for (const m of moves) {
      const undo = make(pos, m);
      const score = -negamax(pos, searchDepth - 1, -INF, -(best - margin), 1);
      unmake(pos, m, undo);
      if (score > best - margin) {
        candidates.push({ m, score });
        if (score > best) best = score;
      }
    }
    candidates = candidates.filter(c => c.score >= best - margin);
    return candidates[Math.floor(Math.random() * candidates.length)].m;
  }

  return { START_FEN, fromFen, toFen, legalMoves, make, unmake, inCheck, key, status, think, squareName };
})();