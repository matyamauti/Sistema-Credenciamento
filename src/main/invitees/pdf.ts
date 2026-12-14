/**
 * Leitura da lista de inscritos em PDF.
 *
 * Um PDF é impressão, não dado: não existem células nem colunas, só pedaços
 * de texto com coordenadas. Remontar a tabela é geometria — agrupar o que
 * está na mesma altura (linha) e repartir pelo x de cada cabeçalho (coluna).
 *
 * Três coisas do mundo real moldaram este módulo:
 *
 * 1. **O cabeçalho é a régua.** Ele dá a posição de cada coluna, e é o que
 *    separa o conteúdo do título e do rodapé que vêm antes e depois.
 * 2. **Um pedaço de texto pode cobrir mais de uma coluna.** O leitor junta
 *    trechos vizinhos quando acha que são contíguos, então "e-mail" e
 *    "empresa" chegam grudados. Quando isso acontece, as palavras são
 *    repartidas pela largura que cada uma ocupa.
 * 3. **Nem toda lista em PDF é tabela.** Muita gente manda uma pessoa por
 *    linha, em texto corrido: "Fulano de Tal - fulano@empresa.com - 19 99999
 *    9999". Sem cabeçalho não há régua, então o e-mail vira a âncora: o que
 *    vem antes dele é nome, o que vem depois é telefone.
 * 4. **PDF digitalizado não tem texto nenhum.** Isso não é um arquivo
 *    corrompido, é uma foto — e o operador precisa ouvir isso com todas as
 *    letras, não um erro genérico.
 *
 * Nada aqui depende do Electron: os testes exercitam o leitor direto.
 */

import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { INVITEE_HEADERS } from '@shared/invitees'
import { squish } from '@shared/normalize'

import { InviteeImportError, type Tabela } from './tabela'

/** Lista de evento não passa disso; acima, é engano de arquivo. */
const MAX_PAGINAS = 500

/** Quantos campos conhecidos uma linha precisa ter para ser o cabeçalho. */
const MIN_CAMPOS_NO_CABECALHO = 2

interface Pedaco {
  /** Início do texto no eixo horizontal, em pontos. */
  x: number
  largura: number
  texto: string
}

interface Linha {
  y: number
  pedacos: Pedaco[]
}

interface ItemDeTexto {
  str: string
  width: number
  height: number
  transform: number[]
}

/**
 * O pdfjs é ESM e o processo principal é CommonJS; o import dinâmico é o que
 * atravessa os dois. A build `legacy` é a que roda fora do navegador.
 */
async function carregarPdfjs(): Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> {
  return import('pdfjs-dist/legacy/build/pdf.mjs')
}

/**
 * Pasta de dados do próprio pdfjs (fontes padrão e tabelas de codificação).
 * Sem ela, um PDF que não embute a fonte pode sair com texto ilegível. Se a
 * pasta não for encontrada, seguir sem ela ainda funciona na maioria dos
 * arquivos — por isso falha em silêncio.
 */
function pastaDoPdfjs(nome: string): string | undefined {
  try {
    return `${join(dirname(require.resolve('pdfjs-dist/package.json')), nome)}/`
  } catch {
    return undefined
  }
}

/** Agrupa os pedaços de uma página em linhas, pela altura. */
function agruparEmLinhas(itens: ItemDeTexto[]): Linha[] {
  const linhas: Linha[] = []

  for (const item of itens) {
    const texto = squish(item.str)
    if (texto === '') continue

    const x = item.transform[4] ?? 0
    const y = item.transform[5] ?? 0
    // Meia altura de fonte: tolera o desalinhamento de quem escreve cada
    // célula com uma linha de base ligeiramente diferente.
    const tolerancia = Math.max(2, (item.height || 10) * 0.5)

    const existente = linhas.find((linha) => Math.abs(linha.y - y) <= tolerancia)
    const pedaco: Pedaco = { x, largura: item.width || 0, texto }
    if (existente) existente.pedacos.push(pedaco)
    else linhas.push({ y, pedacos: [pedaco] })
  }

  for (const linha of linhas) linha.pedacos.sort((a, b) => a.x - b.x)
  // De cima para baixo: no PDF o eixo y cresce para cima.
  return linhas.sort((a, b) => b.y - a.y)
}

/** Normaliza como o importador, para comparar cabeçalho com os nomes aceitos. */
function chave(valor: string): string {
  return squish(valor)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Quantos campos conhecidos esta linha nomeia. */
function camposReconhecidos(linha: Linha): number {
  const celulas = linha.pedacos.map((p) => chave(p.texto))
  let total = 0
  for (const aceitos of Object.values(INVITEE_HEADERS) as string[][]) {
    const achou = celulas.some(
      (celula) => celula !== '' && (aceitos.includes(celula) || aceitos.some((a) => celula.startsWith(a)))
    )
    if (achou) total += 1
  }
  return total
}

/**
 * A linha do cabeçalho é a que nomeia mais campos conhecidos. Empate fica com
 * a de cima, que é onde o cabeçalho costuma estar.
 */
function acharCabecalho(linhas: Linha[]): { indice: number; campos: number } {
  let indice = -1
  let campos = 0
  linhas.forEach((linha, i) => {
    const total = camposReconhecidos(linha)
    if (total > campos) {
      campos = total
      indice = i
    }
  })
  return { indice, campos }
}

/**
 * Fronteiras entre colunas, a partir do cabeçalho: o meio do caminho entre o
 * fim de uma coluna e o começo da seguinte.
 */
function fronteiras(cabecalho: Linha): number[] {
  const limites: number[] = []
  for (let i = 0; i < cabecalho.pedacos.length - 1; i++) {
    const atual = cabecalho.pedacos[i] as Pedaco
    const proximo = cabecalho.pedacos[i + 1] as Pedaco
    const fim = atual.x + atual.largura
    // Cabeçalhos que se sobrepõem (acontece com texto justificado): o meio
    // entre os dois começos ainda separa as colunas.
    limites.push(fim < proximo.x ? (fim + proximo.x) / 2 : (atual.x + proximo.x) / 2)
  }
  return limites
}

function colunaDe(limites: number[], posicao: number): number {
  let coluna = 0
  while (coluna < limites.length && posicao >= (limites[coluna] as number)) coluna++
  return coluna
}

/**
 * Distribui um pedaço de texto pelas colunas que ele cobre.
 *
 * Quando o pedaço cabe numa coluna só, vai inteiro. Quando atravessa uma
 * fronteira — porque o leitor juntou duas células —, cada palavra é colocada
 * pela posição que ocupa dentro do pedaço, estimada pela largura média do
 * caractere. É aproximado, mas as colunas de uma lista ficam longe o
 * bastante para a aproximação não errar de coluna.
 */
function distribuir(pedaco: Pedaco, limites: number[], destino: string[][]): void {
  const inicio = colunaDe(limites, pedaco.x)
  const fim = colunaDe(limites, pedaco.x + Math.max(pedaco.largura - 1, 0))

  if (inicio === fim) {
    ;(destino[inicio] as string[]).push(pedaco.texto)
    return
  }

  const porCaractere = pedaco.largura / Math.max(pedaco.texto.length, 1)
  let percorrido = 0
  for (const palavra of pedaco.texto.split(' ')) {
    if (palavra !== '') {
      const centro = pedaco.x + (percorrido + palavra.length / 2) * porCaractere
      ;(destino[colunaDe(limites, centro)] as string[]).push(palavra)
    }
    percorrido += palavra.length + 1
  }
}

function montarLinha(linha: Linha, limites: number[]): string[] {
  const colunas: string[][] = Array.from({ length: limites.length + 1 }, () => [])
  for (const pedaco of linha.pedacos) distribuir(pedaco, limites, colunas)
  return colunas.map((partes) => squish(partes.join(' ')))
}

/**
 * E-mail no meio de texto corrido. Deliberadamente simples: serve para achar
 * onde o e-mail começa e termina numa linha, não para validar endereço.
 */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/

/** Separadores que aparecem entre os campos: hífen, travessão, dois-pontos... */
const SEPARADORES = /^[\s\-–—:;,|]+|[\s\-–—:;,|]+$/g

/** Linha que é só número: a continuação de um telefone que não coube. */
const SO_NUMERO = /^[\d\s()+-]{4,20}$/

function digitos(texto: string): number {
  return (texto.match(/\d/g) ?? []).length
}

function textoDaLinha(linha: Linha): string {
  return squish(linha.pedacos.map((p) => p.texto).join(' '))
}

/** Tira numeração ("1 -", "01.") e separadores soltos nas pontas. */
function limparNome(bruto: string): string {
  return squish(bruto)
    .replace(/^\s*\d+\s*[.)º°]?\s*[-–—]?\s*/, '')
    .replace(SEPARADORES, '')
    .trim()
}

/**
 * Lê a lista escrita em texto corrido, uma pessoa por linha.
 *
 * O e-mail é a âncora porque é a única parte da linha que dá para reconhecer
 * com certeza. Linha sem e-mail — título do evento, "1º Turno", rodapé — fica
 * de fora sozinha, sem precisar de regra para cada caso.
 *
 * Devolve `null` quando nenhuma linha tem e-mail: aí isto não era uma lista
 * assim, e quem chamou explica o que o arquivo precisa ter.
 */
function lerListaCorrida(linhas: Linha[]): Tabela | null {
  const textos = linhas.map(textoDaLinha)
  const rows: string[][] = []

  let i = 0
  while (i < textos.length) {
    const texto = textos[i] as string
    const achou = EMAIL.exec(texto)
    i++
    if (!achou) continue

    const email = achou[0]
    const nome = limparNome(texto.slice(0, achou.index))
    if (nome === '') continue

    let telefone = texto.slice(achou.index + email.length).replace(SEPARADORES, '')
    // Telefone que não coube na largura da página continua na linha de baixo.
    const proxima = textos[i]
    if (
      proxima !== undefined &&
      digitos(telefone) < 10 &&
      SO_NUMERO.test(proxima) &&
      digitos(proxima) >= 4
    ) {
      telefone = squish(`${telefone} ${proxima}`)
      i++
    }

    rows.push([nome, email, digitos(telefone) >= 8 ? telefone : ''])
  }

  if (rows.length === 0) return null
  // O nome vem inteiro numa coluna só; quem separa em nome e sobrenome é o
  // importador, que faz o mesmo com planilha de uma coluna de nome só.
  return { headers: ['Nome', 'E-mail', 'Telefone'], rows }
}

/** Traduz as falhas do pdfjs para o que o operador precisa fazer. */
function traduzirFalha(error: unknown): InviteeImportError {
  const nome = (error as { name?: string } | null)?.name ?? ''
  if (nome === 'PasswordException') {
    return new InviteeImportError(
      'Este PDF está protegido por senha. Abra o arquivo, salve uma cópia sem senha e tente de novo.'
    )
  }
  if (nome === 'InvalidPDFException') {
    return new InviteeImportError('Não consegui abrir este PDF: o arquivo parece danificado.')
  }
  const mensagem = error instanceof Error ? error.message : String(error)
  return new InviteeImportError(`Não consegui ler este PDF: ${mensagem}`)
}

/** Lê o PDF e devolve a tabela, no mesmo formato da planilha e do CSV. */
export async function lerPdf(file: string): Promise<Tabela> {
  const pdfjs = await carregarPdfjs()
  const dados = new Uint8Array(await readFile(file))

  // Quem solta o arquivo e o worker é a tarefa de carga, não o documento.
  const tarefa = pdfjs.getDocument({
    data: dados,
    // Nada de buscar fonte no sistema: o arquivo vem de fora e só interessa
    // o texto dele.
    useSystemFonts: false,
    standardFontDataUrl: pastaDoPdfjs('standard_fonts'),
    cMapUrl: pastaDoPdfjs('cmaps'),
    cMapPacked: true,
    verbosity: 0
  })

  let doc: Awaited<typeof tarefa.promise>
  try {
    doc = await tarefa.promise
  } catch (error) {
    await tarefa.destroy()
    throw traduzirFalha(error)
  }

  try {
    const linhas: Linha[] = []
    const paginas = Math.min(doc.numPages, MAX_PAGINAS)
    for (let numero = 1; numero <= paginas; numero++) {
      const pagina = await doc.getPage(numero)
      const conteudo = await pagina.getTextContent()
      linhas.push(...agruparEmLinhas(conteudo.items as ItemDeTexto[]))
      pagina.cleanup()
    }

    if (linhas.length === 0) {
      throw new InviteeImportError(
        'Este PDF não tem texto — parece ser uma digitalização ou foto da lista. ' +
          'Exporte a lista em .xlsx ou .csv e importe esse arquivo.'
      )
    }

    const { indice, campos } = acharCabecalho(linhas)
    if (indice === -1 || campos < MIN_CAMPOS_NO_CABECALHO) {
      // Sem cabeçalho ainda resta a lista em texto corrido, ancorada no e-mail.
      const corrida = lerListaCorrida(linhas)
      if (corrida) return corrida

      const primeira = (linhas[0] as Linha).pedacos.map((p) => p.texto).join(' | ')
      throw new InviteeImportError(
        'Não entendi a lista deste PDF. Ela precisa ser uma tabela com linha de títulos ' +
          '("Nome", "Sobrenome", "E-mail"...) ou uma pessoa por linha com o e-mail junto ' +
          '("Fulano de Tal - fulano@empresa.com - 19 99999 9999"). ' +
          `A primeira linha do arquivo é: ${primeira || '(vazia)'}.`
      )
    }

    const cabecalho = linhas[indice] as Linha
    const limites = fronteiras(cabecalho)
    const headers = montarLinha(cabecalho, limites)
    const assinaturaDoCabecalho = headers.map(chave).join('|')

    const rows: string[][] = []
    for (const linha of linhas.slice(indice + 1)) {
      const celulas = montarLinha(linha, limites)
      if (celulas.every((celula) => celula === '')) continue
      // O cabeçalho se repete a cada página; ele não é um inscrito.
      if (celulas.map(chave).join('|') === assinaturaDoCabecalho) continue
      rows.push(celulas)
    }

    return { headers, rows }
  } finally {
    await tarefa.destroy()
  }
}
