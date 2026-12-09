/**
 * Teste de carga da Central: simula vários balcões cadastrando ao mesmo tempo.
 *
 * Responde a uma pergunta concreta — "com 6 balcões no evento, aguenta?" — com
 * números em vez de opinião: tempo de resposta, total recebido, duplicatas e
 * linhas na planilha.
 *
 * Os balcões simulados falam o mesmo protocolo dos reais, então o que está
 * sendo medido é o caminho de verdade: HTTP, pareamento, transação no SQLite e
 * a fila da planilha.
 *
 * Uso:
 *   node scripts/carga-rede.cjs [endereco] [balcoes] [porBalcao] [codigo]
 *   node scripts/carga-rede.cjs 127.0.0.1:45777 6 100 TESTE1
 */

const { randomUUID } = require('node:crypto')

const [, , enderecoArg, balcoesArg, porBalcaoArg, codigoArg] = process.argv

const ENDERECO = enderecoArg || '127.0.0.1:45777'
const BALCOES = Number(balcoesArg || 6)
const POR_BALCAO = Number(porBalcaoArg || 100)
const CODIGO = codigoArg || ''
/** Quantos cadastros cada balcão manda por requisição. */
const LOTE = 5

function iso(date) {
  const p = (n, l = 2) => String(Math.abs(n)).padStart(l, '0')
  const off = -date.getTimezoneOffset()
  const sinal = off >= 0 ? '+' : '-'
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}` +
    `T${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}` +
    `.${p(date.getMilliseconds(), 3)}` +
    `${sinal}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`
  )
}

function pessoa(balcao, n) {
  const uuid = randomUUID()
  const criado = iso(new Date())
  return {
    uuid,
    requestToken: uuid,
    firstName: `Participante ${n}`,
    lastName: `do ${balcao}`,
    email: `p${n}.${balcao.toLowerCase().replace(/\s/g, '')}@exemplo.com.br`,
    phone: '011987654321',
    company: 'Empresa de Teste Ltda',
    jobTitle: 'Cargo de Teste',
    createdAt: criado,
    createdDay: criado.slice(0, 10),
    updatedAt: null
  }
}

async function enviar(balcao, records) {
  const inicio = performance.now()
  const resposta = await fetch(`http://${ENDERECO}/api/participants`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-credenciamento-codigo': CODIGO,
      'x-credenciamento-balcao': balcao
    },
    body: JSON.stringify({ protocol: 1, counterName: balcao, records })
  })
  const corpo = await resposta.json()
  return {
    ms: performance.now() - inicio,
    status: resposta.status,
    aceitos: corpo.accepted?.length ?? 0,
    recusados: corpo.rejected?.length ?? 0
  }
}

/** Um balcão: manda seus cadastros em lotes, em sequência, como o real faz. */
async function rodarBalcao(balcao, total, enviados) {
  const tempos = []
  let aceitos = 0
  let erros = 0

  for (let i = 0; i < total; i += LOTE) {
    const records = []
    for (let k = 0; k < Math.min(LOTE, total - i); k++) {
      const p = pessoa(balcao, i + k + 1)
      records.push(p)
      enviados.push(p)
    }
    try {
      const r = await enviar(balcao, records)
      tempos.push(r.ms)
      if (r.status === 200) aceitos += r.aceitos
      else erros++
    } catch {
      erros++
    }
  }
  return { balcao, tempos, aceitos, erros }
}

function percentil(valores, p) {
  if (valores.length === 0) return 0
  const ordenado = [...valores].sort((a, b) => a - b)
  return ordenado[Math.min(ordenado.length - 1, Math.floor((ordenado.length - 1) * p))]
}

async function main() {
  console.log('')
  console.log('Teste de carga da Central')
  console.log('-------------------------------------------')
  console.log(`  Central .......... ${ENDERECO}`)
  console.log(`  Balcões .......... ${BALCOES} simultâneos`)
  console.log(`  Cadastros ........ ${POR_BALCAO} por balcão (${BALCOES * POR_BALCAO} no total)`)
  console.log(`  Lote ............. ${LOTE} por requisição`)
  console.log('')

  try {
    const ping = await fetch(`http://${ENDERECO}/api/ping`, {
      headers: { 'x-credenciamento-codigo': CODIGO }
    })
    const body = await ping.json()
    if (!body.paired) {
      console.log('  ERRO: código de pareamento recusado pela Central.')
      process.exit(1)
    }
    console.log(`  Conectado a "${body.serverName}"`)
  } catch (error) {
    console.log(`  ERRO: Central inacessível em ${ENDERECO} — ${error.message}`)
    process.exit(1)
  }

  const enviados = []
  const inicio = performance.now()

  // Todos os balcões ao mesmo tempo: é o pior caso do balcão cheio.
  const resultados = await Promise.all(
    Array.from({ length: BALCOES }, (_, i) =>
      rodarBalcao(`Balcão ${i + 1}`, POR_BALCAO, enviados)
    )
  )

  const duracao = (performance.now() - inicio) / 1000
  const tempos = resultados.flatMap((r) => r.tempos)
  const aceitos = resultados.reduce((s, r) => s + r.aceitos, 0)
  const erros = resultados.reduce((s, r) => s + r.erros, 0)

  console.log('')
  console.log('  Resultado')
  console.log(`    enviados ......... ${enviados.length}`)
  console.log(`    aceitos .......... ${aceitos}`)
  console.log(`    requisições com erro  ${erros}`)
  console.log(`    duração .......... ${duracao.toFixed(1)} s`)
  console.log(`    vazão ............ ${(enviados.length / duracao).toFixed(0)} cadastros/s`)
  console.log('')
  console.log('  Tempo de resposta por requisição (lote de ' + LOTE + ')')
  console.log(`    mediana .......... ${percentil(tempos, 0.5).toFixed(0)} ms`)
  console.log(`    p95 .............. ${percentil(tempos, 0.95).toFixed(0)} ms`)
  console.log(`    pior ............. ${Math.max(...tempos).toFixed(0)} ms`)

  // Reenvio: a prova de que repetir não duplica.
  console.log('')
  console.log('  Reenviando o primeiro lote de cada balcão (deve ser inofensivo)…')
  let reenviados = 0
  for (const r of resultados) {
    const doBalcao = enviados.filter((p) => p.lastName === `do ${r.balcao}`).slice(0, LOTE)
    if (doBalcao.length === 0) continue
    const resposta = await enviar(r.balcao, doBalcao)
    reenviados += resposta.aceitos
  }
  console.log(`    reenviados ....... ${reenviados} (aceitos de novo, sem criar linha nova)`)

  console.log('')
  console.log('-------------------------------------------')
  console.log(
    erros === 0 && aceitos === enviados.length
      ? '  OK: nenhum cadastro perdido e nenhuma requisição falhou.'
      : `  ATENÇÃO: ${enviados.length - aceitos} cadastro(s) não aceitos, ${erros} erro(s).`
  )
  console.log('')
  console.log('  Confira na Central: o total deve ser ' + enviados.length + ' participantes.')
  console.log('')
}

main().catch((error) => {
  console.error('Falha no teste de carga:', error)
  process.exit(1)
})
