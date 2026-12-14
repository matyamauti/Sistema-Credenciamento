# Credenciamento Empreenda

Aplicativo Windows para credenciamento presencial em eventos. Em um clique, o operador salva o cadastro e envia uma etiqueta à impressora térmica. Cada notebook pode trabalhar sozinho ou enviar seus cadastros a uma Central pela rede local do evento, inclusive sem acesso à internet.

## Balcão de credenciamento

![Tela de Cadastro do Balcão com os seis campos do participante e o botão Cadastrar e imprimir](docs/imagens/tela-cadastro.png)

1. O operador preenche **nome, sobrenome, e-mail, telefone, empresa e cargo**. Só o **nome** é obrigatório — nenhum campo em branco impede o credenciamento, e clicar na label de **e-mail** ou **telefone** preenche com o contato da organização. Se a Central tiver importado uma lista de inscritos, o balcão sugere participantes por nome e preenche os campos automaticamente; o cursor para no primeiro campo que a lista deixou em branco.
2. Quem está na lista pode ser credenciado pelo **número do ingresso** (botão *Código do ingresso*, ou `F2`): o aplicativo acha a pessoa, grava e imprime a etiqueta sem o operador digitar nada. A comparação ignora hífens e maiúsculas, e um código errado dá "não encontrado" em vez de imprimir a etiqueta de outra pessoa. Se a lista trouxer a coluna **Nome para Crachá**, é esse nome que vai para a etiqueta.
3. Ao clicar em **Cadastrar e imprimir**, o aplicativo valida os campos, verifica se o e-mail já foi usado naquele balcão e salva o registro no **SQLite** do notebook.
4. A planilha é atualizada e a etiqueta é enviada à impressora. A etiqueta de **80 × 50 mm** traz o nome completo em negrito, a empresa, o cargo e um **QR Code** que abre uma conversa no WhatsApp pelo telefone cadastrado. O código é gerado no próprio notebook.

## Central do evento

![Painel da Central com os totais do evento, a área de balcões e a lista de cadastros](docs/imagens/tela-central.png)

A Central também credencia: ela abre na mesma tela de **Cadastro** dos balcões, e o que é atendido ali ganha um cartão próprio no painel — *esta máquina* —, entra na Consulta e na planilha consolidada. As telas da organização (**Painel**, **Consulta** e **Configurações**) ficam atrás do **PIN**, que é pedido ao sair do Cadastro e volta a trancar quando o operador retorna a ele.

No **Painel da Central**, a organização acompanha quais balcões estão conectados, filtra os cadastros por balcão ou pelos feitos nela mesma e consulta o total do dia e do evento. A Central gera uma **planilha consolidada em XLSX** e a atualiza conforme recebe os cadastros de todos os balcões. Ao final do evento, o arquivo reúne os participantes credenciados.

| Tela | Para que serve |
| --- | --- |
| **Cadastro** | Credencia e imprime a etiqueta, na Central como em qualquer balcão. É a única tela aberta sem PIN. |
| **Consulta** | Busca, corrige e remove cadastros, permite reimprimir etiquetas e reúne a importação da lista de inscritos (**.xlsx**, **.csv** ou **.pdf**). |
| **Configurações** | Define o papel do notebook, o pareamento, a impressora e o destino da planilha. O acesso é protegido por PIN. |

Para usar a Central, conecte os notebooks à mesma rede local e use o **código de pareamento** em cada balcão. Se a conexão cair, o balcão continua cadastrando e imprimindo. Os cadastros pendentes são enviados quando a rede volta. Use uma rede própria do evento, protegida por senha.

## Planilha e impressão

O SQLite guarda os cadastros. A planilha **XLSX** e a exportação **CSV** apresentam nome, sobrenome, e-mail e telefone. Se o Excel bloquear a gravação do arquivo, o aplicativo mantém os cadastros salvos e tenta atualizar a planilha novamente. A reimpressão é acionada pelo operador.

## Instalação e operação

- [Instalação nos notebooks](INSTALACAO-NOS-NOTEBOOKS.md)
- [Guia do operador](GUIA-DO-OPERADOR.md)

## Desenvolvimento

O aplicativo usa **Electron, React, TypeScript e Tailwind CSS**. Os dados são salvos com **SQLite**, as planilhas são geradas com **ExcelJS** e a leitura de listas em PDF usa **pdf.js**.

Para conferir um PDF de verdade antes do evento, deixe o arquivo como `inscritos.pdf` na pasta de captura e rode `npm run check:ui` com o papel Central: o relatório `smoke.json` mostra quais colunas foram reconhecidas e as três primeiras pessoas.
