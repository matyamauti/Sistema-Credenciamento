/**
 * Mantém a máquina acordada enquanto o aplicativo está aberto.
 *
 * Num evento, o notebook ocioso entre um participante e outro acaba suspenso
 * pelo Windows. No Balcão isso interrompe o batimento e a Central passa a
 * mostrá-lo como "sem contato"; na Central, pior: ela para de receber.
 *
 * Usamos `prevent-app-suspension`, e não `prevent-display-sleep`, de
 * propósito: o sistema continua ativo mas a tela ainda pode apagar, o que
 * poupa bateria sem derrubar a rede. Uma tecla acende a tela de volta e o
 * aplicativo nunca foi suspenso.
 *
 * **Limite honesto:** isto impede apenas a suspensão por ociosidade. Fechar a
 * tampa ou apertar o botão de energia é uma ação explícita do usuário, e
 * nenhum aplicativo a cancela — isso continua sendo configuração do Windows.
 */

import { powerSaveBlocker } from 'electron'

import type { Logger } from './logger'

export class KeepAwake {
  private id: number | null = null

  constructor(private readonly logger: Logger) {}

  start(): void {
    if (this.active) return
    try {
      this.id = powerSaveBlocker.start('prevent-app-suspension')
      // Confirma com o próprio Electron em vez de supor: se o Windows tiver
      // recusado, o log diz isso em vez de prometer uma proteção inexistente.
      if (this.active) {
        this.logger.info('Suspensão por ociosidade bloqueada enquanto o aplicativo estiver aberto')
      } else {
        this.logger.warn('O Windows não aceitou o bloqueio de suspensão')
        this.id = null
      }
    } catch (error) {
      // Falhar aqui não pode impedir o aplicativo de abrir: o pior caso é o
      // notebook dormir, que é exatamente o que acontecia antes.
      this.id = null
      this.logger.warn('Não foi possível bloquear a suspensão', error)
    }
  }

  stop(): void {
    if (this.id == null) return
    try {
      powerSaveBlocker.stop(this.id)
      this.logger.info('Bloqueio de suspensão liberado')
    } catch (error) {
      this.logger.warn('Falha ao liberar o bloqueio de suspensão', error)
    }
    this.id = null
  }

  get active(): boolean {
    return this.id != null && powerSaveBlocker.isStarted(this.id)
  }
}
