# Credenciamento — guia do operador

Uma página. Leia antes do evento.

---

## 1. Instalar no notebook (uma vez, pode ser sem internet)

1. Instale **primeiro o driver da impressora térmica** (ele não vem no instalador).
2. Rode `ferramentas\VERIFICAR NOTEBOOK.bat` para verificar o Controle Inteligente de Aplicativo.
3. Copie o instalador assinado `CredenciamentoEmpreenda-Setup-1.0.0.exe` para o notebook.
4. Em **Propriedades → Assinaturas Digitais**, confira a validade da assinatura e o editor.
5. Abra o instalador. A instalação é automática, por usuário, e abre o aplicativo no fim.

> Se o Windows mostrar um bloqueio, confirme o pacote com quem preparou os notebooks. O
> [guia de instalação](INSTALACAO-NOS-NOTEBOOKS.md) descreve a verificação.

---

## 2. Configurar antes de abrir o balcão

Abra **Configurações** (canto superior direito, ou `Ctrl+3`):

Digite o PIN fornecido pelo responsável. O aplicativo pede o PIN em instalações novas e
atualizações. Ao sair de Configurações, a tela volta a bloquear.

- **Impressora** → escolha a impressora térmica na lista.
- **Imprimir etiqueta de teste** → confira no papel:
  - os traços nas bordas estão a cada **10 mm**;
  - a largura e a altura correspondem à etiqueta de **80 × 50 mm** do evento;
  - o contorno tracejado coincide com a borda da etiqueta;
  - nada está cortado.
  - o QR Code de exemplo é reconhecido pela câmera do celular.
  - As duas marcas inferiores devem ficar à mesma distância das bordas laterais.
    A compensação da **4BARCODE 3B-320B** é aplicada automaticamente.
  - Se a escala estiver errada, selecione o papel de **80 × 50 mm** no **driver da impressora** e
    repita o teste. O modelo da etiqueta é fixo no aplicativo.
- **Nome do evento** → aparece no cabeçalho e no nome do arquivo da planilha.
- Clique em **Salvar alterações**.

---

## 2.1 Se os notebooks vão trabalhar em rede (opcional)

Pule esta seção se cada notebook for trabalhar sozinho — é assim que o aplicativo vem de fábrica,
e funciona perfeitamente.

**Use um roteador ou o celular como ponto de acesso, com senha WPA2.** Wi-Fi aberto do local
costuma bloquear a conversa entre dispositivos, e os dados dos participantes trafegam sem
criptografia na rede local.

### No seu notebook (a Central)

1. **Configurações → Rede do evento → papel: Central**.
2. Dê um nome a ela (ex.: *Central*) e **Salvar alterações**. É esse nome que identifica, no
   painel, os cadastros feitos na própria Central.
3. Clique em **Gerar novo código** e anote o código de 6 caracteres.
4. Se o Windows perguntar se permite o aplicativo na rede, marque **rede privada** e
   **Permitir acesso**. Sem isso os balcões não conseguem enviar.
5. Anote também os endereços que aparecem em *Endereço para os balcões*.
6. **Não feche a tampa** do notebook durante o evento. Enquanto o aplicativo está aberto, ele já
   impede o Windows de suspender a máquina por ociosidade — mas fechar a tampa é uma ação
   explícita, e nenhum programa a cancela. Se precisar fechar, mude a ação da tampa para
   *Não fazer nada* em *Painel de Controle → Opções de Energia → Escolher o que a tampa faz*.

A Central também atende: ela abre na tela de **Cadastro**, igual a um balcão, e credencia e
imprime do mesmo jeito. As telas da organização — **Painel**, **Consulta** e **Configurações** —
ficam atrás do **PIN**. Digite o PIN uma vez para entrar em qualquer uma delas; circule livre
entre as três e, ao voltar para **Cadastro**, tudo tranca de novo. Assim o notebook pode ficar na
fila sem deixar os números do evento e a correção de cadastros à mão de quem senta na frente.

A tela **Painel** mostra os cadastros chegando, o total e cada balcão.

- O cartão **com o nome desta máquina** (*esta máquina · cadastrado aqui*) reúne o que foi
  credenciado na própria Central. Clique nele para ver só esses cadastros. Eles entram no total do
  evento, na **Consulta** e na planilha consolidada como os dos balcões — ficam salvos no banco
  deste notebook e não se perdem quando balcões entram, saem ou são removidos da lista.
- Cada balcão aparece **assim que conecta**, mesmo antes de cadastrar alguém.
- O cartão diz o estado: **ativo** (verde), **sem contato** (âmbar, parou de dar sinal há mais de
  45 segundos — rede caiu, notebook suspenso ou aplicativo fechado) e **desconectado** (vermelho,
  o balcão avisou que saiu).
- **Clique num balcão** para ver só os cadastros dele. O cartão **Todos** volta à visão geral.
- O **✕** no canto do cartão tira o balcão da lista. Os cadastros que vieram dele **continuam** na
  consulta e na planilha — some só o cartão. Um balcão ainda ativo reaparece no próximo sinal,
  então remova depois de desconectá-lo.
Deixe essa tela aberta durante o evento. A Central grava os registros recebidos no XLSX
consolidado. Abra o arquivo no Excel para conferir depois, pois ele pode bloquear novas gravações
enquanto estiver aberto.
A tela **Consulta** (`Ctrl+3`) permite corrigir cadastros e acompanhar as impressões registradas
na Central. Para retirar um cadastro, clique em **Remover** na linha e confirme. O **Painel**
atualiza os totais na hora. A linha também é retirada da planilha consolidada assim que o
arquivo estiver disponível para gravação.

### Em cada balcão

1. **Configurações → Rede do evento → papel: Balcão**.
2. Dê um nome (ex.: *Balcão 1*) para identificar o balcão no painel.
3. Clique em **Procurar na rede** e escolha a Central. Se não achar, digite o endereço anotado.
4. Digite o **código de pareamento**.
5. **Salvar alterações** e clique em **Testar conexão**. Deve dizer *Conectado*.

Para tirar um balcão da rede no fim do dia, use **Desconectar** na mesma tela: a Central passa a
mostrá-lo como desconectado na hora, e o notebook volta a trabalhar sozinho. Os cadastros já
feitos continuam no balcão e na Central.

> **Se a rede cair, continue atendendo normalmente.** O balcão grava e imprime do mesmo jeito; os
> cadastros vão para a Central sozinhos quando a rede voltar. O aviso amarelo no topo some quando
> a fila esvazia.

O Balcão tem duas abas, **Cadastro** (`Ctrl+1`) e **Configurações** (`Ctrl+3`). A Central tem
quatro: **Cadastro** (`Ctrl+1`), **Painel** (`Ctrl+2`), **Consulta** (`Ctrl+3`) e
**Configurações** (`Ctrl+4`) — as três últimas pedem o PIN.

---

## 2.2 Lista de quem já se inscreveu (opcional)

Se o evento já tem gente inscrita, carregue a lista **uma vez, na Central**. Os balcões recebem
sozinhos pela rede e passam a sugerir os dados enquanto o operador digita o nome. **Não há nada a
fazer em balcão nenhum.**

Na Central, em **Consulta** (`Ctrl+3`), seção **Inscritos**:

1. Arraste o arquivo para a área indicada, ou clique em **Escolher arquivo**.
   Aceita **.xlsx**, **.csv** e **.pdf**. Se o arquivo vier em Word, abra e use
   *Salvar como* → `.xlsx`.
2. A lista precisa ter, no mínimo, a coluna **Nome**. As demais
   (**E-mail**, **Telefone**, **Empresa**, **Cargo**) entram se existirem. Variações comuns de
   nome de coluna são reconhecidas — *Celular* vale por *Telefone*, *Organização* por *Empresa*.
   As colunas **Nº ingresso** e **Nome para Crachá**, quando existem, são usadas para credenciar
   pelo código do ingresso e para imprimir o nome escolhido pela pessoa. A prévia mostra quais
   colunas foram reconhecidas antes de gravar qualquer coisa.
   Coluna que falta fica em branco no balcão: numa lista **sem cargo**, por exemplo, o operador
   escolhe a pessoa, os outros campos se preenchem e o cursor **pula direto para o Cargo**.
3. **Não precisa limpar a planilha.** Exportação de sistema de inscrição costuma começar com
   o nome do evento, a data, o local e linhas em branco antes da tabela, e terminar com um
   rodapé de "Exportado em…": o aplicativo procura sozinho a linha de títulos e descarta o
   resto. Quando o mesmo título aparece duas vezes — duas colunas **Telefone**, uma vazia e
   outra preenchida — fica com a que tem dados.
4. **Nome inteiro numa coluna só também serve.** Sem coluna de **Sobrenome**, o primeiro
   nome vira Nome e **todo o resto** vira Sobrenome — "Gilmar Junior Oliveira Biazon" fica
   Gilmar / Junior Oliveira Biazon, e a busca no balcão acha por qualquer parte. A prévia
   avisa quando faz isso.
5. **Lista de uma empresa só?** Quando o arquivo não tem coluna de empresa, a prévia mostra
   o campo **Empresa de todos**: o que você escrever ali (por exemplo, `Sicredi`) entra como
   empresa de todos os inscritos daquele arquivo. Em branco, o campo fica para o balcão.
6. **Confira a prévia** antes de confirmar: ela mostra quantas linhas leu, qual coluna do
   arquivo virou cada campo e as três primeiras pessoas. É aqui que se percebe um cabeçalho
   diferente — depois disso o erro só apareceria no balcão, com fila esperando.
7. Clique em **Carregar**. Em até **15 segundos** cada balcão conectado já está com a lista.

### Mais de um arquivo

Quando já existe lista carregada, a prévia oferece duas saídas:

- **Adicionar à lista** — soma as pessoas do arquivo novo às que já estão lá. É assim que uma
  planilha do sistema de inscrição e um PDF de convidados viram **uma lista só**. Quem já está
  não entra de novo: o aplicativo compara pelo **e-mail** e, quando não há e-mail, pelo **nome e
  sobrenome**. O aviso no fim diz quantos entraram e quantos já estavam.
- **Substituir a lista** — troca tudo pelo que está na prévia. É o caminho para corrigir uma
  importação errada.

**Remover lista** apaga em todo mundo. Nada disso mexe em cadastro já feito.

> **Sobre o PDF.** Um PDF é impressão, não planilha: não existem colunas, só texto com posição
> na página. O aplicativo lê duas formas de lista:
>
> - **Tabela com linha de títulos** — as colunas são remontadas pela posição do texto.
> - **Uma pessoa por linha, com o e-mail junto** — `Fulano de Tal - fulano@empresa.com - 19
>   99999 9999`. O e-mail é a âncora: o que vem antes dele é nome, o que vem depois é telefone.
>   Linha sem e-mail (título do evento, "1º Turno", rodapé) fica de fora sozinha, e telefone que
>   continua na linha de baixo é juntado.
>
> O que não serve é PDF **digitalizado** (foto ou scanner), que não tem texto nenhum — o
> aplicativo avisa isso com todas as letras. Por isso, **confira a prévia com mais atenção
> ainda** quando a origem for PDF. Tendo o `.xlsx` ou o `.csv`, prefira eles.

> A lista serve só para preencher mais rápido. **Não é controle de presença**, e quem não estiver
> nela é credenciado normalmente, como sempre.

---

## 3. Atender

Tela de **Cadastro** (`Ctrl+1`):

- **Só o Nome é obrigatório.** **Sobrenome**, **E-mail**, **Telefone**, **Empresa** e **Cargo**
  podem ficar em branco — a fila não para porque a pessoa não tem e-mail, não quer dar o telefone
  ou não sabe dizer o cargo. O que for preenchido continua sendo conferido: e-mail precisa de `@`
  e domínio, telefone precisa de DDD.
- **Clique na label "E-mail" ou "Telefone"** para preencher com o contato da organização
  (`administracao@wordcom.com.br` e `11974256616`). Só preenche quando o campo está vazio: clicar
  nunca apaga o que você digitou, e para trocar basta digitar por cima. O link *usar padrão*
  aparece ao lado da label enquanto o campo está em branco.
- Sem e-mail não há aviso de repetido: dois cadastros sem e-mail entram os dois. É de propósito —
  melhor que recusar quem está na fila.
- **Credenciar pelo número do ingresso**: clique em **Código do ingresso** (ou tecle **F2**),
  digite o número que está no ingresso da pessoa, ao lado do QR Code, e tecle `Enter`. Achando na
  lista, o cadastro é gravado e **a etiqueta sai na hora**, sem digitar mais nada. Hífens e
  maiúsculas não importam: `V08Z-24-YPFJ` e `v08z24ypfj` são o mesmo ingresso.
  - **Visualizar**, ao lado de *Credenciar e imprimir*, mostra de quem é o código **sem imprimir
    nada**: o nome que vai sair na etiqueta, e-mail, telefone, empresa e cargo. Use quando o
    código foi ditado por telefone, quando o ingresso está amassado, ou sempre que quiser
    conferir antes — imprimir é irreversível, olhar não custa nada.
  - **Código que não está na lista** avisa na própria janela. O que você digitou **continua
    à vista**, para conferir caractere por caractere; já vem selecionado, então é só digitar
    por cima (ou passar o leitor de novo) que o texto antigo some. Se não for erro de digitação,
    importe a lista atualizada na Central — quem comprou depois da exportação não está lá.
  - **"A lista carregada não tem números de ingresso"** quer dizer que a lista foi importada antes
    de o aplicativo passar a ler essa coluna. Importe o arquivo de novo na Central: atualizar o
    aplicativo não preenche o ingresso de quem já estava na lista. Se a lista tiver mais de uma
    origem, reimporte o arquivo principal em **Substituir** e some os outros em **Adicionar**.
  - **Ingresso já credenciado** mostra *Credenciado às HH:MM* e oferece **Reimprimir etiqueta**.
  - Errar um caractere dá "não encontrado", nunca a etiqueta de outra pessoa.
- **Se a lista de inscritos estiver carregada**, digitar o **Nome** ou o **Sobrenome** mostra
  quem combina, logo abaixo do campo. `↓` e `↑` escolhem, `Enter` preenche os seis campos de uma
  vez e `Esc` fecha a lista. O cursor para no primeiro campo que a lista deixou em branco — numa
  lista sem cargo, é o **Cargo**. Tudo continua editável: confira com a pessoa e corrija o que
  precisar antes de cadastrar. Quem não aparecer nas sugestões é digitado e cadastrado como
  sempre.
- Com a lista de sugestões aberta, `Enter` **escolhe a sugestão** em vez de cadastrar. Para
  cadastrar sem escolher ninguém, feche com `Esc` ou use `Ctrl+Enter`.
- **A etiqueta usa o "Nome para Crachá"** quando a lista traz essa coluna — é o nome que a própria
  pessoa escolheu na inscrição (*Beatriz Nunes*), e não o nome inteiro do cadastro (*Beatriz dos
  Santos Nunes*), que continua indo para a planilha. Se precisar corrigir, o campo
  **Nome na etiqueta** está na **Consulta**. Editar Nome ou Sobrenome antes de cadastrar também
  descarta o nome do crachá, e aí a etiqueta volta a ser Nome + Sobrenome.
- A etiqueta centraliza **Nome completo**, **Empresa** e **Cargo** na área esquerda, com mais
  espaço antes do cargo. O **QR Code do WhatsApp** fica à direita e usa o telefone informado
  no cadastro, inclusive na reimpressão. A planilha e o CSV mostram
  **Nome**, **Sobrenome**, **E-mail** e **Telefone**.
- `Tab` muda de campo · `Enter` cadastra · `Ctrl+Enter` cadastra · `Esc` limpa ·
  `F11` tela cheia.
- Depois de cadastrar, o formulário limpa sozinho e o foco volta para **Nome**.
- O aviso verde acima do formulário confirma o cadastro e mostra o estado da planilha e da
  etiqueta. Ele some quando as duas etapas terminam bem. Se aparecer um aviso de falha ou
  pendência, leia o detalhe e use a ação disponível.

**E-mail repetido:** o aplicativo mostra quem já está cadastrado.
Escolha *Reimprimir etiqueta*, *Cadastrar mesmo assim* ou *Cancelar*. Ao reimprimir, o cadastro
e a linha da planilha são reaproveitados.

---

## 4. Quando algo dá errado

| O que aparece | O que fazer |
|---|---|
| **Envio à Central pendente** | A rede oscilou. **Continue atendendo** — o cadastro já está salvo e a etiqueta sai normalmente. A fila esvazia sozinha quando a rede voltar. Para forçar: Configurações → **Enviar agora**. |
| **Planilha pendente** | Normal se a planilha estiver aberta no Excel. **Feche o Excel** — o aplicativo grava sozinho. Nada se perde e nada duplica. Para forçar: botão **Sincronizar agora**. |
| **Falha ao enviar a etiqueta** | O cadastro **já está salvo**. Verifique papel, cabo e energia; depois clique em **Reimprimir**. |
| **Etiqueta não saiu, mas o app disse "enviada"** | Confira papel, pausa e cabo na fila do Windows. Se o cadastro tiver e-mail, informe os dados com o mesmo endereço e escolha **Reimprimir etiqueta**. Para cadastros sem e-mail, procure pelo nome em **Consulta** na estação que tem esse cadastro. |
| **Preciso corrigir um nome** | Acione o responsável pela Central. Em **Consulta** (`Ctrl+3`), busque o cadastro e clique em **Corrigir**. Em um Balcão isolado, peça ao responsável para acessar a Consulta desse notebook pelo papel Central. |
| **Fechou o aplicativo sem querer** | Abra de novo. Os cadastros ficam salvos e as pendências de planilha são retomadas. Em **Configurações → Diagnóstico**, confira o contador de impressões a confirmar. Reimprima somente a etiqueta que conferir que faltou. |

> **Importante:** *"etiqueta enviada à impressora"* significa que o Windows aceitou o trabalho.
> Não é confirmação de que o papel saiu. Confira visualmente.

---

## 5. Não tem Excel? Use o CSV

Em **Configurações → Exportar CSV**. O arquivo sai na mesma pasta da planilha e abre em qualquer
lugar:

- **Bloco de Notas** — duplo clique, só para conferir.
- **LibreOffice Calc** — grátis, sem conta, funciona offline.
- **Google Sheets** — Drive → **Novo** → **Upload do arquivo** → abrir com Planilhas.

O telefone sai no formato `="011987654321"`. Parece estranho no Bloco de Notas, mas é de propósito:
é o que faz a planilha tratar como texto e não comer o zero da frente.

O `.xlsx` continua sendo o arquivo principal, gerado sozinho a cada cadastro. O CSV é gerado só
quando você clica no botão — se cadastrar mais gente depois, clique de novo.

---

## 6. Onde ficam os dados

- **Planilha e CSV:** `C:\Users\Public\Documents\Credenciamento\`
  → botão **Abrir pasta** em Configurações. É uma pasta local, de propósito: a pasta Documentos
  costuma ser sincronizada com o OneDrive, e aí o arquivo trava durante a sincronização e os
  dados sobem para a nuvem. Dá para trocar a pasta em **Escolher pasta…**; o app avisa se a
  escolhida for sincronizada.
- **Cadastros (banco local):** `%APPDATA%\credenciamento-empreenda\data`
  → botão **Abrir pasta de dados**.
- A planilha é sempre reconstruível a partir dos cadastros: **Configurações → Regerar planilha
  do zero** (a anterior é copiada para a subpasta `backups`).
- Uma planilha do formato anterior é convertida na próxima gravação e a cópia original fica em
  `backups`.
- Se trocar a pasta ou o nome do evento, a planilha nova é reescrita completa, com todos os
  cadastros. A antiga não é apagada.
- Cada notebook tem a sua própria planilha e o seu próprio banco.

---

## 7. Fim do evento

1. Feche o Excel, se estiver aberto.
2. Em Configurações, confira que **Pendências de planilha** está em **0**.
3. Clique em **Verificar planilha** — ela completa o que estiver faltando.
4. Clique em **Exportar CSV**, para levar também a versão que abre em qualquer lugar.
5. Clique em **Abrir pasta** e copie o `.xlsx` e o `.csv`.

---

## 8. Atualizar o aplicativo

Rode o instalador assinado por cima. A versão principal continua em `release`, com a numeração
`1.0.0`. **Cadastros, planilha e configuração da impressora são preservados** porque ficam
fora da pasta de instalação.
