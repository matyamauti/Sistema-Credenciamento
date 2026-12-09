# Credenciamento Empreenda

Aplicativo Windows para credenciamento presencial em eventos. Em um clique, o operador salva o cadastro e envia uma etiqueta à impressora térmica. Cada notebook pode trabalhar sozinho ou enviar seus cadastros a uma Central pela rede local do evento, inclusive sem acesso à internet.

## Balcão de credenciamento

![Tela de Cadastro do Balcão com os seis campos do participante e o botão Cadastrar e imprimir](docs/imagens/tela-cadastro.png)

1. O operador preenche **nome, sobrenome, e-mail, telefone, empresa e cargo**. Se a Central tiver importado uma lista de inscritos, o balcão sugere participantes por nome e pode preencher os campos automaticamente.
2. Ao clicar em **Cadastrar e imprimir**, o aplicativo valida os campos, verifica se o e-mail já foi usado naquele balcão e salva o registro no **SQLite** do notebook.
3. A planilha é atualizada e a etiqueta é enviada à impressora. A etiqueta de **80 × 50 mm** traz o nome completo em negrito, a empresa, o cargo e um **QR Code** que abre uma conversa no WhatsApp pelo telefone cadastrado. O código é gerado no próprio notebook.

## Central do evento

![Painel da Central com os totais do evento, a área de balcões e a lista de cadastros](docs/imagens/tela-central.png)

No **Painel da Central**, a organização acompanha quais balcões estão conectados, filtra os cadastros por balcão e consulta o total do dia e do evento. A Central gera uma **planilha consolidada em XLSX** e a atualiza conforme recebe os cadastros de todos os balcões. Ao final do evento, o arquivo reúne os participantes credenciados.

| Tela | Para que serve |
| --- | --- |
| **Consulta** | Busca, corrige e remove cadastros, permite reimprimir etiquetas e reúne a importação da lista de inscritos. |
| **Configurações** | Define o papel do notebook, o pareamento, a impressora e o destino da planilha. O acesso é protegido por PIN. |

Para usar a Central, conecte os notebooks à mesma rede local e use o **código de pareamento** em cada balcão. Se a conexão cair, o balcão continua cadastrando e imprimindo. Os cadastros pendentes são enviados quando a rede volta. Use uma rede própria do evento, protegida por senha.

## Planilha e impressão

O SQLite guarda os cadastros. A planilha **XLSX** e a exportação **CSV** apresentam nome, sobrenome, e-mail e telefone. Se o Excel bloquear a gravação do arquivo, o aplicativo mantém os cadastros salvos e tenta atualizar a planilha novamente. A reimpressão é acionada pelo operador.

## Instalação e operação

- [Instalação nos notebooks](INSTALACAO-NOS-NOTEBOOKS.md)
- [Guia do operador](GUIA-DO-OPERADOR.md)

## Desenvolvimento

O aplicativo usa **Electron, React, TypeScript e Tailwind CSS**. Os dados são salvos com **SQLite**, e as planilhas são geradas com **ExcelJS**.
