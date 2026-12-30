import { createSignal } from 'solid-js'
import { exportCharacter } from './lib/exporter'
import s from './widget.module.css'

export const Widget = () => {
  const [open, setOpen] = createSignal(false)
  const [scale, setScale] = createSignal(1)
  const [separateBase, setSeparateBase] = createSignal(false)
  const [filename, setFilename] = createSignal('hero')
  const [detail, setDetail] = createSignal(false)

  const handleToggle = () => setOpen(!open())

  const handleExport = (e: Event) => {
    e.preventDefault()

    exportCharacter({
      scale: 10 * scale(),
      filename: filename(),
      separateBase: separateBase(),
      detail: detail(),
    })
  }

  return (
    <div id="heroforge-exporter" class={s.root} classList={{ [s.open]: open() }}>
      <div class={s.header}>
        <div class={s.title}>HeroForge Exporter</div>
        <button type="button" class={s.toggle} onClick={handleToggle}>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <title>Maximize</title>
            <path d="m18 15-6-6-6 6" />
          </svg>
        </button>
      </div>
      <div class={s.content}>
        <div class={s.field}>
          <label for="scale">Scale</label>
          <input
            class={s.input}
            type="number"
            min={0.1}
            max={5}
            step={0.1}
            id="scale"
            value={scale()}
            onInput={(e) => setScale(Number((e.target as HTMLInputElement).value))}
          />
        </div>
        <div class={s.field}>
          <label for="detail">Surface detail</label>
          <select
            class={s.input}
            id="detail"
            value={detail() ? 'high' : 'off'}
            onInput={(e) => setDetail((e.target as HTMLSelectElement).value === 'high')}
          >
            <option value="off">Off (original mesh)</option>
            <option value="high">High (large file)</option>
          </select>
        </div>
        <div class={s.field}>
          <label for="filename">Filename</label>
          <input
            class={s.input}
            type="text"
            id="filename"
            value={filename()}
            onInput={(e) => setFilename((e.target as HTMLInputElement).value)}
          />
        </div>
        <div classList={{ [s.field]: true, [s.row]: true }}>
          <label for="separateBase">Separate base</label>
          <div class={s.checkbox}>
            <input
              type="checkbox"
              id="separateBase"
              checked={separateBase()}
              onInput={(e) => setSeparateBase((e.target as HTMLInputElement).checked)}
            />
          </div>
        </div>
        <input class={s.button} type="submit" value="Export" onClick={handleExport} />
      </div>
    </div>
  )
}
