/**
 * Lista de inscritos, na Consulta da Central.
 *
 * O arquivo entra aqui uma vez; os balcões baixam sozinhos pela rede, em até
 * 15 segundos, sem ninguém tocar em balcão nenhum.
 *
 * Ler e gravar são passos separados de propósito: a prévia mostra quais
 * colunas foram reconhecidas antes de qualquer coisa ir para o banco. Sem
 * isso, um arquivo com cabeçalho diferente importaria lixo em silêncio — e
 * o erro só apareceria no balcão, com fila esperando. Vale em dobro para o
 * PDF, em que as colunas são reconstruídas pela posição do texto na página.
 */

import { useCallback, useEffect, useState, type DragEvent } from 'react'

import {
  INVITEE_HEADERS,
  type ImportMode,
  type ImportPreview,
  type InviteeField,
  type InviteeStatus
} from '@shared/invitees'
import { formatDateTimeBr } from '@shared/time'

import { Button } from './Button'

const ROTULO: Record<InviteeField, string> = {
  ticketCode: 'Nº do ingresso',
  badgeName: 'Nome para crachá',
  firstName: 'Nome',
  lastName: 'Sobrenome',
  email: 'E-mail',
  phone: 'Telefone',
  company: 'Empresa',
  jobTitle: 'Cargo'
}

export function SecaoInscritos(): React.JSX.Element | null {
  const [status, setStatus] = useState<InviteeStatus | null>(null)
  const [previa, setPrevia] = useState<ImportPreview | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [sobre, setSobre] = useState(false)
  const [ocupado, setOcupado] = useState(false)

  const atualizar = useCallback(async () => {
    setStatus(await window.api.inviteeStatus())
  }, [])

  useEffect(() => {
    void atualizar()
  }, [atualizar])

  const lerArquivo = async (caminho: string): Promise<void> => {
    setErro(null)
    setAviso(null)
    setOcupado(true)
    try {
      setPrevia(await window.api.previewInvitees(caminho))
    } catch (e) {
      setPrevia(null)
      setErro((e as Error).message.replace(/^Error:\s*/, ''))
    } finally {
      setOcupado(false)
    }
  }

  const escolher = async (): Promise<void> => {
    setErro(null)
    setAviso(null)
    setOcupado(true)
    try {
      const resultado = await window.api.chooseInviteeFile()
      if (resultado) setPrevia(resultado)
    } catch (e) {
      setErro((e as Error).message.replace(/^Error:\s*/, ''))
    } finally {
      setOcupado(false)
    }
  }

  const confirmar = async (modo: ImportMode, empresa: string): Promise<void> => {
    if (!previa) return
    setOcupado(true)
    try {
      const resultado = await window.api.importInvitees(previa.file, modo, empresa)
      setPrevia(null)
      const repetidos =
        resultado.duplicates > 0 ? ` ${resultado.duplicates} já estavam na lista.` : ''
      setAviso(
        `${resultado.imported} inscrito(s) ${modo === 'adicionar' ? 'adicionados' : 'carregados'}.` +
          `${repetidos} A lista está com ${resultado.list.count}. ` +
          'Os balcões recebem em até 15 segundos.'
      )
      await atualizar()
    } catch (e) {
      setErro((e as Error).message.replace(/^Error:\s*/, ''))
    } finally {
      setOcupado(false)
    }
  }

  const remover = async (): Promise<void> => {
    setOcupado(true)
    try {
      setStatus(await window.api.clearInvitees())
      setAviso('Lista removida. Os balcões também vão limpar a deles.')
    } finally {
      setOcupado(false)
    }
  }

  const soltar = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setSobre(false)
    const arquivo = event.dataTransfer.files[0]
    if (!arquivo) return
    const caminho = window.api.pathForDroppedFile(arquivo)
    if (!caminho) {
      setErro('Não consegui ler o caminho do arquivo. Use o botão "Escolher arquivo".')
      return
    }
    void lerArquivo(caminho)
  }

  // Nos balcões a lista chega pela rede; não há o que importar aqui.
  if (!status?.canImport) return null

  return (
    <section className="rounded-xl border border-ink-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink-800">Inscritos</h2>
          <p className="mt-1 text-sm text-ink-500">
            Carregue aqui a lista de quem já se inscreveu. Os balcões recebem a lista sozinhos
            e passam a sugerir os dados enquanto o operador digita o nome.
          </p>
        </div>
        {status.list ? (
          <Button variant="ghost" disabled={ocupado} onClick={() => void remover()}>
            Remover lista
          </Button>
        ) : null}
      </div>

      {status.list ? (
        <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <strong>{status.list.count} inscrito(s)</strong> carregados de{' '}
          <span className="font-mono text-xs">{status.list.source}</span> em{' '}
          {formatDateTimeBr(status.list.importedAt)}.
        </p>
      ) : null}

      <div
        onDragOver={(event) => {
          event.preventDefault()
          setSobre(true)
        }}
        onDragLeave={() => setSobre(false)}
        onDrop={soltar}
        className={`mt-3 rounded-xl border-2 border-dashed px-4 text-center text-sm transition-colors ${
          status.list ? 'py-3' : 'py-6'
        } ${sobre ? 'border-brand-500 bg-brand-500/5 text-ink-800' : 'border-ink-200 text-ink-500'}`}
      >
        <p>
          {ocupado
            ? 'Lendo o arquivo…'
            : status.list
              ? 'Arraste outro arquivo para cá para substituir a lista.'
              : 'Arraste a lista para cá, ou use o botão abaixo.'}
        </p>
        {status.list ? null : (
          <>
            <p className="mt-1 text-xs text-ink-400">
              Aceita <strong>.xlsx</strong>, <strong>.csv</strong> e <strong>.pdf</strong>. Precisa
              ter ao menos a coluna Nome — nome inteiro numa coluna só também serve.
            </p>
            <p className="mt-1 text-xs text-ink-400">
              No PDF, vale tabela com linha de títulos ou uma pessoa por linha com o e-mail junto
              — confira a prévia antes de confirmar.
            </p>
          </>
        )}
        <Button variant="secondary" disabled={ocupado} className="mt-3" onClick={() => void escolher()}>
          Escolher arquivo
        </Button>
      </div>

      {erro ? (
        <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {erro}
        </p>
      ) : null}

      {aviso ? (
        <p role="status" className="mt-3 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 text-sm text-ink-700">
          {aviso}
        </p>
      ) : null}

      {previa ? (
        <Previa
          key={previa.file}
          previa={previa}
          ocupado={ocupado}
          listaAtual={status.list}
          onConfirmar={confirmar}
          onCancelar={() => setPrevia(null)}
        />
      ) : null}
    </section>
  )
}

function Previa({
  previa,
  ocupado,
  listaAtual,
  onConfirmar,
  onCancelar
}: {
  previa: ImportPreview
  ocupado: boolean
  /** Lista já carregada, quando existe: é o que habilita somar em vez de trocar. */
  listaAtual: InviteeStatus['list']
  onConfirmar: (modo: ImportMode, empresa: string) => Promise<void>
  onCancelar: () => void
}): React.JSX.Element {
  const campos = Object.keys(INVITEE_HEADERS) as InviteeField[]
  const vazio = previa.validRows === 0
  const [empresa, setEmpresa] = useState('')

  return (
    <div className="mt-4 rounded-xl border border-ink-200 bg-ink-50 p-4">
      <h3 className="text-sm font-semibold text-ink-900">
        Confira antes de carregar — {previa.source}
      </h3>

      <p className="mt-1 text-sm text-ink-600">
        {previa.validRows} linha(s) com nome, de {previa.totalRows} lidas.
      </p>

      <div className="mt-3">
        <p className="text-xs font-semibold tracking-wide text-ink-500 uppercase">Colunas</p>
        <ul className="mt-1 grid gap-1 text-sm sm:grid-cols-2">
          {campos.map((campo) => {
            const achou = previa.matched[campo]
            return (
              <li key={campo} className={achou ? 'text-ink-800' : 'text-ink-400'}>
                {achou ? '✓' : '—'} {ROTULO[campo]}
                {achou ? <span className="text-ink-500"> ← “{achou}”</span> : ' (não encontrada)'}
              </li>
            )
          })}
        </ul>
        {previa.ignoredColumns.length > 0 ? (
          <p className="mt-2 text-xs text-ink-400">
            Colunas ignoradas: {previa.ignoredColumns.join(', ')}
          </p>
        ) : null}
        {previa.fullNameColumn ? (
          <p className="mt-2 text-xs text-ink-600">
            Não há coluna de sobrenome: a coluna “{previa.fullNameColumn}” traz o nome inteiro.
            O primeiro nome vira <strong>Nome</strong> e o resto vira <strong>Sobrenome</strong> —
            confira nos primeiros inscritos abaixo.
          </p>
        ) : null}
      </div>

      {previa.matched.company ? null : (
        <label className="mt-3 flex max-w-xs flex-col gap-1">
          <span className="text-sm font-semibold text-ink-700">Empresa de todos (opcional)</span>
          <input
            value={empresa}
            onChange={(event) => setEmpresa(event.target.value)}
            placeholder="Ex.: Sicredi"
            maxLength={80}
            className="field-input"
          />
          <span className="text-xs text-ink-500">
            O arquivo não tem coluna de empresa. O que você escrever aqui entra como empresa de
            todos os inscritos deste arquivo; em branco, o campo fica para o balcão preencher.
          </span>
        </label>
      )}

      {previa.sample.length > 0 ? (
        <div className="mt-3">
          <p className="text-xs font-semibold tracking-wide text-ink-500 uppercase">
            Primeiros inscritos
          </p>
          <ul className="mt-1 space-y-1 text-sm text-ink-700">
            {previa.sample.map((p, i) => (
              <li key={i}>
                <strong>
                  {p.firstName} {p.lastName}
                </strong>
                {p.company ? ` — ${p.company}` : ''}
                {p.email ? ` · ${p.email}` : ''}
                {p.phone ? ` · ${p.phone}` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {previa.skipped.length > 0 ? (
        <p className="mt-3 text-xs text-amber-700">
          {previa.skipped.length} linha(s) sem nome foram ignoradas (a primeira na linha{' '}
          {previa.skipped[0]?.row}).
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {listaAtual ? (
          <>
            <Button
              variant="primary"
              disabled={ocupado || vazio}
              onClick={() => void onConfirmar('adicionar', empresa)}
            >
              Adicionar à lista ({previa.validRows})
            </Button>
            <Button
              variant="secondary"
              disabled={ocupado || vazio}
              onClick={() => void onConfirmar('substituir', empresa)}
            >
              Substituir a lista
            </Button>
          </>
        ) : (
          <Button
            variant="primary"
            disabled={ocupado || vazio}
            onClick={() => void onConfirmar('substituir', empresa)}
          >
            Carregar {previa.validRows} inscrito(s)
          </Button>
        )}
        <Button variant="ghost" disabled={ocupado} onClick={onCancelar}>
          Cancelar
        </Button>
      </div>

      <p className="mt-2 text-xs text-ink-500">
        {listaAtual ? (
          <>
            <strong>Adicionar</strong> soma aos {listaAtual.count} que já estão na lista — quem já
            está não entra de novo. <strong>Substituir</strong> troca a lista inteira pelo que está
            nesta prévia.{' '}
          </>
        ) : null}
        Isto não mexe em nenhum cadastro já feito.
      </p>
    </div>
  )
}
