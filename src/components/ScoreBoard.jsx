import { useState, useRef, useLayoutEffect } from 'react';
import { ArrowDownUp } from 'lucide-react';
import PlayerCard from './PlayerCard.jsx';
import { comparePlayers, getRule, topZone } from '../rules/index.js';
import QuestionBar from './QuestionBar.jsx';

// 並びが変わったら、カードを前の位置から今の位置へ滑らせる（FLIP）
// layoutKey が変わったときだけ動かす。位置は毎回の描画のあとに覚えておく（外から変わる段の移りにも効くように）
// 位置は箱の左上からの距離で持つ（ページを巻いても、上の段の高さが変わってもずれない）
function useFlipAnimation(containerRef, layoutKey) {
  const last = useRef({ key: layoutKey, pos: {} });

  useLayoutEffect(() => {
    const box = containerRef.current;
    if (!box) return;
    const base = box.getBoundingClientRect();
    const cards = [...box.querySelectorAll('[data-player-id]')];
    const pos = {};
    for (const card of cards) {
      const r = card.getBoundingClientRect();
      pos[card.dataset.playerId] = { x: r.left - base.left, y: r.top - base.top };
    }
    const prev = last.current;
    last.current = { key: layoutKey, pos };
    if (prev.key === layoutKey) return;

    for (const card of cards) {
      const id = card.dataset.playerId;
      const old = prev.pos[id];
      if (!old) continue;
      const dx = old.x - pos[id].x;
      const dy = old.y - pos[id].y;
      if (dx === 0 && dy === 0) continue;

      // Invert: instantly move back to old position
      card.style.transform = `translate(${dx}px, ${dy}px)`;
      card.style.transition = 'none';

      // Play: let CSS transition animate to natural position
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          card.style.transform = '';
          card.style.transition = 'transform 350ms cubic-bezier(0.25, 0.46, 0.45, 0.94)';
          card.addEventListener(
            'transitionend',
            () => { card.style.transition = ''; },
            { once: true }
          );
        });
      });
    }
  });
}

export default function ScoreBoard({ players, rule, questionNo, answeringId = null, buzzOrder = null, boardOf = null, scoring = false, dispatch, onWinner }) {
  const dragFromRef = useRef(null);
  const [dragFrom, setDragFrom] = useState(null);
  const [insertAt, setInsertAt] = useState(null);
  // 挿入位置の縦線を出すカードと側。段があると players の隣が別の段にいることがあるので、番号とは別に持つ
  const [line, setLine] = useState(null);
  const [sortedByScore, setSortedByScore] = useState(false);
  const boardRef = useRef(null);

  const displayPlayers = sortedByScore
    ? [...players].sort((a, b) => comparePlayers(rule, a, b))
    : players;

  // 通過席のような上の段があるルールでは、段ごとに分けて並べる。並べ替えの番号はいつも players の中の位置で扱う
  const zone = topZone(rule);
  const groups = zone
    ? [
      { key: 'top', label: zone.label, note: zone.note, list: displayPlayers.filter(zone.has) },
      { key: 'rest', label: zone.rest, note: null, list: displayPlayers.filter((p) => !zone.has(p)) },
    ]
    : [{ key: 'all', label: null, note: null, list: displayPlayers }];
  const indexById = new Map(players.map((p, i) => [p.id, i]));
  useFlipAnimation(boardRef, `${sortedByScore}|${zone ? groups[0].list.map((p) => p.id).join(',') : ''}`);

  // 問題番号の帯（白）の上に載るときと、帯が無いときで地の色を変える
  const onBand = Boolean(getRule(rule.id).usesQuestions);

  const handleSortToggle = () => {
    setSortedByScore((v) => !v);
  };

  if (players.length === 0) {
    return (
      <div>
        <QuestionBar rule={rule} players={players} questionNo={questionNo} dispatch={dispatch} />
        <div className="flex flex-col items-center justify-center py-20 text-ink-dim rounded-2xl border border-dashed border-panel-edge">
          <p className="text-lg font-medium">プレイヤーがいません</p>
          <p data-share-hide className="text-sm mt-1">「プレイヤーを追加」ボタンから追加してください</p>
        </div>
      </div>
    );
  }

  const handleDragStart = (index) => {
    dragFromRef.current = index;
    setDragFrom(index);
  };

  const handleDragOver = (e, index, id) => {
    e.preventDefault();
    if (dragFromRef.current === null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const insertBefore = e.clientX < rect.left + rect.width / 2;
    setInsertAt(insertBefore ? index : index + 1);
    setLine({ id, side: insertBefore ? 'left' : 'right' });
  };

  const handleDrop = () => {
    const from = dragFromRef.current;
    if (from !== null && insertAt !== null && insertAt !== from && insertAt !== from + 1) {
      const to = insertAt > from ? insertAt - 1 : insertAt;
      dispatch({ type: 'player/reorder', payload: { from, to } });
    }
    dragFromRef.current = null;
    setDragFrom(null);
    setInsertAt(null);
    setLine(null);
  };

  const handleDragEnd = () => {
    dragFromRef.current = null;
    setDragFrom(null);
    setInsertAt(null);
    setLine(null);
  };

  return (
    <div>
      {/* 得点順は、問題番号とスルーの行の右に並べる（試合中に使う操作を得点板のすぐ上の1行にまとめる） */}
      <QuestionBar rule={rule} players={players} questionNo={questionNo} dispatch={dispatch} paused={scoring}>
        <button
          type="button"
          onClick={handleSortToggle}
          aria-pressed={sortedByScore}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-semibold transition-colors ${
            sortedByScore
              ? 'bg-lamp text-stage hover:bg-lamp/85'
              : onBand ? 'bg-panel-edge/60 text-ink hover:bg-panel-edge' : 'bg-panel text-ink hover:bg-panel-edge'
          }`}
          title={sortedByScore ? '元の順序に戻す' : '得点が高い順に並び替え'}
        >
          <ArrowDownUp size={15} />
          {sortedByScore ? '元の順序に戻す' : '得点順'}
        </button>
      </QuestionBar>

      <div ref={boardRef}>
        {groups.map((g) => (
          <section
            key={g.key}
            className={zone ? `rounded-2xl border-2 p-3 ${g.key === 'top' ? 'mb-4 border-lamp/50 bg-lamp/5' : 'border-transparent'}` : ''}
          >
            {g.label && (
              <p className="mb-3 flex items-baseline gap-2">
                <span className={`text-base font-bold ${g.key === 'top' ? 'text-lamp' : 'text-ink-dim'}`}>{g.label}</span>
                {g.note && <span className="text-sm text-ink-dim">{g.note}</span>}
              </p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {g.list.map((player, at) => {
                const index = indexById.get(player.id);
                const showLeftLine = !sortedByScore && line?.id === player.id && line.side === 'left';
                const showRightLine = !sortedByScore && line?.id === player.id && line.side === 'right';

                return (
                  <div
                    key={player.id}
                    data-player-id={player.id}
                    draggable={!sortedByScore}
                    onDragStart={!sortedByScore ? () => handleDragStart(index) : undefined}
                    onDragOver={!sortedByScore ? (e) => handleDragOver(e, index, player.id) : undefined}
                    onDrop={!sortedByScore ? handleDrop : undefined}
                    onDragEnd={!sortedByScore ? handleDragEnd : undefined}
                    className={`relative rounded-2xl transition-opacity ${
                      !sortedByScore ? 'cursor-grab active:cursor-grabbing' : ''
                    } ${dragFrom === index ? 'opacity-40' : ''}`}
                  >
                    {/* 挿入位置の縦線: カードとカードの間のgap中央に配置 */}
                    {showLeftLine && (
                      <div
                        className="absolute top-0 h-full w-0.5 bg-lamp rounded-full z-30 pointer-events-none"
                        style={{ left: at === 0 ? 2 : -9 }}
                      />
                    )}
                    {showRightLine && (
                      <div
                        className="absolute top-0 h-full w-0.5 bg-lamp rounded-full z-30 pointer-events-none"
                        style={{ right: at === g.list.length - 1 ? 2 : -9 }}
                      />
                    )}
                    <PlayerCard player={player} players={players} rule={rule} questionNo={questionNo} answering={player.id === answeringId} order={buzzOrder?.[player.id] ?? null} board={boardOf?.(player.id) ?? null} dispatch={dispatch} isSorting={sortedByScore} onWinner={() => onWinner(player)} />
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
