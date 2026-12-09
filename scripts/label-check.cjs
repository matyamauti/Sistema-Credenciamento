/**
 * Verificação automatizada da geometria da etiqueta — sem impressora.
 *
 * Renderiza a página da etiqueta no Electron e gera PDFs de duas formas:
 *
 *  A) `preferCSSPageSize: true` — o tamanho do PDF vem da regra
 *     `@page { size: Wmm Hmm }` da própria etiqueta. É exatamente a regra que o
 *     driver do Windows também consome, então validá-la aqui elimina a dúvida
 *     sobre o nosso lado do caminho de impressão.
 *  B) `pageSize` explícito em polegadas — confirma o mesmo resultado por outro
 *     caminho.
 *
 * O MediaBox do PDF é medido em pontos PostScript (1/72 pol) e comparado com o
 * tamanho em mm pedido. Também salva um PNG de cada caso para inspeção visual
 * e registra o ajuste de fonte de nomes curtos, longos e de termo único.
 *
 * Uso: npx electron scripts/label-check.cjs
 */

const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const jsQR = require('jsqr')

const PT_PER_MM = 72 / 25.4
const PX_PER_MM = 96 / 25.4
const TOLERANCE_MM = 0.5

const OUT_DIR = join(__dirname, '..', 'out', 'label-check')
const LABEL_PAGE = join(__dirname, '..', 'out', 'renderer', 'label.html')

const CASES = [
  {
    id: '01-nome-curto',
    descricao: 'Nome curto, com empresa e cargo',
    expectedQr: 'https://wa.me/5511998765432',
    payload: {
      fullName: 'Ana Lima',
      company: 'Acme',
      jobTitle: 'Analista',
      phone: '011998765432',
      widthMm: 80,
      heightMm: 50,
      paddingMm: 2,
      nameScale: 1
    }
  },
  {
    id: '02-nome-tipico',
    descricao: 'Nome típico de evento',
    expectedQr: 'https://wa.me/5511987654321',
    payload: {
      fullName: 'Maria Aparecida Souza',
      company: 'Acme Participações S.A.',
      jobTitle: 'Gerente de Marketing',
      phone: '11987654321',
      widthMm: 80,
      heightMm: 50,
      paddingMm: 2,
      nameScale: 1
    }
  },
  {
    id: '03-nome-muito-longo',
    descricao: 'Nome longo em caixa alta com empresa e cargo longos',
    expectedName: 'Maria Aparecida de Souza Albuquerque Gonçalves Pereira',
    expectedQr: 'https://wa.me/551134567890',
    payload: {
      fullName: 'MARIA APARECIDA DE SOUZA ALBUQUERQUE GONÇALVES PEREIRA',
      company: 'Instituto Brasileiro de Desenvolvimento Empreendedor',
      jobTitle: 'Coordenadora de Projetos Estratégicos',
      phone: '+55 (11) 3456-7890',
      widthMm: 80,
      heightMm: 50,
      paddingMm: 2,
      nameScale: 1
    }
  },
  {
    id: '04-termo-unico-longo',
    descricao: 'Termo único longo (sem espaço para quebrar)',
    payload: {
      fullName: 'Wolfeschlegelsteinhausenbergerdorff Silva',
      company: 'Acme',
      jobTitle: '',
      widthMm: 80,
      heightMm: 50,
      paddingMm: 2,
      nameScale: 1
    }
  },
  {
    id: '05-sem-empresa-nem-cargo',
    descricao: 'Campos opcionais vazios (nome centralizado e maior)',
    payload: {
      fullName: 'João Pedro Alves',
      company: '',
      jobTitle: '',
      widthMm: 80,
      heightMm: 50,
      paddingMm: 2,
      nameScale: 1
    }
  },
  {
    id: '06-linhas-de-larguras-diferentes',
    descricao: 'Nome e empresa com linhas de comprimentos diferentes',
    payload: {
      fullName: 'Ana do Nascimento Ponte Gonçalves de Albuquerque',
      company: 'MEI Cooperativa Intermunicipal de Desenvolvimento',
      jobTitle: 'Diretora',
      widthMm: 80,
      heightMm: 50,
      paddingMm: 2,
      nameScale: 1
    }
  },
  {
    id: '07-etiqueta-teste',
    descricao: 'Etiqueta de teste com réguas de 10 mm',
    expectedQr: 'https://wa.me/12025550142',
    payload: {
      fullName: 'Maria Aparecida Souza',
      company: 'Empresa de Teste Ltda',
      jobTitle: 'Gerente de Operações',
      phone: '+12025550142',
      widthMm: 80,
      heightMm: 50,
      paddingMm: 2,
      nameScale: 1,
      rulers: true
    }
  },
  {
    id: '08-limites-do-cadastro',
    descricao: 'Nome, empresa e cargo nos limites de caracteres',
    expectedQr: 'https://wa.me/120255501420123',
    payload: {
      fullName: `${'W'.repeat(60)} ${'S'.repeat(60)}`,
      company: 'Instituto Brasileiro de Desenvolvimento Empreendedor e Formação de Novas Lideranças'.padEnd(90, 'X'),
      jobTitle: 'Coordenadora Sênior de Comunicação e Desenvolvimento de Projetos Estratégicos'.padEnd(90, 'X'),
      phone: '+120255501420123',
      widthMm: 80,
      heightMm: 50,
      paddingMm: 2,
      nameScale: 1
    }
  }
]

const testLabel = CASES.find(({ payload }) => payload.rulers).payload
for (const [id, printerOffsetXmm] of [['09-ajuste-direita', 2.5], ['10-ajuste-esquerda', -5]]) {
  CASES.push({
    id,
    descricao: 'Etiqueta de teste com compensação lateral da impressora',
    expectedQr: 'https://wa.me/12025550142',
    payload: { ...testLabel, printerOffsetXmm }
  })
}
CASES.push({
  id: '11-ajuste-4barcode',
  descricao: 'Compensação da térmica 4BARCODE 3B-320B',
  expectedQr: 'https://wa.me/12025550142',
  payload: {
    ...testLabel,
    fullName: 'Laura Reis',
    company: 'Horizonte Publicidade',
    jobTitle: 'Jornalista',
    rulers: false,
    printerOffsetXmm: -2.5
  }
})

function measureMediaBox(pdf) {
  const text = pdf.toString('latin1')
  const match = /MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/.exec(text)
  if (!match) return null
  const widthPt = Number(match[3]) - Number(match[1])
  const heightPt = Number(match[4]) - Number(match[2])
  return {
    widthMm: Math.round((widthPt / PT_PER_MM) * 100) / 100,
    heightMm: Math.round((heightPt / PT_PER_MM) * 100) / 100
  }
}

function near(actual, expected) {
  return Math.abs(actual - expected) <= TOLERANCE_MM
}

async function run() {
  mkdirSync(OUT_DIR, { recursive: true })

  const window = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: 600,
    height: 400,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })

  await window.loadFile(LABEL_PAGE)
  const ready = await window.webContents.executeJavaScript('window.__labelReady === true', true)
  if (!ready) throw new Error('A página da etiqueta não expôs __renderLabel')

  const results = []

  for (const testCase of CASES) {
    const { payload } = testCase
    window.setContentSize(
      Math.max(1, Math.ceil(payload.widthMm * PX_PER_MM)),
      Math.max(1, Math.ceil(payload.heightMm * PX_PER_MM))
    )

    const fit = await window.webContents.executeJavaScript(
      `window.__renderLabel(${JSON.stringify(payload)})`,
      true
    )
    const layout = await window.webContents.executeJavaScript(`(() => {
      const sheet = document.getElementById('sheet').getBoundingClientRect()
      const group = document.getElementById('layout').getBoundingClientRect()
      const content = document.getElementById('content').getBoundingClientRect()
      const qr = document.getElementById('qr')
      const qrBox = qr.getBoundingClientRect()
      const fields = ['name', 'company', 'role'].map(id => document.getElementById(id))
        .filter(field => !field.hidden)
      const styles = fields.map(field => getComputedStyle(field))
      const boxes = fields.map(field => field.getBoundingClientRect())
      const lines = fields.flatMap(field => {
        const range = document.createRange()
        range.selectNodeContents(field)
        return [...range.getClientRects()]
      })
      const padding = ${payload.paddingMm * PX_PER_MM}
      const xOffset = ${(payload.printerOffsetXmm ?? 0) * PX_PER_MM}
      const centerX = (sheet.left + sheet.right) / 2 + xOffset
      const centerTextX = (content.left + content.right) / 2
      const marks = document.getElementById('alignment-marks')
      const marksBox = marks.getBoundingClientRect()
      const nameSize = Number.parseFloat(styles[0].fontSize)
      return {
        name: fields[0].textContent,
        company: document.getElementById('company').textContent,
        jobTitle: document.getElementById('role').textContent,
        hierarchy: styles[0].fontWeight === '700' &&
          styles.slice(1).every(style => style.fontWeight === '400' &&
            Math.abs(nameSize / Number.parseFloat(style.fontSize) - 1.5) < 0.001),
        separated: boxes.slice(1).every((box, i) => {
          const expected = (fields[i + 1].id === 'role' ? 5.5 : 2.5) * ${PX_PER_MM}
          return Math.abs(box.top - boxes[i].bottom - expected) < 0.1
        }),
        centered: Math.abs(content.top + content.bottom - sheet.top - sheet.bottom) < 1 &&
          Math.abs((group.left + group.right) / 2 - centerX) < 0.1 &&
          lines.every(line => Math.abs((line.left + line.right) / 2 - centerTextX) < 0.25),
        qrPosition: ${Boolean(testCase.expectedQr)} ? !qr.hasAttribute('hidden') &&
          centerTextX < centerX &&
          Math.abs(qrBox.width - ${26 * PX_PER_MM}) < 0.1 &&
          Math.abs(qrBox.height - qrBox.width) < 0.1 &&
          Math.abs(qrBox.left - content.right - ${2.5 * PX_PER_MM}) < 0.1 &&
          qrBox.right <= sheet.right - padding + 1 &&
          lines.every(line => line.right <= content.right + 0.25) : qr.hasAttribute('hidden'),
        marksAligned: ${Boolean(payload.rulers)} ? !marks.hidden &&
          Math.abs((marksBox.left + marksBox.right) / 2 - centerX) < 0.1 : marks.hidden,
        withinSheet: lines.every(rect => rect.left >= sheet.left + padding - 1 &&
          rect.top >= sheet.top + padding - 1 && rect.right <= sheet.right - padding + 1 &&
          rect.bottom <= sheet.bottom - padding + 1)
      }
    })()`)

    // Sem esperar o repaint, `capturePage` devolve o quadro anterior.
    await window.webContents.executeJavaScript(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
      true
    )
    await new Promise((resolve) => setTimeout(resolve, 150))

    const image = await window.webContents.capturePage()
    const png = image.toPNG()
    writeFileSync(join(OUT_DIR, `${testCase.id}.png`), png)
    // CapturePage usa BGRA no Windows. O QR preto e branco tem R e B iguais.
    const width = png.readUInt32BE(16)
    const height = png.readUInt32BE(20)
    const bitmap = new Uint8ClampedArray(image.toBitmap())
    const decoded = jsQR(bitmap, width, height, { inversionAttempts: 'dontInvert' })?.data

    const viaCss = await window.webContents.printToPDF({
      preferCSSPageSize: true,
      printBackground: true,
      margins: { marginType: 'none' }
    })
    writeFileSync(join(OUT_DIR, `${testCase.id}.pdf`), viaCss)

    const viaExplicit = await window.webContents.printToPDF({
      pageSize: { width: payload.widthMm / 25.4, height: payload.heightMm / 25.4 },
      printBackground: true,
      margins: { marginType: 'none' }
    })

    const cssBox = measureMediaBox(viaCss)
    const explicitBox = measureMediaBox(viaExplicit)

    results.push({
      id: testCase.id,
      descricao: testCase.descricao,
      pedido: { widthMm: payload.widthMm, heightMm: payload.heightMm },
      viaCssPageSize: cssBox,
      viaPageSizeExplicito: explicitBox,
      ajusteDoNome: fit,
      layout,
      qrOk: decoded === testCase.expectedQr,
      conteudoOk:
        !fit.truncated &&
        layout.hierarchy &&
        layout.separated &&
        layout.centered &&
        layout.qrPosition &&
        layout.marksAligned &&
        layout.withinSheet &&
        (!testCase.expectedName || layout.name === testCase.expectedName) &&
        layout.company === payload.company &&
        layout.jobTitle === payload.jobTitle,
      geometriaOk:
        cssBox != null &&
        explicitBox != null &&
        near(cssBox.widthMm, payload.widthMm) &&
        near(cssBox.heightMm, payload.heightMm) &&
        near(explicitBox.widthMm, payload.widthMm) &&
        near(explicitBox.heightMm, payload.heightMm)
    })
  }

  writeFileSync(join(OUT_DIR, 'resultado.json'), JSON.stringify(results, null, 2), 'utf8')

  console.log('')
  console.log('Verificação de geometria da etiqueta')
  console.log('------------------------------------')
  for (const result of results) {
    const css = result.viaCssPageSize
    console.log(
      `${result.geometriaOk && result.conteudoOk && result.qrOk ? 'OK  ' : 'FALHA'} ${result.id.padEnd(26)} ` +
        `pedido ${result.pedido.widthMm}x${result.pedido.heightMm}mm ` +
        `-> pdf ${css ? `${css.widthMm}x${css.heightMm}mm` : 'nao medido'} ` +
        `| fonte ${result.ajusteDoNome.nameFontPx}px | nome em ${result.ajusteDoNome.nameLines} linha(s)` +
        `${result.ajusteDoNome.truncated ? ' (recortado)' : ''}`
    )
  }
  const failures = results.filter((r) => !r.geometriaOk || !r.conteudoOk || !r.qrOk).length
  console.log('------------------------------------')
  console.log(`${results.length - failures}/${results.length} casos com geometria e conteúdo corretos`)
  console.log(`Artefatos (PNG + PDF): ${OUT_DIR}`)

  window.destroy()
  app.exit(failures === 0 ? 0 : 1)
}

app.whenReady().then(run).catch((error) => {
  console.error('Falha na verificação:', error)
  app.exit(1)
})
