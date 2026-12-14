/**
 * Consulta aos cadastros salvos.
 *
 * Reimprimir cria apenas um registro de impressão: não altera o participante
 * nem acrescenta linha à planilha. Corrigir atualiza a MESMA linha, casada pelo
 * ID do registro.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { CONTATO_PADRAO } from '@shared/contato'
import { formatPhoneBr, fullName } from '@shared/normalize'
import { formatDateTimeBr, formatTimeBr } from '@shared/time'
import type {
  FieldErrors,
  Participant,
  ParticipantInput,
  PrintJobSummary,
  PrintStatus
} from '@shared/types'
import { firstErrorField, MAX_LENGTHS, validateParticipant } from '@shared/validate'

import { Button } from '../components/Button'
import { Field } from '../components/Field'
import { Modal } from '../components/Modal'
import { SecaoInscritos } from '../components/SecaoInscritos'

const PRINT_LABEL: Record<PrintStatus, string> = {
  sent: 'Enviada',
  failed: 'Falhou',
  unconfirmed: 'Não confirmada',
  queued: 'Em andamento'
}

const PRINT_TONE: Record<PrintStatus, string> = {
  sent: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  failed: 'bg-red-50 text-red-700 border-red-200',
  unconfirmed: 'bg-amber-50 text-amber-800 border-amber-200',
  queued: 'bg-ink-100 text-ink-600 border-ink-200'
}

const KIND_LABEL: Record<PrintJobSummary['kind'], string> = {
  first: 'Primeira impressão',
  reprint: 'Reimpressão',
  test: 'Etiqueta de teste'
}

export function Consulta(): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<Participant[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [editing, setEditing] = useState<Participant | null>(null)
  const [removing, setRemoving] = useState<Participant | null>(null)
  const [removalPending, setRemovalPending] = useState(false)
  const [details, setDetails] = useState<{
    participant: Participant
    jobs: PrintJobSummary[]
  } | null>(null)

  const searchRef = useRef<HTMLInputElement>(null)
  const searchRequest = useRef(0)

  const load = useCallback(async (term: string) => {
    const request = ++searchRequest.current
    setLoading(true)
    try {
      const result = await window.api.search(term)
      if (request === searchRequest.current) setRows(result)
    } catch {
      if (request === searchRequest.current) setMessage('Não foi possível atualizar a consulta.')
    } finally {
      if (request === searchRequest.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    searchRef.current?.focus()
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => void load(query), 200)
    return () => clearTimeout(timer)
  }, [load, query])

  const reprint = async (participant: Participant): Promise<void> => {
    setBusyId(participant.id)
    setMessage(null)
    try {
      const attempt = await window.api.reprint(participant.id)
      setMessage(`${fullName(participant)}: ${attempt.message}`)
      await load(query)
    } finally {
      setBusyId(null)
    }
  }

  const openDetails = async (participant: Participant): Promise<void> => {
    const jobs = await window.api.history(participant.id)
    setDetails({ participant, jobs })
  }

  const remove = async (participant: Participant): Promise<void> => {
    setRemovalPending(true)
    setMessage(null)
    try {
      const removed = await window.api.removeParticipant(participant.id)
      setRemoving(null)
      setRows((list) => list.filter((row) => row.id !== participant.id))
      setMessage(removed ? `${fullName(participant)}: cadastro removido` : 'Cadastro já removido.')
      await load(query)
      searchRef.current?.focus()
    } catch {
      setRemoving(null)
      setMessage('Não foi possível remover o cadastro. Tente novamente.')
      searchRef.current?.focus()
    } finally {
      setRemovalPending(false)
    }
  }

  return (
    <div className="mx-auto flex h-full max-w-7xl flex-col gap-4 p-4 sm:p-6">
      <h1 className="text-2xl font-bold tracking-tight text-white">Consulta</h1>
      <header className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1 basis-56">
          <label htmlFor="busca" className="text-sm font-semibold text-ink-200">
            Buscar por nome, e-mail ou empresa
          </label>
          <input
            id="busca"
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Digite para filtrar…"
            enterKeyHint="search"
            className="field-input mt-1"
            spellCheck={false}
          />
        </div>
        <p className="pb-2 text-sm text-ink-300">
          {loading ? 'Buscando…' : `${rows.length} cadastro(s)`}
        </p>
      </header>

      <SecaoInscritos />

      {message ? (
        <p
          role="status"
          className="rounded-lg border border-ink-200 bg-white px-4 py-2 text-sm text-ink-700"
        >
          {message}
        </p>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-xl border border-ink-200 bg-white">
        <table role="table" aria-label="Participantes cadastrados" className="participants-table w-full border-collapse text-sm">
          <thead role="rowgroup" className="sticky top-0 bg-ink-50 text-left text-xs font-semibold text-ink-500">
            <tr role="row">
              <th role="columnheader" scope="col" className="px-4 py-3">Nome</th>
              <th role="columnheader" scope="col" className="px-4 py-3">Empresa / Cargo</th>
              <th role="columnheader" scope="col" className="px-4 py-3">Contato</th>
              <th role="columnheader" scope="col" className="px-4 py-3">Hora</th>
              <th role="columnheader" scope="col" className="px-4 py-3">Planilha</th>
              <th role="columnheader" scope="col" className="px-4 py-3">Etiqueta</th>
              <th role="columnheader" scope="col" className="px-4 py-3 text-right">Ações</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.length === 0 && !loading ? (
              <tr role="row">
                <td role="cell" colSpan={7} className="participant-wide px-4 py-10 text-center text-ink-500">
                  {query
                    ? 'Nenhum cadastro encontrado para esta busca.'
                    : 'Nenhum cadastro ainda.'}
                </td>
              </tr>
            ) : null}

            {rows.map((participant) => (
              <tr role="row" key={participant.id} className="border-b border-ink-100 align-top">
                <td role="cell" className="participant-wide px-4 py-3 font-semibold text-ink-900">{fullName(participant)}</td>
                <td role="cell" className="participant-wide px-4 py-3 text-ink-600">
                  {participant.company || <span className="text-ink-300">—</span>}
                  {participant.jobTitle ? (
                    <span className="block text-xs text-ink-400">{participant.jobTitle}</span>
                  ) : null}
                </td>
                <td role="cell" className="participant-wide px-4 py-3 text-ink-600">
                  {participant.email}
                  {participant.phone ? (
                    <span className="block text-xs text-ink-400">
                      {formatPhoneBr(participant.phone)}
                    </span>
                  ) : null}
                </td>
                <td role="cell" className="px-4 py-3 text-ink-600">
                  <span aria-hidden="true" className="participant-label">Hora</span>
                  {formatTimeBr(participant.createdAt)}
                </td>
                <td role="cell" className="px-4 py-3">
                  <span aria-hidden="true" className="participant-label">Planilha</span>
                  {participant.excelPending ? (
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                      Pendente
                    </span>
                  ) : participant.excelRow ? (
                    <span className="text-xs text-ink-500">Linha {participant.excelRow}</span>
                  ) : (
                    <span className="text-xs text-ink-300">—</span>
                  )}
                </td>
                <td role="cell" className="px-4 py-3">
                  <span aria-hidden="true" className="participant-label">Etiqueta</span>
                  {participant.lastPrint ? (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-xs font-medium ${PRINT_TONE[participant.lastPrint.status]}`}
                    >
                      {PRINT_LABEL[participant.lastPrint.status]}
                    </span>
                  ) : (
                    <span className="text-xs text-ink-300">—</span>
                  )}
                </td>
                <td role="cell" className="participant-wide px-4 py-3">
                  <div className="flex flex-wrap gap-2 md:justify-end">
                    <Button
                      variant="primary"
                      disabled={busyId === participant.id}
                      onClick={() => void reprint(participant)}
                    >
                      Reimprimir
                    </Button>
                    <Button variant="secondary" onClick={() => setEditing(participant)}>
                      Corrigir
                    </Button>
                    <Button variant="ghost" onClick={() => void openDetails(participant)}>
                      Detalhes
                    </Button>
                    <Button variant="danger" onClick={() => setRemoving(participant)}>
                      Remover
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing ? (
        <EditModal
          participant={editing}
          onClose={() => setEditing(null)}
          onSaved={async (updated, reprintNow) => {
            setEditing(null)
            setMessage(`${fullName(updated)}: cadastro corrigido`)
            if (reprintNow) await reprint(updated)
            else await load(query)
          }}
        />
      ) : null}

      {removing ? (
        <Modal
          title="Remover cadastro?"
          tone="warning"
          onClose={() => {
            if (!removalPending) {
              setRemoving(null)
              searchRef.current?.focus()
            }
          }}
          footer={
            <>
              <Button variant="secondary" disabled={removalPending} onClick={() => {
                setRemoving(null)
                searchRef.current?.focus()
              }}>
                Cancelar
              </Button>
              <Button variant="danger" disabled={removalPending} onClick={() => void remove(removing)}>
                Remover cadastro
              </Button>
            </>
          }
        >
          <p>
            O cadastro de <strong>{fullName(removing)}</strong> será removido da Consulta, do
            Painel e da planilha consolidada da Central.
          </p>
        </Modal>
      ) : null}

      {details ? (
        <Modal
          title={`Histórico — ${fullName(details.participant)}`}
          onClose={() => setDetails(null)}
          footer={
            <Button variant="secondary" onClick={() => setDetails(null)}>
              Fechar
            </Button>
          }
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-ink-500">Cadastrado em</dt>
            <dd>{formatDateTimeBr(details.participant.createdAt)}</dd>
            {details.participant.updatedAt ? (
              <>
                <dt className="text-ink-500">Corrigido em</dt>
                <dd>{formatDateTimeBr(details.participant.updatedAt)}</dd>
              </>
            ) : null}
            <dt className="text-ink-500">Linha na planilha</dt>
            <dd>
              {details.participant.excelPending
                ? 'pendente de gravação'
                : (details.participant.excelRow ?? '—')}
            </dd>
            <dt className="text-ink-500">ID do registro</dt>
            <dd className="font-mono text-xs break-all">{details.participant.uuid}</dd>
          </dl>

          <h3 className="mt-5 text-sm font-semibold text-ink-800">Impressões</h3>
          {details.jobs.length === 0 ? (
            <p className="mt-1 text-sm text-ink-500">Nenhuma impressão registrada.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {details.jobs.map((job) => (
                <li key={job.id} className="rounded-lg border border-ink-100 px-3 py-2 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-ink-800">{KIND_LABEL[job.kind]}</span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-xs font-medium ${PRINT_TONE[job.status]}`}
                    >
                      {PRINT_LABEL[job.status]}
                    </span>
                  </div>
                  <p className="text-xs text-ink-400">{formatDateTimeBr(job.createdAt)}</p>
                  {job.failureReason ? (
                    <p className="mt-1 text-xs text-red-700">{job.failureReason}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}

          <p className="mt-4 text-xs text-ink-500">
            &ldquo;Enviada&rdquo; significa que o Windows aceitou o trabalho de impressão. Não é
            confirmação de que a etiqueta saiu fisicamente.
          </p>
        </Modal>
      ) : null}
    </div>
  )
}

interface EditModalProps {
  participant: Participant
  onClose: () => void
  onSaved: (updated: Participant, reprintNow: boolean) => Promise<void>
}

function EditModal({ participant, onClose, onSaved }: EditModalProps): React.JSX.Element {
  const [values, setValues] = useState<ParticipantInput>({
    firstName: participant.firstName,
    lastName: participant.lastName,
    email: participant.email,
    phone: participant.phone,
    company: participant.company,
    jobTitle: participant.jobTitle
  })
  // O nome do crachá vem da lista de inscritos e é o que sai impresso; fica
  // editável porque, errado, nenhuma reimpressão o corrigiria.
  const [badgeName, setBadgeName] = useState(participant.badgeName)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [saving, setSaving] = useState(false)

  const save = async (reprintNow: boolean): Promise<void> => {
    const { ok, errors: validation, value } = validateParticipant(values)
    if (!ok) {
      setErrors(validation)
      return
    }
    setErrors({})
    setSaving(true)
    try {
      const result = await window.api.update(participant.id, value, badgeName.trim())
      if (result.kind === 'created') {
        await onSaved(result.participant, reprintNow)
        return
      }
      if (result.kind === 'invalid') setErrors(result.errors)
    } finally {
      setSaving(false)
    }
  }

  const firstError = firstErrorField(errors)

  return (
    <Modal
      title="Corrigir cadastro"
      onClose={onClose}
      footer={
        <>
          <Button variant="primary" disabled={saving} onClick={() => void save(false)}>
            Salvar
          </Button>
          <Button variant="secondary" disabled={saving} onClick={() => void save(true)}>
            Salvar e reimprimir
          </Button>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            Cancelar
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          id="edit-firstName"
          label="Nome"
          required
          value={values.firstName}
          onChange={(value) => setValues((v) => ({ ...v, firstName: value }))}
          error={errors.firstName}
          maxLength={MAX_LENGTHS.firstName}
        />
        <Field
          id="edit-lastName"
          label="Sobrenome"
          value={values.lastName}
          onChange={(value) => setValues((v) => ({ ...v, lastName: value }))}
          error={errors.lastName}
          maxLength={MAX_LENGTHS.lastName}
        />
        <Field
          id="edit-email"
          label="E-mail"
          type="email"
          value={values.email}
          onChange={(value) => setValues((v) => ({ ...v, email: value }))}
          error={errors.email}
          maxLength={MAX_LENGTHS.email}
          padrao={CONTATO_PADRAO.email}
        />
        <Field
          id="edit-phone"
          label="Telefone"
          type="tel"
          value={values.phone}
          onChange={(value) => setValues((v) => ({ ...v, phone: value }))}
          error={errors.phone}
          maxLength={MAX_LENGTHS.phone}
          padrao={CONTATO_PADRAO.phone}
        />
        <Field
          id="edit-company"
          label="Empresa"
          value={values.company}
          onChange={(value) => setValues((v) => ({ ...v, company: value }))}
          error={errors.company}
          maxLength={MAX_LENGTHS.company}
        />
        <Field
          id="edit-jobTitle"
          label="Cargo"
          value={values.jobTitle}
          onChange={(value) => setValues((v) => ({ ...v, jobTitle: value }))}
          error={errors.jobTitle}
          maxLength={MAX_LENGTHS.jobTitle}
        />
        <Field
          id="edit-badgeName"
          label="Nome na etiqueta"
          value={badgeName}
          onChange={setBadgeName}
          maxLength={MAX_LENGTHS.firstName + MAX_LENGTHS.lastName}
          hint="Em branco, a etiqueta usa Nome + Sobrenome."
        />
      </div>

      {firstError ? (
        <p role="alert" className="mt-3 text-sm font-medium text-red-600">
          Corrija os campos destacados.
        </p>
      ) : null}

      <p className="mt-4 text-xs text-ink-500">
        A correção reescreve a mesma linha da planilha (ID {participant.uuid.slice(0, 8)}…), sem
        criar outro cadastro.
      </p>
    </Modal>
  )
}
