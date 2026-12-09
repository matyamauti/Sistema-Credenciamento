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
2. Dê um nome a ela (ex.: *Central*) e **Salvar alterações**.
3. Clique em **Gerar novo código** e anote o código de 6 caracteres.
4. Se o Windows perguntar se permite o aplicativo na rede, marque **rede privada** e
   **Permitir acesso**. Sem isso os balcões não conseguem enviar.
5. Anote também os endereços que aparecem em *Endereço para os balcões*.
6. **Não feche a tampa** do notebook durante o evento. Enquanto o aplicativo está aberto, ele já
   impede o Windows de suspender a máquina por ociosidade — mas fechar a tampa é uma ação
   explícita, e nenhum programa a cancela. Se precisar fechar, mude a ação da tampa para
   *Não fazer nada* em *Painel de Controle → Opções de Energia → Escolher o que a tampa faz*.

A tela **Painel** mostra os cadastros chegando, o total e cada balcão.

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
A tela **Consulta** (`Ctrl+2`) permite corrigir cadastros e acompanhar as impressões registradas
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

O Balcão tem duas abas, **Cadastro** (`Ctrl+1`) e **Configurações** (`Ctrl+3`).

---

## 2.2 Lista de quem já se inscreveu (opcional)

Se o evento já tem gente inscrita, carregue a lista **uma vez, na Central**. Os balcões recebem
sozinhos pela rede e passam a sugerir os dados enquanto o operador digita o nome. **Não há nada a
fazer em balcão nenhum.**

Na Central, em **Consulta** (`Ctrl+2`), seção **Inscritos**:

1. Arraste a planilha para a área indicada, ou clique em **Escolher planilha**.
   Aceita **.xlsx** e **.csv**. Se o arquivo vier em Word, abra e use *Salvar como* → `.xlsx`.
2. A planilha precisa ter, no mínimo, as colunas **Nome** e **Sobrenome**. As demais
   (**E-mail**, **Telefone**, **Empresa**, **Cargo**) entram se existirem. Variações comuns de
   nome de coluna são reconhecidas — *Celular* vale por *Telefone*, *Organização* por *Empresa*.
3. **Confira a prévia** antes de confirmar: ela mostra quantas linhas leu, qual coluna da
   planilha virou cada campo e as três primeiras pessoas. É aqui que se percebe um cabeçalho
   diferente — depois disso o erro só apareceria no balcão, com fila esperando.
4. Clique em **Carregar**. Em até **15 segundos** cada balcão conectado já está com a lista.

Carregar uma planilha nova **substitui a lista inteira**, nos balcões também. **Remover lista**
apaga em todo mundo. Nada disso mexe em cadastro já feito.

> A lista serve só para preencher mais rápido. **Não é controle de presença**, e quem não estiver
> nela é credenciado normalmente, como sempre.

---

## 3. Atender

Tela de **Cadastro** (`Ctrl+1`):

- Preencha os seis campos obrigatórios **Nome**, **Sobrenome**, **E-mail**, **Telefone**,
  **Empresa** e **Cargo**.
- **Se a lista de inscritos estiver carregada**, digitar o **Nome** ou o **Sobrenome** mostra
  quem combina, logo abaixo do campo. `↓` e `↑` escolhem, `Enter` preenche os seis campos de uma
  vez e `Esc` fecha a lista. Tudo continua editável: confira com a pessoa e corrija o que
  precisar antes de cadastrar. Quem não aparecer nas sugestões é digitado e cadastrado como
  sempre.
- Com a lista de sugestões aberta, `Enter` **escolhe a sugestão** em vez de cadastrar. Para
  cadastrar sem escolher ninguém, feche com `Esc` ou use `Ctrl+Enter`.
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
| **Preciso corrigir um nome** | Acione o responsável pela Central. Em **Consulta** (`Ctrl+2`), busque o cadastro e clique em **Corrigir**. Em um Balcão isolado, peça ao responsável para acessar a Consulta desse notebook pelo papel Central. |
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
