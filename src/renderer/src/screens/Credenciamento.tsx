/**
 * Tela de credenciamento com os dados do participante e o retorno do cadastro.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import type { Invitee } from '@shared/invitees'
import { fullName } from '@shared/normalize'
import { formatTimeBr } from '@shared/time'
import type { FieldErrors, Participant, ParticipantInput } from '@shared/types'
import { firstErrorField, MAX_LENGTHS, validateParticipant } from '@shared/validate'

import { Button } from '../components/Button'
import {
  ConfirmationBar,
  type Feedback,
  type StepState
} from '../components/ConfirmationBar'
import { Field } from '../components/Field'
import { Modal } from '../components/Modal'
import { SugestoesInscritos } from '../components/SugestoesInscritos'
import eventBackground from '../assets/evento.jpg'

const EMPTY: ParticipantInput = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  company: '',
  jobTitle: ''
}

const AUTO_DISMISS_MS = 4_500
/** Espera para não consultar a lista a cada tecla, sem o operador sentir atraso. */
const SUGGEST_DEBOUNCE_MS = 150
/** Abaixo disso a busca traria meia lista; acima, o operador já digitou o bastante. */
const SUGGEST_MIN_CHARS = 2
/** Se um evento de progresso se perder, reconciliamos pelo estado do banco. */
const RECONCILE_MS = 8_000

function deriveSteps(participant: Participant): { excel: StepState; print: StepState } {
  return {
    excel: participant.excelPending ? 'pending' : 'ok',
    print:
      participant.lastPrint == null
        ? 'running'
        : participant.lastPrint.status === 'sent'
          ? 'ok'
          : 'failed'
  }
}

interface CredenciamentoProps {
  backgroundUrl: string | null
  scrimOpacity: number
}

export function Credenciamento({
  backgroundUrl,
  scrimOpacity
}: CredenciamentoProps): React.JSX.Element {
  const [values, setValues] = useState<ParticipantInput>(EMPTY)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [duplicate, setDuplicate] = useState<Participant | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  // Sugestões da lista de inscritos. `buscando` é o que mantém a lista fechada
  // depois de escolher ou desistir: sem ele, preencher os campos reabriria a
  // lista em cima do que o operador acabou de escolher.
  const [sugestoes, setSugestoes] = useState<Invitee[]>([])
  const [indiceSugestao, setIndiceSugestao] = useState(0)
  const [buscando, setBuscando] = useState(false)
  const [campoNome, setCampoNome] = useState<'firstName' | 'lastName' | null>(null)

  const tokenRef = useRef<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const firstNameRef = useRef<HTMLInputElement>(null)
  const lastNameRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const phoneRef = useRef<HTMLInputElement>(null)
  const companyRef = useRef<HTMLInputElement>(null)
  const jobTitleRef = useRef<HTMLInputElement>(null)
  /**
   * Índice da sugestão em foco, espelhado num ref.
   *
   * Duas teclas em sequência rápida podem ser tratadas antes de o React
   * re-renderizar: lendo do estado, a segunda seta veria o índice antigo e a
   * escolha cairia na pessoa errada. O ref é sempre o valor de agora.
   */
  const indiceSugestaoRef = useRef(0)

  const refs: Record<keyof ParticipantInput, React.RefObject<HTMLInputElement | null>> = {
    firstName: firstNameRef,
    lastName: lastNameRef,
    email: emailRef,
    phone: phoneRef,
    company: companyRef,
    jobTitle: jobTitleRef
  }

  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) {
      firstNameRef.current?.focus({ preventScroll: true })
    }
  }, [])

  // Consulta a lista de inscritos enquanto o operador digita o nome. A busca
  // acontece no banco local do próprio balcão, então responde na hora e
  // continua funcionando se a rede cair.
  useEffect(() => {
    if (!buscando) {
      setSugestoes([])
      return
    }
    const termo = `${values.firstName} ${values.lastName}`.trim()
    if (termo.length < SUGGEST_MIN_CHARS) {
      setSugestoes([])
      return
    }

    let vivo = true
    const timer = setTimeout(() => {
      window.api
        .searchInvitees(termo)
        .then((lista) => {
          if (!vivo) return
          setSugestoes(lista)
          indiceSugestaoRef.current = 0
          setIndiceSugestao(0)
        })
        .catch(() => {
          if (vivo) setSugestoes([])
        })
    }, SUGGEST_DEBOUNCE_MS)

    return () => {
      vivo = false
      clearTimeout(timer)
    }
  }, [buscando, values.firstName, values.lastName])

  // Progresso das etapas assíncronas do último cadastro.
  useEffect(() => {
    return window.api.onStep((event) => {
      setFeedback((current) => {
        if (!current || current.uuid !== event.uuid) return current
        const state: StepState =
          event.status === 'running'
            ? 'running'
            : event.status === 'ok'
              ? 'ok'
              : event.status === 'pending'
                ? 'pending'
                : 'failed'
        return event.step === 'excel'
          ? { ...current, excel: state, excelMessage: event.message }
          : { ...current, print: state, printMessage: event.message }
      })
    })
  }, [])

  // Some sozinha quando tudo deu certo; insiste quando algo precisa de atenção.
  useEffect(() => {
    if (!feedback) return
    if (feedback.excel !== 'ok' || feedback.print !== 'ok') return
    const timer = setTimeout(() => setFeedback(null), AUTO_DISMISS_MS)
    return () => clearTimeout(timer)
  }, [feedback])

  // Rede de segurança: nenhum cadastro fica "em andamento" para sempre.
  useEffect(() => {
    if (!feedback) return
    if (feedback.excel !== 'running' && feedback.print !== 'running') return
    const id = feedback.participantId
    const timer = setTimeout(() => {
      void window.api.get(id).then((participant) => {
        if (!participant) return
        setFeedback((current) =>
          current && current.participantId === id
            ? { ...current, ...deriveSteps(participant) }
            : current
        )
      })
    }, RECONCILE_MS)
    return () => clearTimeout(timer)
  }, [feedback])

  const apontarSugestao = useCallback((indice: number) => {
    indiceSugestaoRef.current = indice
    setIndiceSugestao(indice)
  }, [])

  const fecharSugestoes = useCallback(() => {
    setBuscando(false)
    setSugestoes([])
    setCampoNome(null)
  }, [])

  /** Preenche os seis campos; tudo segue editável antes de credenciar. */
  const escolherInscrito = useCallback(
    (inscrito: Invitee) => {
      setValues({
        firstName: inscrito.firstName,
        lastName: inscrito.lastName,
        email: inscrito.email,
        phone: inscrito.phone,
        company: inscrito.company,
        jobTitle: inscrito.jobTitle
      })
      setErrors({})
      fecharSugestoes()
      firstNameRef.current?.focus()
    },
    [fecharSugestoes]
  )

  /**
   * Teclado dos campos de nome, com a lista aberta.
   *
   * Enter precisa ESCOLHER a sugestão, não cadastrar: com a lista na tela, o
   * atalho de sempre credenciaria a pessoa errada. Esc fecha só a lista — e
   * `stopPropagation` impede que o Esc do formulário limpe tudo de uma vez.
   */
  const onNomeKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (sugestoes.length === 0) return

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const passo = event.key === 'ArrowDown' ? 1 : -1
        apontarSugestao((indiceSugestaoRef.current + passo + sugestoes.length) % sugestoes.length)
        return
      }
      if (event.key === 'Enter' && !event.ctrlKey) {
        const escolhido = sugestoes[indiceSugestaoRef.current]
        if (!escolhido) return
        event.preventDefault()
        event.stopPropagation()
        escolherInscrito(escolhido)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        fecharSugestoes()
        return
      }
      if (event.key === 'Tab') fecharSugestoes()
    },
    [apontarSugestao, escolherInscrito, fecharSugestoes, sugestoes]
  )

  const focusFirstError = useCallback((validation: FieldErrors) => {
    const field = firstErrorField(validation)
    if (field) refs[field].current?.focus()
  }, [])

  const reset = useCallback(() => {
    tokenRef.current = null
    setValues(EMPTY)
    setErrors({})
    setDuplicate(null)
    fecharSugestoes()
    firstNameRef.current?.focus()
  }, [fecharSugestoes])

  const submit = useCallback(
    async (force: boolean) => {
      if (submitting) return

      const { ok, errors: validation, value } = validateParticipant(values)
      if (!ok) {
        setErrors(validation)
        focusFirstError(validation)
        return
      }
      setErrors({})

      // O token é criado uma vez por tentativa e reaproveitado se o operador
      // passar pelo diálogo de duplicidade: duas chamadas com o mesmo token
      // nunca geram dois cadastros.
      const requestToken = tokenRef.current ?? crypto.randomUUID()
      tokenRef.current = requestToken

      setSubmitting(true)
      try {
        const result = await window.api.register(value, { requestToken, force })

        if (result.kind === 'created' || result.kind === 'already-registered') {
          const participant = result.participant
          tokenRef.current = null
          setDuplicate(null)
          setValues(EMPTY)
          setBuscando(false)
          setSugestoes([])
          setCampoNome(null)
          setFeedback({
            uuid: participant.uuid,
            participantId: participant.id,
            name: fullName(participant),
            ...(result.kind === 'created'
              ? { excel: 'running' as StepState, print: 'running' as StepState }
              : deriveSteps(participant))
          })
          if (window.matchMedia('(pointer: fine)').matches) {
            firstNameRef.current?.focus({ preventScroll: true })
          }
          scrollRef.current?.scrollTo({ top: 0 })
          return
        }

        if (result.kind === 'duplicate') {
          setDuplicate(result.existing)
          return
        }

        setErrors(result.errors)
        focusFirstError(result.errors)
      } catch {
        setErrors({ firstName: 'Erro inesperado ao salvar. Tente novamente.' })
      } finally {
        setSubmitting(false)
      }
    },
    [focusFirstError, submitting, values]
  )

  const onSubmitForm = (event: FormEvent): void => {
    event.preventDefault()
    void submit(false)
  }

  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      reset()
      return
    }
    if (event.key === 'Enter' && event.ctrlKey) {
      event.preventDefault()
      void submit(false)
    }
  }

  const reprintExisting = async (participant: Participant): Promise<void> => {
    setDuplicate(null)
    tokenRef.current = null
    setValues(EMPTY)
    firstNameRef.current?.focus()

    setBusy(true)
    try {
      const attempt = await window.api.reprint(participant.id)
      const steps = deriveSteps(participant)
      setFeedback({
        uuid: participant.uuid,
        participantId: participant.id,
        name: fullName(participant),
        excel: steps.excel,
        print: attempt.status === 'sent' ? 'ok' : 'failed',
        printMessage: attempt.message
      })
    } finally {
      setBusy(false)
    }
  }

  const syncExcel = async (): Promise<void> => {
    setBusy(true)
    try {
      const report = await window.api.excelSyncNow()
      setFeedback((current) =>
        current
          ? {
              ...current,
              excel: report.pending === 0 ? 'ok' : report.locked ? 'pending' : 'failed',
              excelMessage: report.error ?? undefined
            }
          : current
      )
    } finally {
      setBusy(false)
    }
  }

  const reprintCurrent = async (): Promise<void> => {
    if (!feedback) return
    setBusy(true)
    try {
      const attempt = await window.api.reprint(feedback.participantId)
      setFeedback((current) =>
        current
          ? {
              ...current,
              print: attempt.status === 'sent' ? 'ok' : 'failed',
              printMessage: attempt.message
            }
          : current
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="registration-screen">
      <img
        src={backgroundUrl ?? eventBackground}
        alt=""
        className="registration-background"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-ink-900"
        style={{ opacity: scrimOpacity }}
      />

      <div ref={scrollRef} className="registration-scroll">
        <div className="registration-layout">
          <header className="registration-intro">
            <h1>Credenciamento</h1>
          </header>

          <div className="registration-content">
            {feedback ? (
              <ConfirmationBar
                feedback={feedback}
                busy={busy}
                onSyncExcel={() => void syncExcel()}
                onReprint={() => void reprintCurrent()}
                onDismiss={() => setFeedback(null)}
              />
            ) : null}
            <form
              onSubmit={onSubmitForm}
              onKeyDown={onFormKeyDown}
              noValidate
              aria-labelledby="registration-form-title"
              className="registration-form"
            >
              <h2 id="registration-form-title" className="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">
                Dados do participante
              </h2>
              <p className="mt-1 text-sm text-ink-500">
                Campos com <span className="text-red-600">*</span> são obrigatórios.
              </p>

              <div className="registration-fields">
                <div className="relative">
                  <Field
                    id="firstName"
                    label="Nome"
                    required
                    value={values.firstName}
                    onChange={(value) => {
                      setBuscando(true)
                      setCampoNome('firstName')
                      setValues((v) => ({ ...v, firstName: value }))
                    }}
                    onKeyDown={onNomeKeyDown}
                    error={errors.firstName}
                    inputRef={firstNameRef}
                    maxLength={MAX_LENGTHS.firstName}
                    autoComplete="off"
                  />
                  {campoNome === 'firstName' ? (
                    <SugestoesInscritos
                      id="sugestoes-nome"
                      sugestoes={sugestoes}
                      indice={indiceSugestao}
                      onEscolher={escolherInscrito}
                      onApontar={apontarSugestao}
                    />
                  ) : null}
                </div>
                <div className="relative">
                  <Field
                    id="lastName"
                    label="Sobrenome"
                    required
                    value={values.lastName}
                    onChange={(value) => {
                      setBuscando(true)
                      setCampoNome('lastName')
                      setValues((v) => ({ ...v, lastName: value }))
                    }}
                    onKeyDown={onNomeKeyDown}
                    error={errors.lastName}
                    inputRef={lastNameRef}
                    maxLength={MAX_LENGTHS.lastName}
                    autoComplete="off"
                  />
                  {campoNome === 'lastName' ? (
                    <SugestoesInscritos
                      id="sugestoes-sobrenome"
                      sugestoes={sugestoes}
                      indice={indiceSugestao}
                      onEscolher={escolherInscrito}
                      onApontar={apontarSugestao}
                    />
                  ) : null}
                </div>
                <Field
                  id="email"
                  label="E-mail"
                  required
                  type="email"
                  autoComplete="email"
                  value={values.email}
                  onChange={(value) => setValues((v) => ({ ...v, email: value }))}
                  error={errors.email}
                  inputRef={emailRef}
                  maxLength={MAX_LENGTHS.email}
                />
                <Field
                  id="phone"
                  label="Telefone"
                  required
                  type="tel"
                  autoComplete="tel"
                  value={values.phone}
                  onChange={(value) => setValues((v) => ({ ...v, phone: value }))}
                  error={errors.phone}
                  inputRef={phoneRef}
                  maxLength={MAX_LENGTHS.phone}
                  hint="Com DDD. Aceita 0 na frente e +55."
                />
                <Field
                  id="company"
                  label="Empresa"
                  required
                  value={values.company}
                  onChange={(value) => setValues((v) => ({ ...v, company: value }))}
                  error={errors.company}
                  inputRef={companyRef}
                  maxLength={MAX_LENGTHS.company}
                />
                <Field
                  id="jobTitle"
                  label="Cargo"
                  required
                  value={values.jobTitle}
                  onChange={(value) => setValues((v) => ({ ...v, jobTitle: value }))}
                  error={errors.jobTitle}
                  inputRef={jobTitleRef}
                  maxLength={MAX_LENGTHS.jobTitle}
                />
              </div>

              <div className="registration-actions mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
                <Button
                  variant="primary"
                  type="submit"
                  disabled={submitting}
                  className="registration-submit"
                >
                  {submitting ? 'Salvando…' : 'Cadastrar e imprimir'}
                </Button>
                <Button variant="ghost" onClick={reset} disabled={submitting}>
                  Limpar
                </Button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {duplicate ? (
        <Modal
          title="Já existe cadastro com este e-mail"
          tone="brand"
          onClose={() => {
            setDuplicate(null)
            emailRef.current?.focus()
          }}
          footer={
            <>
              <Button variant="primary" onClick={() => void reprintExisting(duplicate)}>
                Reimprimir etiqueta
              </Button>
              <Button variant="secondary" onClick={() => void submit(true)}>
                Cadastrar mesmo assim
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setDuplicate(null)
                  emailRef.current?.focus()
                }}
              >
                Cancelar
              </Button>
            </>
          }
        >
          <p className="text-base font-semibold text-ink-900">{fullName(duplicate)}</p>
          <p className="mt-1 text-sm text-ink-600">
            {[duplicate.company, duplicate.jobTitle].filter(Boolean).join(' — ') || 'Sem empresa'}
          </p>
          <p className="mt-1 text-sm text-ink-600">{duplicate.email}</p>
          <p className="mt-3 text-sm text-ink-500">
            Credenciado às {formatTimeBr(duplicate.createdAt)}. Reimprimir não cria outro
            cadastro nem acrescenta linha à planilha.
          </p>
        </Modal>
      ) : null}
    </div>
  )
}
