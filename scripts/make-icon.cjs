/**
 * Gera build/icon.ico a partir de um desenho HTML, sem dependência externa.
 *
 * Renderiza o ícone no próprio Electron em vários tamanhos, captura cada um
 * como PNG e monta o container .ico (que, a partir do Vista, aceita entradas
 * comprimidas em PNG).
 *
 * Uso: npx electron scripts/make-icon.cjs
 */

const { app, BrowserWindow } = require('electron')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const SIZES = [256, 128, 64, 48, 32, 16]
const OUT = join(__dirname, '..', 'build')

const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;background:transparent;}
  svg{display:block}
</style></head><body>
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="fundo" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2f6bf0"/>
      <stop offset="1" stop-color="#15328f"/>
    </linearGradient>
  </defs>

  <rect x="8" y="8" width="240" height="240" rx="52" fill="url(#fundo)"/>

  <!-- presilha do crachá -->
  <rect x="104" y="30" width="48" height="16" rx="8" fill="#ffffff" opacity="0.92"/>

  <!-- crachá -->
  <rect x="52" y="60" width="152" height="150" rx="20" fill="#ffffff"/>

  <!-- foto / avatar -->
  <circle cx="98" cy="104" r="21" fill="#2f6bf0"/>
  <path d="M71 146c0-14 12-23 27-23s27 9 27 23z" fill="#2f6bf0"/>

  <!-- linhas de dados -->
  <rect x="136" y="92" width="48" height="11" rx="5.5" fill="#15328f"/>
  <rect x="136" y="112" width="34" height="9" rx="4.5" fill="#9bb2e8"/>

  <!-- linha da etiqueta impressa -->
  <rect x="72" y="166" width="112" height="12" rx="6" fill="#15328f"/>
  <rect x="72" y="186" width="74" height="10" rx="5" fill="#9bb2e8"/>
</svg>
</body></html>`

function buildIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)

  const directory = Buffer.alloc(16 * images.length)
  let offset = header.length + directory.length

  images.forEach((image, index) => {
    const entry = index * 16
    directory.writeUInt8(image.size >= 256 ? 0 : image.size, entry)
    directory.writeUInt8(image.size >= 256 ? 0 : image.size, entry + 1)
    directory.writeUInt8(0, entry + 2)
    directory.writeUInt8(0, entry + 3)
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(image.data.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += image.data.length
  })

  return Buffer.concat([header, directory, ...images.map((image) => image.data)])
}

async function run() {
  mkdirSync(OUT, { recursive: true })

  const scratch = mkdtempSync(join(tmpdir(), 'cred-icon-'))
  const page = join(scratch, 'icon.html')
  writeFileSync(page, html, 'utf8')

  const window = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: 256,
    height: 256,
    transparent: true,
    frame: false,
    webPreferences: { backgroundThrottling: false, sandbox: true }
  })

  await window.loadFile(page)
  await window.webContents.executeJavaScript(
    'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
    true
  )
  await new Promise((resolve) => setTimeout(resolve, 150))

  // Um único desenho a 256 px; os demais tamanhos saem por redimensionamento.
  const master = await window.webContents.capturePage()
  writeFileSync(join(OUT, 'icon.png'), master.toPNG())

  const images = SIZES.map((size) => ({
    size,
    data: master.resize({ width: size, height: size, quality: 'best' }).toPNG()
  }))

  window.destroy()

  const ico = buildIco(images)
  writeFileSync(join(OUT, 'icon.ico'), ico)
  console.log(`icon.ico gerado com ${images.length} tamanhos (${ico.length} bytes) em ${OUT}`)
  app.exit(0)
}

app.whenReady().then(run).catch((error) => {
  console.error('Falha ao gerar o ícone:', error)
  app.exit(1)
})
