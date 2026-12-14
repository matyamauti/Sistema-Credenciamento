import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, Menu, app, net, protocol, session, shell } from 'electron'

import { CH } from '@shared/ipc'
import type { AppStatus, StepEvent } from '@shared/types'

import { AppCore } from './core'
import { KeepAwake } from './util/keepAwake'
import { registerIpc, SETTINGS_PIN } from './ipc'

const ASSET_SCHEME = 'cred-asset'
const isDev = !app.isPackaged

// Esquema privilegiado para servir a imagem de fundo da pasta de dados sem
// abrir o sistema de arquivos para o renderer.
protocol.registerSchemesAsPrivileged([
  {
    scheme: ASSET_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true }
  }
])

let mainWindow: BrowserWindow | null = null
let core: AppCore | null = null
let keepAwake: KeepAwake | null = null

/**
 * Uma instância por notebook. Duas janelas escrevendo no mesmo banco e na mesma
 * planilha é a receita para linha duplicada e contador errado.
 */
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(start).catch((error) => {
    console.error('Falha ao iniciar o aplicativo', error)
    app.quit()
  })
}

function rendererFile(name: string): string {
  return join(__dirname, '../renderer', name)
}

function rendererUrl(name: string): string {
  const devServer = process.env['ELECTRON_RENDERER_URL']
  return devServer ? `${devServer}/${name}` : rendererFile(name)
}

async function start(): Promise<void> {
  app.setAppUserModelId('com.empreendasim.credenciamento')
  Menu.setApplicationMenu(null)

  core = new AppCore({
    labelUrl: () => rendererUrl('label.html'),
    emitStatus: (status: AppStatus) => {
      mainWindow?.webContents.send(CH.evStatus, status)
    },
    emitStep: (event: StepEvent) => {
      mainWindow?.webContents.send(CH.evStep, event)
    }
  })

  const assetsDir = core.paths.assetsDir
  protocol.handle(ASSET_SCHEME, (request) => {
    // `basename` impede qualquer travessia de diretório na URL.
    const name = basename(decodeURIComponent(new URL(request.url).pathname))
    if (!name) return new Response('', { status: 404 })
    return net.fetch(pathToFileURL(join(assetsDir, name)).toString())
  })

  // CSP estrita no pacote final. Em desenvolvimento o Vite precisa injetar
  // scripts e abrir websocket para o HMR, por isso só aplicamos no empacotado.
  if (!isDev) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
              "img-src 'self' data: cred-asset:; font-src 'self'; connect-src 'self'; " +
              "object-src 'none'; frame-src 'none'"
          ]
        }
      })
    })
  }

  // Um notebook de balcão ocioso entre participantes seria suspenso pelo
  // Windows, parando o batimento e derrubando a Central.
  keepAwake = new KeepAwake(core.logger)
  keepAwake.start()

  createWindow()
  registerIpc(core, () => mainWindow)
  core.recoverOnStartup()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 360,
    minHeight: 460,
    show: false,
    backgroundColor: '#080A09',
    title: 'Credenciamento',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  })

  mainWindow = window

  window.once('ready-to-show', () => {
    window.show()
    window.maximize()
    void maybeCaptureScreens(window).catch((error) => {
      console.error('Falha no smoke test da interface', error)
      app.exit(1)
    })
  })

  // O aplicativo é offline: nada deve navegar para fora nem abrir janelas.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event, url) => {
    const devServer = process.env['ELECTRON_RENDERER_URL']
    if (devServer && url.startsWith(devServer)) return
    event.preventDefault()
  })

  // Atalhos do balcão, tratados aqui para a tela de atendimento não precisar
  // de barra de menu.
  window.webContents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11') {
      window.setFullScreen(!window.isFullScreen())
    }
    if (isDev && input.control && input.shift && input.key.toLowerCase() === 'i') {
      window.webContents.toggleDevTools()
    }
  })

  const devServer = process.env['ELECTRON_RENDERER_URL']
  if (devServer) void window.loadURL(`${devServer}/index.html`)
  else void window.loadFile(rendererFile('index.html'))

  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })
}

/**
 * Smoke test visual do aplicativo real: cadastra um participante pela própria
 * interface e fotografa as telas. Exercita a cadeia completa — renderer →
 * preload → IPC → núcleo → planilha e impressão.
 *
 * Só roda fora do pacote e quando CRED_UI_SNAPSHOT aponta uma pasta; no
 * aplicativo instalado este caminho é inerte.
 */
async function maybeCaptureScreens(window: BrowserWindow): Promise<void> {
  // Pasta vem por argumento (--cred-ui-snapshot=...) ou variável de ambiente.
  // O argumento permite rodar junto com --user-data-dir num único comando,
  // isolando o teste do banco de verdade.
  const porArgumento = process.argv
    .find((a) => a.startsWith('--cred-ui-snapshot='))
    ?.split('=')
    .slice(1)
    .join('=')
  const dir = porArgumento || process.env['CRED_UI_SNAPSHOT']
  if (!dir || !isDev || !core) return

  // O smoke test cadastra de verdade e muda configurações. Sem uma pasta de
  // dados própria ele contaminaria o banco e a planilha reais, então recusa
  // rodar sem `--user-data-dir`. Use `npm run check:ui`.
  if (!process.argv.some((a) => a.startsWith('--user-data-dir='))) {
    console.error(
      'Smoke test recusado: rode com --user-data-dir para isolar os dados. Use "npm run check:ui".'
    )
    app.exit(1)
    return
  }

  const { mkdirSync, existsSync, writeFileSync } = await import('node:fs')
  mkdirSync(dir, { recursive: true })

  // Tudo fica dentro da pasta do teste. Não há restauração ao final: a pasta
  // de dados é descartável, e restaurar apontaria para fora dela.
  const excelDir = join(dir, 'planilha')
  core.applySettings({ excelDir, eventName: 'Smoke Test' })

  const settle = async (ms: number): Promise<void> => {
    await window.webContents.executeJavaScript(
      'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
      true
    )
    await new Promise((resolve) => setTimeout(resolve, ms))
  }

  const shoot = async (name: string): Promise<void> => {
    await settle(600)
    writeFileSync(join(dir, `${name}.png`), (await window.webContents.capturePage()).toPNG())
  }

  const goTo = async (key: string): Promise<void> => {
    await window.webContents.executeJavaScript(
      `window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, ctrlKey: true, bubbles: true })), true`,
      true
    )
  }

  /** Digita o PIN no diálogo aberto e confirma. */
  const typePin = async (): Promise<void> => {
    await settle(200)
    await window.webContents.executeJavaScript(`(() => {
      const input = document.getElementById('settings-pin');
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setValue.call(input, ${JSON.stringify(SETTINGS_PIN)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    await settle(100)
    await window.webContents.executeJavaScript(
      "document.getElementById('settings-pin-form').requestSubmit(); true"
    )
    await settle(200)
  }

  /** Vai a uma área restrita pelo atalho e passa pelo PIN quando ele aparece. */
  const openRestricted = async (key: string): Promise<void> => {
    await goTo(key)
    await settle(200)
    const pedindoPin = (await window.webContents.executeJavaScript(
      "Boolean(document.getElementById('settings-pin'))",
      true
    )) as boolean
    if (pedindoPin) await typePin()
  }

  /**
   * Preenche os seis campos e envia, como um operador faria. O setter nativo
   * é o que faz o React enxergar a mudança de valor.
   */
  const scriptDeCadastro = (
    email: string,
    nome = 'Maria Aparecida',
    sobrenome = 'Souza Albuquerque'
  ): string => `(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const fill = (id, value) => {
      const el = document.getElementById(id);
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fill('firstName', ${JSON.stringify(nome)});
    fill('lastName', ${JSON.stringify(sobrenome)});
    fill('email', ${JSON.stringify(email)});
    fill('phone', '011987654321');
    fill('company', 'Acme Participações S.A.');
    fill('jobTitle', 'Gerente de Marketing');
    document.querySelector('form').requestSubmit();
    return true;
  })()`

  const checkNavigation = async (expected: string[], active: string): Promise<void> => {
    const navigation = await window.webContents.executeJavaScript(`({
      tabs: Array.from(document.querySelectorAll('nav button'), button => button.title),
      active: document.querySelector('nav [aria-current="page"]')?.title
    })`)
    deepStrictEqual(navigation.tabs, expected)
    strictEqual(navigation.active, active)
  }

  // A Central também atende: começa na tela de cadastro, como um balcão, e as
  // telas da organização ficam atrás do PIN.
  if (core.settings().role === 'central') {
    await shoot('01-cadastro-central')
    await checkNavigation(
      [
        'Cadastro (Ctrl+1)',
        'Painel (Ctrl+2)',
        'Consulta (Ctrl+3)',
        'Configurações (Ctrl+4)'
      ],
      'Cadastro (Ctrl+1)'
    )

    // Cadastra pela própria aba da Central e confere que o atendimento dela
    // entra na conta desta máquina — é o que o painel mostra em "esta máquina".
    const aquiAntes = core.status().registeredHere
    await window.webContents.executeJavaScript(
      scriptDeCadastro(
        `central+${Date.now()}@exemplo.com.br`,
        'Carlos Eduardo',
        'Nogueira Prado'
      ),
      true
    )
    await settle(2_500)
    await shoot('01b-cadastro-central-confirmado')
    strictEqual(core.status().registeredHere, aquiAntes + 1)

    await openRestricted('2')
    await shoot('02-painel')
    await checkNavigation(
      [
        'Cadastro (Ctrl+1)',
        'Painel (Ctrl+2)',
        'Consulta (Ctrl+3)',
        'Configurações (Ctrl+4)'
      ],
      'Painel (Ctrl+2)'
    )

    // O cartão desta máquina filtra o que foi cadastrado aqui.
    const filtrouLocal = (await window.webContents.executeJavaScript(
      `(() => {
        const cartao = [...document.querySelectorAll('button')]
          .find((b) => b.textContent.includes('cadastrado aqui'));
        if (!cartao) return false;
        cartao.click();
        return true;
      })()`,
      true
    )) as boolean
    strictEqual(filtrouLocal, true)
    await settle(900)
    await shoot('02b-painel-esta-maquina')

    // Clica no primeiro balcão para registrar o filtro em funcionamento.
    const filtrou = (await window.webContents.executeJavaScript(
      `(() => {
        const cartao = [...document.querySelectorAll('button')]
          .find((b) => /^Balc[aã]o/.test(b.textContent.trim()));
        if (!cartao) return false;
        cartao.click();
        return true;
      })()`,
      true
    )) as boolean
    if (filtrou) {
      await settle(900)
      await shoot('02c-painel-filtrado')
    }

    // Abre a confirmação de remoção do primeiro balcão.
    const abriuRemocao = (await window.webContents.executeJavaScript(
      `(() => {
        const x = document.querySelector('button[aria-label^="Remover "]');
        if (!x) return false;
        x.click();
        return true;
      })()`,
      true
    )) as boolean
    if (abriuRemocao) {
      await settle(700)
      await shoot('02d-remover-balcao')
      await window.webContents.executeJavaScript(
        `(window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)`,
        true
      )
      await settle(400)
    }

    // Lista de inscritos: importa um arquivo de verdade pelo mesmo caminho da
    // interface (ler, depois gravar) e fotografa a seção já carregada.
    const listaDeTeste = join(dir, 'inscritos-teste.csv')
    writeFileSync(
      listaDeTeste,
      // Colunas na ordem da exportação do sistema de inscrição, com "Nº
      // ingresso" na frente: é o arquivo real que o importador precisa casar.
      ['Nº ingresso;Nome;Sobrenome;E-mail;Celular;Empresa;Cargo;Nome para Crachá',
       'V08Z-24-YPFJ;Ana;Lima;ana.lima@exemplo.com.br;011998877665;Acme Participações;' +
         'Gerente;Ana Lima',
       'V08U-JG-ZAT6;José;Álvares;jose.alvares@exemplo.com.br;11987654321;Beta;Diretor;'
      ].join('\r\n'),
      'utf8'
    )
    const previa = await core.previewInviteeFile(listaDeTeste)
    deepStrictEqual(previa.matched, {
      ticketCode: 'Nº ingresso',
      badgeName: 'Nome para Crachá',
      firstName: 'Nome',
      lastName: 'Sobrenome',
      email: 'E-mail',
      phone: 'Celular',
      company: 'Empresa',
      jobTitle: 'Cargo'
    })
    const importado = await core.importInviteeFile(listaDeTeste)
    strictEqual(importado.imported, 2)

    // Volta ao Cadastro para conferir a busca por ingresso com a lista que
    // acabou de entrar pelo importador — e não por uma escrita no banco.
    await goTo('1')
    await settle(300)

    // Conferência pelo código do ingresso. O código vai em minúsculas e sem
    // hífen de propósito: é o que prova que a comparação é pela forma
    // canônica, e não pelo texto digitado.
    await window.webContents.executeJavaScript(
      "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true })), true",
      true
    )
    await settle(300)
    await window.webContents.executeJavaScript(
      `(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        const input = document.querySelector('input[placeholder="V08Z-24-YPFJ"]');
        setter.call(input, 'v08z24ypfj');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`,
      true
    )
    await settle(200)
    const clicarBotao = async (texto: string): Promise<void> => {
      await window.webContents.executeJavaScript(
        `(() => {
          const botao = [...document.querySelectorAll('button')]
            .find((b) => b.textContent.trim() === ${JSON.stringify(texto)});
          if (!botao) throw new Error('Botão não encontrado: ' + ${JSON.stringify(texto)});
          botao.click();
          return true;
        })()`,
        true
      )
    }
    await clicarBotao('Visualizar')
    await settle(600)
    await shoot('01a-ingresso-previa')
    // A prévia tem que mostrar o nome do crachá, não o nome completo.
    const nomeNaPrevia = (await window.webContents.executeJavaScript(
      "document.body.innerText.includes('Ana Lima')",
      true
    )) as boolean
    strictEqual(nomeNaPrevia, true)
    await clicarBotao('Cancelar')
    await settle(300)


    // PDF é opcional e entra pelo mesmo caminho da interface: basta deixar um
    // `inscritos.pdf` na pasta do teste. É assim que um PDF de verdade, vindo
    // do sistema de inscrição do evento, é conferido antes do dia — o leitor
    // remonta a tabela pela posição do texto, então cada arquivo é um caso.
    const pdfDeTeste = join(dir, 'inscritos.pdf')
    let pdf: Awaited<ReturnType<typeof core.previewInviteeFile>> | null = null
    let somado: Awaited<ReturnType<typeof core.importInviteeFile>> | null = null
    if (existsSync(pdfDeTeste)) {
      pdf = await core.previewInviteeFile(pdfDeTeste)
      // Soma ao que veio do CSV, sem apagá-lo: é o caminho de duas origens
      // numa lista só, que é como o evento costuma receber os inscritos.
      somado = await core.importInviteeFile(pdfDeTeste, 'adicionar')
      console.log(
        `PDF lido: ${pdf.validRows} de ${pdf.totalRows} linha(s)`,
        JSON.stringify(pdf.matched)
      )
      console.log(
        `PDF somado à lista: +${somado.imported}, ${somado.duplicates} repetido(s), ` +
          `total ${somado.list.count} de "${somado.list.source}"`
      )
      strictEqual(somado.list.count, importado.imported + somado.imported)
    }

    await openRestricted('3')
    await shoot('03-consulta')
    await checkNavigation(
      [
        'Cadastro (Ctrl+1)',
        'Painel (Ctrl+2)',
        'Consulta (Ctrl+3)',
        'Configurações (Ctrl+4)'
      ],
      'Consulta (Ctrl+3)'
    )
    await openRestricted('4')
    await shoot('04-configuracoes')

    // Voltar ao cadastro tranca de novo: a tela seguinte pede o PIN outra vez.
    await goTo('1')
    await settle(400)
    await goTo('2')
    await settle(400)
    const pediuPinDeNovo = (await window.webContents.executeJavaScript(
      "Boolean(document.getElementById('settings-pin'))",
      true
    )) as boolean
    strictEqual(pediuPinDeNovo, true)
    await shoot('05-pin-do-painel')
    await window.webContents.executeJavaScript(
      `(window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)`,
      true
    )
    await settle(300)

    const status = core.status()
    writeFileSync(
      join(dir, 'smoke.json'),
      JSON.stringify(
        {
          papel: 'central',
          inscritosImportados: importado.imported,
          listaCarregada: core.inviteeStatus().list,
          cadastros: status.totalRegistered,
          cadastradosAqui: status.registeredHere,
          pdf: pdf
            ? {
                colunas: pdf.matched,
                linhas: pdf.totalRows,
                validas: pdf.validRows,
                amostra: pdf.sample
              }
            : 'nenhum inscritos.pdf na pasta do teste',
          listaSomada: somado
            ? {
                entraram: somado.imported,
                repetidos: somado.duplicates,
                total: somado.list.count,
                origem: somado.list.source
              }
            : null
        },
        null,
        2
      ),
      'utf8'
    )

    console.log(`Capturas da Central em ${dir}`)
    app.exit(0)
    return
  }

  await shoot('01-cadastro-vazio')

  // Autocompletar da lista de inscritos, como ela chega num balcão: pela rede.
  // Semear pelo repositório é exatamente o que o batimento faz, então o que
  // vem depois exercita a interface de verdade — digitar, escolher, preencher.
  // A pasta de dados do smoke test persiste entre execuções, então o que
  // importa é que escolher uma sugestão não cadastre ninguém NOVO.
  const cadastrosAntes = core.status().totalRegistered
  const inviteesRepo = await import('./db/repositories/invitees')
  const { toLocalIso } = await import('@shared/time')
  inviteesRepo.replaceAll(
    core.db,
    [
      {
        firstName: 'Ana',
        lastName: 'Lima',
        email: 'ana.lima@exemplo.com.br',
        phone: '011998877665',
        company: 'Acme Participações',
        jobTitle: 'Gerente de Marketing',
        // Ingresso e nome de crachá, como vêm da exportação do sistema de
        // inscrição: é o que a busca por ingresso usa.
        ticketCode: 'V08Z-24-YPFJ',
        badgeName: 'Ana Lima'
      },
      {
        firstName: 'Ana',
        lastName: 'Lins',
        email: 'ana.lins@exemplo.com.br',
        phone: '11987654321',
        company: 'Beta',
        jobTitle: 'Analista',
        ticketCode: 'V08U-JG-ZAT6',
        badgeName: ''
      }
    ],
    { version: 'smoke', source: 'inscritos-teste.csv', importedAt: toLocalIso(new Date()) }
  )

  await window.webContents.executeJavaScript(
    `(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const el = document.getElementById('firstName');
      el.focus();
      setter.call(el, 'ana');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
    true
  )
  await settle(600)
  const sugeridos = (await window.webContents.executeJavaScript(
    `Array.from(document.querySelectorAll('[role="option"]'), (o) => o.textContent.trim())`,
    true
  )) as string[]
  await shoot('01b-sugestoes')

  // Desce uma e confirma: com a lista aberta, Enter escolhe em vez de cadastrar.
  await window.webContents.executeJavaScript(
    `(() => {
      const el = document.getElementById('firstName');
      for (const key of ['ArrowDown', 'Enter']) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      }
      return true;
    })()`,
    true
  )
  await settle(400)
  const autocompletado = (await window.webContents.executeJavaScript(
    `(() => {
      const valor = (id) => document.getElementById(id).value;
      return {
        firstName: valor('firstName'),
        lastName: valor('lastName'),
        email: valor('email'),
        phone: valor('phone'),
        company: valor('company'),
        jobTitle: valor('jobTitle'),
        sugestoesAbertas: document.querySelectorAll('[role="option"]').length
      };
    })()`,
    true
  )) as Record<string, unknown>
  await shoot('01c-autocompletado')

  // Os seis campos vêm da lista, e escolher não cadastra ninguém.
  deepStrictEqual(autocompletado, {
    firstName: 'Ana',
    lastName: 'Lins',
    email: 'ana.lins@exemplo.com.br',
    phone: '11987654321',
    company: 'Beta',
    jobTitle: 'Analista',
    sugestoesAbertas: 0
  })
  strictEqual(core.status().totalRegistered, cadastrosAntes)

  // Esc devolve o formulário em branco para o cadastro seguinte.
  await window.webContents.executeJavaScript(
    `(() => {
      document.querySelector('form').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
      return true;
    })()`,
    true
  )
  await settle(300)

  // E-mail único por execução: o smoke test pode rodar quantas vezes quiser.
  const email = `maria.souza+${Date.now()}@exemplo.com.br`

  const preencherEEnviar = scriptDeCadastro(email)

  await window.webContents.executeJavaScript(preencherEEnviar, true)
  await settle(2_500)
  await shoot('02-cadastro-confirmado')

  // O mesmo e-mail de novo deve cair no aviso de duplicidade, não num cadastro.
  await window.webContents.executeJavaScript(preencherEEnviar, true)
  await settle(1_200)
  await shoot('03-duplicidade')
  await window.webContents.executeJavaScript(
    `(window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)`,
    true
  )
  await settle(400)

  await goTo('2')
  await settle(200)
  await checkNavigation(['Cadastro (Ctrl+1)', 'Configurações (Ctrl+3)'], 'Cadastro (Ctrl+1)')

  await openRestricted('3')
  await shoot('04-configuracoes')
  await checkNavigation(['Cadastro (Ctrl+1)', 'Configurações (Ctrl+3)'], 'Configurações (Ctrl+3)')

  // Exercita o botão de CSV pela própria interface.
  const clicouCsv = (await window.webContents.executeJavaScript(
    `(() => {
      const botao = [...document.querySelectorAll('button')]
        .find((b) => b.textContent.trim() === 'Exportar CSV');
      if (!botao) return false;
      botao.click();
      return true;
    })()`,
    true
  )) as boolean
  await settle(1_200)

  // Rola até a seção da planilha, que é onde ficam pasta, CSV e avisos.
  await window.webContents.executeJavaScript(
    `(() => {
      const titulo = [...document.querySelectorAll('h2')]
        .find((h) => h.textContent.trim() === 'Planilha');
      if (titulo) titulo.scrollIntoView({ block: 'start' });
      return true;
    })()`,
    true
  )
  await shoot('05-planilha-e-csv')

  const status = core.status()
  const relatorio = {
    cadastros: status.totalRegistered,
    pendenciasDePlanilha: status.excelPending,
    impressoesAConfirmar: status.unconfirmedPrints,
    planilha: status.excelPath,
    planilhaExiste: existsSync(status.excelPath),
    botaoCsvEncontrado: clicouCsv,
    inscritosSugeridos: sugeridos,
    autocompletado,
    csv: status.excelPath.replace(/\.xlsx$/i, '.csv'),
    csvExiste: existsSync(status.excelPath.replace(/\.xlsx$/i, '.csv'))
  }
  writeFileSync(join(dir, 'smoke.json'), JSON.stringify(relatorio, null, 2), 'utf8')

  console.log(`Capturas e smoke test em ${dir}`)
  console.log(JSON.stringify(relatorio))
  app.exit(0)
}

app.on('window-all-closed', () => {
  app.quit()
})

app.on('before-quit', () => {
  keepAwake?.stop()
  keepAwake = null
  core?.shutdown()
  core = null
})
