/**
 * Tela de credenciamento com os dados do participante e o retorno do cadastro.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import { CONTATO_PADRAO } from '@shared/contato'
import type { BuscaPorIngresso, Invitee } from '@shared/invitees'
import { labelName } from '@shared/label'
import { formatPhoneBr, fullName } from '@shared/normalize'
import { formatTimeBr } from '@shared/time'
import {
  SEM_EXTRAS,
  type DuplicateReason,
  type FieldErrors,
  type Participant,
  type ParticipantExtras,
  type ParticipantInput
} from '@shared/types'
import {
  FIELD_ORDER,
  firstErrorField,
  MAX_LENGTHS,
  validateParticipant
} from '@shared/validate'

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

/** Por que a busca por ingresso não achou ninguém, em português e com saída. */
const MENSAGEM_INGRESSO: Record<
  Exclude<BuscaPorIngresso['situacao'], 'achado'>,
  string
> = {
  'sem-lista':
    'Esta máquina não tem lista de inscritos. Importe a lista na Central, em ' +
    'Consulta → Inscritos — os balcões recebem sozinhos pela rede.',
  'lista-sem-ingresso':
    'A lista carregada não tem números de ingresso: ela veio de um arquivo sem a coluna ' +
    '"Nº ingresso". Importe de novo o arquivo do sistema de inscrição na Central, em ' +
    'Consulta → Inscritos.',
  'nao-encontrado':
    'Ingresso não encontrado na lista desta máquina. Confira o código ou importe a lista ' +
    'atualizada na Central — quem se inscreveu depois da exportação não está nela.'
}

/**
 * Conferência do ingresso antes de gravar: mostra de quem é o código digitado.
 *
 * Existe porque imprimir é irreversível — a etiqueta sai e a pessoa leva. Ver
 * o nome antes custa um clique e resolve o caso do código ditado por telefone
 * ou lido de um ingresso amassado.
 */
function PreviaDoIngresso({ inscrito }: { inscrito: Invitee }): React.JSX.Element {
  const linhas: Array<[string, string]> = [
    ['Nome completo', fullName(inscrito)],
    ['E-mail', inscrito.email],
    ['Telefone', formatPhoneBr(inscrito.phone)],
    ['Empresa', inscrito.company],
    ['Cargo', inscrito.jobTitle],
    ['Nº do ingresso', inscrito.ticketCode]
  ]

  return (
    <div className="mt-3 rounded-lg border border-brand-300 bg-brand-50 px-4 py-3">
      <p className="text-xs font-semibold tracking-wide text-ink-500 uppercase">
        Vai sair na etiqueta
      </p>
      <p className="text-xl leading-tight font-bold text-ink-900">{labelName(inscrito)}</p>
      <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        {linhas.map(([rotulo, valor]) => (
          <div key={rotulo} className="flex gap-2">
            <dt className="shrink-0 text-ink-500">{rotulo}:</dt>
            <dd className={valor === '' ? 'text-ink-400 italic' : 'text-ink-800'}>
              {valor === '' ? 'em branco' : valor}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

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
  const [motivoDuplicidade, setMotivoDuplicidade] = useState<DuplicateReason>('email')
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  // Ingresso e nome de crachá da pessoa escolhida na lista. Ficam em ref, e
  // não em estado, porque não desenham nada: só viajam junto do cadastro.
  const extrasRef = useRef<ParticipantExtras>(SEM_EXTRAS)

  // Diálogo de busca pelo número do ingresso. É também a porta do leitor de
  // QR: um leitor USB digita o código e manda Enter, que é o que o campo já
  // espera — por isso a caixa é uma só, sem modo separado para o leitor.
  const [dialogoIngresso, setDialogoIngresso] = useState(false)
  const [codigoIngresso, setCodigoIngresso] = useState('')
  const [erroIngresso, setErroIngresso] = useState('')
  const [buscandoIngresso, setBuscandoIngresso] = useState(false)
  // Quem o código achou, quando o operador pediu para ver antes de imprimir.
  const [previaIngresso, setPreviaIngresso] = useState<Invitee | null>(null)
  const ingressoRef = useRef<HTMLInputElement>(null)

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

  /**
   * Preenche os seis campos; tudo segue editável antes de credenciar.
   *
   * O cursor vai para o primeiro campo EM BRANCO que a lista não preencheu —
   * numa lista sem cargo, é o Cargo. O operador cai direto no que falta, em vez
   * de procurar. A ordem é a visual do formulário, não a dos obrigatórios: com
   * o cadastro aceitando campo vazio, "obrigatório" deixaria de apontar para
   * onde o operador precisa digitar.
   */
  const escolherInscrito = useCallback(
    (inscrito: Invitee) => {
      const preenchidos: ParticipantInput = {
        firstName: inscrito.firstName,
        lastName: inscrito.lastName,
        email: inscrito.email,
        phone: inscrito.phone,
        company: inscrito.company,
        jobTitle: inscrito.jobTitle
      }
      setValues(preenchidos)
      extrasRef.current = { ticketCode: inscrito.ticketCode, badgeName: inscrito.badgeName }
      setErrors({})
      fecharSugestoes()

      const faltando = FIELD_ORDER.find((campo) => preenchidos[campo].trim() === '')
      const destino = faltando ? refs[faltando] : firstNameRef
      destino.current?.focus()
    },
    // `refs` é reconstruído a cada render com os mesmos objetos de ref; não
    // entra na dependência, como no resto da tela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    extrasRef.current = SEM_EXTRAS
    setValues(EMPTY)
    setErrors({})
    setDuplicate(null)
    fecharSugestoes()
    firstNameRef.current?.focus()
  }, [fecharSugestoes])

  /**
   * `dados` e `extras` existem para o caminho do ingresso: ele credencia sem
   * passar pelo formulário, e esperar o `setValues` chegar ao estado
   * cadastraria a pessoa anterior.
   */
  const submit = useCallback(
    async (force: boolean, dados?: ParticipantInput, extras?: ParticipantExtras) => {
      if (submitting) return

      if (extras) extrasRef.current = extras
      const { ok, errors: validation, value } = validateParticipant(dados ?? values)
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
        const result = await window.api.register(value, {
          requestToken,
          force,
          extras: extrasRef.current
        })

        if (result.kind === 'created' || result.kind === 'already-registered') {
          const participant = result.participant
          tokenRef.current = null
          extrasRef.current = SEM_EXTRAS
          setDuplicate(null)
          setValues(EMPTY)
          setBuscando(false)
          setSugestoes([])
          setCampoNome(null)
          setFeedback({
            uuid: participant.uuid,
            participantId: participant.id,
            // O nome que foi para a etiqueta, que pode ser o do crachá.
            name: labelName(participant),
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
          setMotivoDuplicidade(result.reason)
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

  /**
   * Credenciar pelo número do ingresso.
   *
   * Acha na lista e grava direto — a pessoa já comprou o ingresso, os dados já
   * são dela, e o balcão não precisa digitar nada. Código errado dá "não
   * encontrado": como a comparação é por igualdade, um caractere trocado nunca
   * imprime a etiqueta de outra pessoa.
   */
  const buscarPorIngresso = useCallback(async (apenasVisualizar = false): Promise<void> => {
    const digitado = codigoIngresso.trim()
    if (digitado === '' || buscandoIngresso) return

    setBuscandoIngresso(true)
    setErroIngresso('')
    try {
      const resultado = await window.api.inviteeByTicket(digitado)

      if (resultado.situacao !== 'achado') {
        // Cada causa pede uma ação diferente: mandar conferir o código é
        // inútil quando o problema é a lista que está carregada.
        setErroIngresso(MENSAGEM_INGRESSO[resultado.situacao])
        setPreviaIngresso(null)
        // O código fica à vista — "confira o código" não serve de nada com o
        // campo apagado —, mas selecionado: a próxima leitura do QR substitui
        // tudo, em vez de emendar no texto anterior.
        ingressoRef.current?.focus()
        ingressoRef.current?.select()
        return
      }

      const inscrito = resultado.invitee

      if (apenasVisualizar) {
        setPreviaIngresso(inscrito)
        return
      }

      const dados: ParticipantInput = {
        firstName: inscrito.firstName,
        lastName: inscrito.lastName,
        email: inscrito.email,
        phone: inscrito.phone,
        company: inscrito.company,
        jobTitle: inscrito.jobTitle
      }

      setDialogoIngresso(false)
      setCodigoIngresso('')
      setPreviaIngresso(null)
      // O formulário recebe os dados antes de gravar: se o cadastro cair no
      // diálogo de duplicidade, "Cadastrar mesmo assim" tem o que cadastrar e
      // o operador enxerga de quem se trata.
      setValues(dados)
      setErrors({})
      fecharSugestoes()
      await submit(false, dados, {
        ticketCode: inscrito.ticketCode,
        badgeName: inscrito.badgeName
      })
    } catch {
      setErroIngresso('Erro inesperado ao procurar o ingresso. Tente de novo.')
    } finally {
      setBuscandoIngresso(false)
    }
  }, [buscandoIngresso, codigoIngresso, fecharSugestoes, submit])

  const abrirDialogoIngresso = useCallback((): void => {
    setErroIngresso('')
    setCodigoIngresso('')
    setPreviaIngresso(null)
    setDialogoIngresso(true)
  }, [])

  // F2 em qualquer lugar da tela abre a busca por ingresso. Com um diálogo
  // aberto, não: Esc fecha primeiro, para o operador não empilhar janelas.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'F2' || dialogoIngresso || duplicate) return
      event.preventDefault()
      abrirDialogoIngresso()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [abrirDialogoIngresso, dialogoIngresso, duplicate])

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
        name: labelName(participant),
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
                Só o <span className="font-semibold text-ink-700">Nome</span> é obrigatório. Em
                E-mail e Telefone, clique na label para usar o padrão da organização.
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
                      extrasRef.current = { ...extrasRef.current, badgeName: '' }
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
                    value={values.lastName}
                    onChange={(value) => {
                      setBuscando(true)
                      setCampoNome('lastName')
                      extrasRef.current = { ...extrasRef.current, badgeName: '' }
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
                  type="email"
                  autoComplete="email"
                  value={values.email}
                  onChange={(value) => setValues((v) => ({ ...v, email: value }))}
                  error={errors.email}
                  inputRef={emailRef}
                  maxLength={MAX_LENGTHS.email}
                  padrao={CONTATO_PADRAO.email}
                />
                <Field
                  id="phone"
                  label="Telefone"
                  type="tel"
                  autoComplete="tel"
                  value={values.phone}
                  onChange={(value) => setValues((v) => ({ ...v, phone: value }))}
                  error={errors.phone}
                  inputRef={phoneRef}
                  maxLength={MAX_LENGTHS.phone}
                  padrao={CONTATO_PADRAO.phone}
                />
                <Field
                  id="company"
                  label="Empresa"
                  value={values.company}
                  onChange={(value) => setValues((v) => ({ ...v, company: value }))}
                  error={errors.company}
                  inputRef={companyRef}
                  maxLength={MAX_LENGTHS.company}
                />
                <Field
                  id="jobTitle"
                  label="Cargo"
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

              <div className="mt-3">
                <Button
                  variant="secondary"
                  onClick={abrirDialogoIngresso}
                  disabled={submitting}
                  className="w-full sm:w-auto"
                >
                  Código do ingresso
                </Button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {dialogoIngresso ? (
        <Modal
          title="Credenciar pelo código do ingresso"
          initialFocusRef={ingressoRef}
          onClose={() => setDialogoIngresso(false)}
          footer={
            <>
              <Button
                variant="secondary"
                disabled={buscandoIngresso || codigoIngresso.trim() === ''}
                onClick={() => void buscarPorIngresso(true)}
              >
                Visualizar
              </Button>
              <Button
                variant="primary"
                disabled={buscandoIngresso || codigoIngresso.trim() === ''}
                onClick={() => void buscarPorIngresso()}
              >
                {buscandoIngresso ? 'Procurando…' : 'Credenciar e imprimir'}
              </Button>
              <Button variant="ghost" onClick={() => setDialogoIngresso(false)}>
                Cancelar
              </Button>
            </>
          }
        >
          <label className="flex flex-col gap-1">
            <span className="text-sm font-semibold text-ink-700">
              Número do ingresso
            </span>
            <input
              ref={ingressoRef}
              value={codigoIngresso}
              onChange={(event) => {
                setCodigoIngresso(event.target.value)
                setErroIngresso('')
                // A prévia é de outro código assim que a primeira tecla cai.
                setPreviaIngresso(null)
              }}
              onKeyDown={(event) => {
                // Enter confirma — é também o que um leitor de QR manda no
                // fim da leitura, sem o operador encostar no teclado.
                if (event.key !== 'Enter') return
                event.preventDefault()
                event.stopPropagation()
                void buscarPorIngresso()
              }}
              placeholder="V08Z-24-YPFJ"
              spellCheck={false}
              autoComplete="off"
              maxLength={40}
              className="field-input font-mono tracking-wider uppercase"
            />
          </label>

          {erroIngresso ? (
            <p role="alert" className="mt-2 text-sm font-medium text-red-600">
              {erroIngresso}
            </p>
          ) : previaIngresso ? (
            <PreviaDoIngresso inscrito={previaIngresso} />
          ) : (
            <p className="mt-2 text-sm text-ink-500">
              Está no ingresso da pessoa, ao lado do QR Code. Achando na lista, o cadastro é
              gravado e a etiqueta sai na hora — hífens e maiúsculas não importam.
              <strong className="font-semibold"> Visualizar</strong> mostra de quem é o código
              sem imprimir nada.
            </p>
          )}
        </Modal>
      ) : null}

      {duplicate ? (
        <Modal
          title={
            motivoDuplicidade === 'ingresso'
              ? 'Este ingresso já foi credenciado'
              : 'Já existe cadastro com este e-mail'
          }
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
          <p className="mt-1 text-sm text-ink-600">
            {motivoDuplicidade === 'ingresso' ? (
              <span className="font-mono">{duplicate.ticketCode}</span>
            ) : (
              duplicate.email
            )}
          </p>
          <p className="mt-3 text-sm text-ink-500">
            Credenciado às {formatTimeBr(duplicate.createdAt)}. Reimprimir não cria outro
            cadastro nem acrescenta linha à planilha.
          </p>
        </Modal>
      ) : null}
    </div>
  )
}
