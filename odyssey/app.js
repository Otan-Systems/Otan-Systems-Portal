const CONTENT = {
  affiliation: [
    { title: 'Chess players', text: 'A strong, free opponent for training and analysis that runs on your own computer, with no account required.' },
    { title: 'Developers', text: 'An open UCI engine you can plug into chess apps, bots and tournament tools, or fork and build on.' },
    { title: 'Researchers and students', text: 'A complete, transparent example of how an NNUE engine is built: search, network, training data and testing.' },
    { title: 'Coaches and clubs', text: 'Engine analysis of student games and a sparring partner for training sessions, free to use and share.' },
    { title: 'Open-source community', text: 'Code and network weights are published on GitHub and Hugging Face, so anyone can check, improve and reuse them.' },
    { title: 'Otan Systems', text: 'Odyssey is a project by Otan Systems, built to show what a focused, specialized AI can do on everyday hardware.' }
  ],
  specs: [
    { title: 'Target strength', text: '3000+ Elo. Odyssey is still in development, so this is the goal, not a published rating.' },
    { title: 'Search', text: 'Alpha-beta search with Lazy SMP, which spreads the work across every CPU core.' },
    { title: 'Evaluation', text: 'NNUE, a compact neural network that judges positions fast enough to run on a CPU.' },
    { title: 'Protocol', text: 'UCI, so Odyssey works with Cutechess, Arena and other standard chess programs.' },
    { title: 'Training data', text: 'Positions from Lichess and Lc0 games, Stockfish evaluations, and Odyssey self-play with varied openings.' },
    { title: 'Weights', text: 'Published openly on Hugging Face and GitHub Releases.' }
  ],
  tech: [
    { title: 'C++17', text: 'The engine itself: bitboard move generation, search and network evaluation.' },
    { title: 'CMake', text: 'A single, reproducible build setup for compiling Odyssey from source.' },
    { title: 'PyTorch and CUDA', text: 'Training the evaluation network on the GPU.' },
    { title: 'Python', text: 'The data pipeline that turns game records into training positions.' },
    { title: 'Cutechess-cli', text: 'Automated matches and statistical testing to measure real playing strength.' },
    { title: 'JavaScript', text: 'This website and the simple bot behind its in-browser demo.' }
  ]
};

const Chess = (() => {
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

document.addEventListener('DOMContentLoaded', () => {
  const pages = document.getElementById('pages');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  buildCards();
  initFx();
  initMenu();
  initHero();
  initDemo();

  function buildCards() {
    document.querySelectorAll('[data-cards]').forEach(grid => {
      (CONTENT[grid.dataset.cards] || []).forEach(item => {
        const card = document.createElement('article');
        card.className = 'card fx';
        const title = document.createElement('h3');
        title.textContent = item.title;
        const text = document.createElement('p');
        text.textContent = item.text;
        card.append(title, text);
        grid.append(card);
      });
    });
  }

  function initFx() {
    document.querySelectorAll('.page').forEach(page => {
      page.querySelectorAll('.fx').forEach((el, i) => el.style.setProperty('--i', i));
    });
    const items = document.querySelectorAll('.fx');
    if (!('IntersectionObserver' in window)) {
      items.forEach(el => el.classList.add('in'));
      return;
    }
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => entry.target.classList.toggle('in', entry.isIntersecting));
    }, { root: pages, threshold: 0.15 });
    items.forEach(el => observer.observe(el));
  }

  function initMenu() {
    const button = document.getElementById('menuBtn');
    const menu = document.getElementById('menu');
    const links = Array.from(menu.querySelectorAll('a'));
    const sections = links.map(a => document.querySelector(a.getAttribute('href')));

    function setOpen(open) {
      menu.classList.toggle('open', open);
      button.setAttribute('aria-expanded', String(open));
      button.setAttribute('aria-label', open ? 'Close sections menu' : 'Open sections menu');
    }

    function highlight() {
      const y = pages.scrollTop + pages.clientHeight * 0.4;
      let active = 0;
      sections.forEach((section, i) => {
        if (section.offsetTop <= y) active = i;
      });
      links.forEach((a, i) => {
        a.classList.toggle('active', i === active);
        if (i === active) a.setAttribute('aria-current', 'true');
        else a.removeAttribute('aria-current');
      });
    }

    button.addEventListener('click', event => {
      event.stopPropagation();
      setOpen(!menu.classList.contains('open'));
    });
    document.addEventListener('click', event => {
      if (!menu.contains(event.target)) setOpen(false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menu.classList.contains('open')) {
        setOpen(false);
        button.focus();
      }
    });
    links.forEach((a, i) => {
      a.addEventListener('click', event => {
        event.preventDefault();
        sections[i].scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
        setOpen(false);
      });
    });
    pages.addEventListener('scroll', () => requestAnimationFrame(highlight), { passive: true });
    highlight();

    document.querySelectorAll('[data-placeholder]').forEach(a => {
      a.addEventListener('click', event => event.preventDefault());
    });
  }

  function initHero() {
    const iso = document.getElementById('iso');
    const home = document.getElementById('home');
    let angle = 45;
    let timer = null;

    function turn() {
      angle += 90;
      iso.style.setProperty('--a', angle + 'deg');
    }

    function start() {
      if (timer || reduceMotion.matches) return;
      turn();
      timer = setInterval(turn, 1000);
    }

    function stop() {
      clearInterval(timer);
      timer = null;
    }

    if (!('IntersectionObserver' in window)) {
      start();
      return;
    }
    new IntersectionObserver(entries => {
      if (entries[0].isIntersecting) start();
      else stop();
    }, { root: pages, threshold: 0.1 }).observe(home);
  }

  function initDemo() {
    const NS = 'http://www.w3.org/2000/svg';
    const STORE_KEY = 'odyssey.demo.v1';
    const RESET_DELAY = 3000;
    const PIECE_IDS = ['', 'pc-p', 'pc-n', 'pc-b', 'pc-r', 'pc-q', 'pc-k'];
    const PIECE_NAMES = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
    const wrap = document.getElementById('boardWrap');
    const boardEl = document.getElementById('board');
    const statusEl = document.getElementById('status');
    const squares = [];
    let pos = null;
    let keys = [];
    let last = null;
    let overAt = 0;
    let result = { over: false };
    let selected = -1;
    let targets = [];
    let busy = false;
    let countdown = null;

    wrap.style.setProperty('--wood', woodImage(7));
    buildLabels();
    buildSquares();
    restore();

    function woodImage(seed) {
      let s = seed >>> 0;
      const rnd = () => {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">';
      for (let i = 0; i < 30; i++) {
        const w = 1.4 + rnd() * 2.2;
        const h = 8 + rnd() * 52;
        svg += `<rect x="${(rnd() * 200).toFixed(1)}" y="${(rnd() * 200).toFixed(1)}" width="${w.toFixed(2)}" height="${h.toFixed(1)}" rx="0.8" fill="#4a3a26" opacity="${(0.28 + rnd() * 0.4).toFixed(2)}"/>`;
      }
      svg += '</svg>';
      return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    }

    function buildLabels() {
      const letters = 'ABCDEFGH';
      const fill = (cls, items) => {
        const el = wrap.querySelector('.' + cls);
        items.forEach(text => {
          const span = document.createElement('span');
          span.textContent = text;
          el.append(span);
        });
      };
      const numbers = [8, 7, 6, 5, 4, 3, 2, 1];
      fill('lbl-top', letters.split(''));
      fill('lbl-bottom', letters.split(''));
      fill('lbl-left', numbers);
      fill('lbl-right', numbers);
    }

    function buildSquares() {
      for (let sq = 0; sq < 64; sq++) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'sq ' + (((sq >> 3) + (sq & 7)) % 2 === 0 ? 'light' : 'dark');
        el.style.setProperty('--bx', Math.floor(Math.random() * 100) + '%');
        el.style.setProperty('--by', Math.floor(Math.random() * 100) + '%');
        el.addEventListener('click', () => onSquare(sq));
        squares.push(el);
        boardEl.append(el);
      }
    }

    function newGame() {
      pos = Chess.fromFen(Chess.START_FEN);
      keys = [Chess.key(pos)];
      last = null;
      overAt = 0;
      result = { over: false };
      selected = -1;
      targets = [];
      busy = false;
    }

    function save() {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ fen: Chess.toFen(pos), keys, last, overAt }));
      } catch {
        return;
      }
    }

    function restore() {
      let data = null;
      try {
        data = JSON.parse(localStorage.getItem(STORE_KEY));
      } catch {
        data = null;
      }
      let loaded = false;
      if (data && typeof data.fen === 'string' && Array.isArray(data.keys)) {
        try {
          const p = Chess.fromFen(data.fen);
          if (p.wk >= 0 && p.bk >= 0) {
            pos = p;
            keys = data.keys;
            last = Array.isArray(data.last) ? data.last : null;
            overAt = Number(data.overAt) || 0;
            loaded = true;
          }
        } catch {
          loaded = false;
        }
      }
      if (!loaded) newGame();
      result = Chess.status(pos, keys);
      selected = -1;
      targets = [];
      busy = false;
      if (result.over) overAt = overAt || Date.now();
      else overAt = 0;
      render();
      if (result.over) startCountdown();
      else if (pos.turn < 0) botTurn();
    }

    function endText(r) {
      if (r.type === 'checkmate') return r.winner > 0 ? 'Checkmate. You win.' : 'Checkmate. Odyssey wins.';
      if (r.type === 'stalemate') return 'Stalemate. The game is a draw.';
      if (r.type === 'insufficient') return 'Draw: neither side has enough material to win.';
      if (r.type === 'fifty') return 'Draw: 50 moves without a capture or pawn move.';
      return 'Draw: the same position appeared three times.';
    }

    function updateStatus() {
      let text;
      if (result.over) {
        const seconds = Math.max(1, Math.ceil((RESET_DELAY - (Date.now() - overAt)) / 1000));
        text = `${endText(result)} New game in ${seconds}…`;
      } else if (busy || pos.turn < 0) {
        text = 'Odyssey is thinking…';
      } else {
        text = Chess.inCheck(pos) ? 'Check. Your move.' : 'Your move.';
      }
      if (statusEl.textContent !== text) statusEl.textContent = text;
    }

    function pieceSvg(p) {
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 45 45');
      svg.setAttribute('class', 'pc ' + (p > 0 ? 'w' : 'b'));
      svg.setAttribute('aria-hidden', 'true');
      const use = document.createElementNS(NS, 'use');
      use.setAttribute('href', '#' + PIECE_IDS[Math.abs(p)]);
      svg.append(use);
      return svg;
    }

    function render() {
      const destinations = new Set(targets.map(m => m.to));
      const checkSquare = Chess.inCheck(pos) ? (pos.turn > 0 ? pos.wk : pos.bk) : -1;
      squares.forEach((el, sq) => {
        const p = pos.board[sq];
        el.classList.toggle('sel', sq === selected);
        el.classList.toggle('last', !!last && (sq === last[0] || sq === last[1]));
        el.classList.toggle('dest', destinations.has(sq) && p === 0);
        el.classList.toggle('cap', destinations.has(sq) && p !== 0);
        el.classList.toggle('check', sq === checkSquare);
        if (el.dataset.p !== String(p)) {
          el.dataset.p = String(p);
          el.replaceChildren();
          if (p !== 0) el.append(pieceSvg(p));
        }
        const name = Chess.squareName(sq);
        el.setAttribute('aria-label', p === 0 ? name : `${name}, ${p > 0 ? 'white' : 'black'} ${PIECE_NAMES[Math.abs(p)]}`);
      });
      updateStatus();
    }

    function afterMove() {
      result = Chess.status(pos, keys);
      if (result.over) overAt = Date.now();
      save();
      render();
      if (result.over) startCountdown();
      else if (pos.turn < 0) botTurn();
    }

    function apply(m) {
      Chess.make(pos, m);
      keys.push(Chess.key(pos));
      last = [m.from, m.to];
      selected = -1;
      targets = [];
      busy = false;
      afterMove();
    }

    function botTurn() {
      busy = true;
      updateStatus();
      setTimeout(() => {
        const m = Chess.think(pos);
        if (m) apply(m);
        else busy = false;
      }, 500);
    }

    function startCountdown() {
      clearInterval(countdown);
      const tick = () => {
        const left = RESET_DELAY - (Date.now() - overAt);
        if (left <= 0) {
          clearInterval(countdown);
          wrap.classList.remove('clearing');
          newGame();
          save();
          render();
          return;
        }
        wrap.classList.toggle('clearing', left < 350);
        updateStatus();
      };
      countdown = setInterval(tick, 200);
      tick();
    }

    function onSquare(sq) {
      if (busy || result.over || pos.turn < 0) return;
      if (selected >= 0 && sq !== selected) {
        const move = targets.find(m => m.to === sq && (!m.promo || m.promo === 5));
        if (move) {
          apply(move);
          return;
        }
      }
      if (pos.board[sq] > 0 && sq !== selected) {
        selected = sq;
        targets = Chess.legalMoves(pos).filter(m => m.from === sq);
      } else {
        selected = -1;
        targets = [];
      }
      render();
    }
  }
});