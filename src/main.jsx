import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

const root = createRoot(document.getElementById('root'))

// 読み込みに失敗したとき（デプロイで古いファイルが消えたときなど）は再読み込みを促す
function showReload() {
  root.render(
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-lg font-bold text-ink">ページを再読み込みしてください</p>
      <button type="button" onClick={() => location.reload()} className="px-4 py-2 rounded-xl bg-lamp text-stage font-bold">
        再読み込み
      </button>
    </div>,
  )
}

// ?join= があればスマホの画面だけを載せる。ボードの画面と保存データは読まない
const join = new URLSearchParams(location.search).get('join')

if (join) {
  // Android の Chrome は、画面を下へなぞるとページを再読み込みする。打ちかけの答えが消えるので止める
  // Chrome 133 は body の指定だけを見る（html だけに付けても止まらなかった）。仕様どおり html を見るブラウザのために両方に付ける
  for (const el of [document.documentElement, document.body]) el.style.overscrollBehaviorY = 'none'
  import('./phone/PhoneApp.jsx')
    .then((mod) => {
      const PhoneApp = mod.default
      root.render(
        <StrictMode>
          <PhoneApp roomId={join} />
        </StrictMode>,
      )
    })
    .catch(showReload)
} else {
  Promise.all([import('./App.jsx'), import('./store/store.js'), import('./buzzer/storage.js')])
    .then(([appMod, { createBoardStore }, { loadBuzzerSettings }]) => {
      const App = appMod.default
      const store = createBoardStore({ buzzer: loadBuzzerSettings() })
      root.render(
        <StrictMode>
          <App store={store} />
        </StrictMode>,
      )
    })
    .catch(showReload)
}
