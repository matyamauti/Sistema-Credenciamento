/**
 * O formato neutro para onde todo leitor de lista converge.
 *
 * Planilha, CSV e PDF chegam aqui como a mesma coisa — um cabeçalho e linhas
 * de texto. Tudo o que vem depois (casar colunas, normalizar, prever) não
 * sabe de onde o arquivo veio, e é isso que deixa acrescentar um formato
 * novo sem mexer no resto.
 */

export interface Tabela {
  headers: string[]
  rows: string[][]
  /**
   * Linha original de cada registro no arquivo, quando o leitor sabe dizer.
   * Serve para o aviso de linha descartada apontar o lugar certo mesmo quando
   * a tabela começa depois de linhas de título.
   */
  rowNumbers?: number[]
}

export class InviteeImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InviteeImportError'
  }
}
