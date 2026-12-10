import { useState, useRef, useLayoutEffect } from 'react';
import { ArrowDownUp } from 'lucide-react';
import PlayerCard from './PlayerCard.jsx';
import { comparePlayers, getRule } from '../rules/index.js';
import QuestionBar from './QuestionBar.jsx';

function useFlipAnimation(containerRef, trigger) {
  const prevPositions = useRef({});

  const capture = () => {
    const cards = containerRef.current?.querySelectorAll('[data-player-id]') ?? [];
    prevPositions.current = Object.fromEntries(
      [...cards].map((card) => {
        const rect = card.getBoundingClientRect();
        return [card.dataset.playerId, { x: rect.left, y: rect.top }];
      })
    );
  };

  // FLIP - Last → Invert → Play
  useLayoutEffect(() => {
    if (!containerRef.current || Object.keys(prevPositions.current).length === 0) return;

    const cards = containerRef.current.querySelectorAll('[data-player-id]');
    cards.forEach((card) => {
      const id = card.dataset.playerId;
      const old = prevPositions.current[id];
      if (!old) return;

      const newRect = card.getBoundingClientRect();
      const dx = old.x - newRect.left;
      const dy = old.y - newRect.top;
      if (dx === 0 && dy === 0) return;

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
    });

    prevPositions.current = {};
  }, [trigger]); // eslint-disable-line react-hooks/exhaustive-deps

  return { capture };
}

export default function ScoreBoard({ players, rule, questionNo, answeringId = null, buzzOrder = null, dispatch, onWinner }) {
  const dragFromRef = useRef(null);
  const [dragFrom, setDragFrom] = useState(null);
  const [insertAt, setInsertAt] = useState(null);
  const [sortedByScore, setSortedByScore] = useState(false);
  const gridRef = useRef(null);
  const { capture } = useFlipAnimation(gridRef, sortedByScore);

  const displayPlayers = sortedByScore
    ? [...players].sort((a, b) => comparePlayers(rule, a, b))
    : players;

  // 問題番号の帯（白）の上に載るときと、帯が無いときで地の色を変える
  const onBand = Boolean(getRule(rule.id).usesQuestions);

  const handleSortToggle = () => {
    // FLIP - First: record current positions before state update
    capture();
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

  const handleDragOver = (e, index) => {
    e.preventDefault();
    if (dragFromRef.current === null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const insertBefore = e.clientX < rect.left + rect.width / 2;
    setInsertAt(insertBefore ? index : index + 1);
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
  };

  const handleDragEnd = () => {
    dragFromRef.current = null;
    setDragFrom(null);
    setInsertAt(null);
  };

  return (
    <div>
      {/* 得点順は、問題番号とスルーの行の右に並べる（試合中に使う操作を得点板のすぐ上の1行にまとめる） */}
      <QuestionBar rule={rule} players={players} questionNo={questionNo} dispatch={dispatch}>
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

      <div ref={gridRef} className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
        {displayPlayers.map((player, index) => {
          const isFirst = index === 0;
          const isLast = index === displayPlayers.length - 1;
          const showLeftLine = !sortedByScore && insertAt === index;
          const showRightLine = !sortedByScore && insertAt === displayPlayers.length && isLast;

          return (
            <div
              key={player.id}
              data-player-id={player.id}
              draggable={!sortedByScore}
              onDragStart={!sortedByScore ? () => handleDragStart(index) : undefined}
              onDragOver={!sortedByScore ? (e) => handleDragOver(e, index) : undefined}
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
                  style={{ left: isFirst ? 2 : -9 }}
                />
              )}
              {showRightLine && (
                <div
                  className="absolute top-0 right-0.5 h-full w-0.5 bg-lamp rounded-full z-30 pointer-events-none"
                />
              )}
              <PlayerCard player={player} players={players} rule={rule} questionNo={questionNo} answering={player.id === answeringId} order={buzzOrder?.[player.id] ?? null} dispatch={dispatch} isSorting={sortedByScore} onWinner={() => onWinner(player)} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
