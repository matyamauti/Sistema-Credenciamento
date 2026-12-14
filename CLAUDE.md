# Credenciamento Empreenda — regras do projeto

Aplicativo Windows (Electron + React + SQLite) de credenciamento presencial. Roda em notebooks
de evento, **sem internet**: um deles é a **Central**, os outros são **balcões**. Cada máquina
grava no próprio banco e imprime a etiqueta sozinha; a rede é aditiva.

Documentos vizinhos, que descrevem o uso e não se repetem aqui:
[README.md](README.md), [GUIA-DO-OPERADOR.md](GUIA-DO-OPERADOR.md),
[INSTALACAO-NOS-NOTEBOOKS.md](INSTALACAO-NOS-NOTEBOOKS.md).

Convenções do código: tudo que o operador lê é **português do Brasil**; nomes de domínio novos
em português (`enderecosParaBalcao`, `separarCabecalho`); comentário de código explica **por
quê**, não o quê. Validação fica em um lugar só e é compartilhada entre `main` e `renderer`.

---

## 1. A versão é sempre 1.0.0

`version` em [package.json](package.json) é **1.0.0 e não muda**, em nenhuma implementação nova.
Cada build sobrescreve o mesmo arquivo, `release/CredenciamentoEmpreenda-Setup-1.0.0.exe`, porque
`artifactName` em [electron-builder.yml](electron-builder.yml) usa `${version}` e
[INSTALACAO-NOS-NOTEBOOKS.md](INSTALACAO-NOS-NOTEBOOKS.md) manda levar sempre esse nome no
pendrive.

- Nunca incrementar a versão, nem criar `1.0.1`, `1.1.0` ou sufixo de build.
- Nunca adicionar atualização automática (`electron-updater`): os notebooks não têm internet no
  evento, e a instalação é por usuário, sem elevação.
- Instalar por cima **preserva** os dados (`deleteAppDataOnUninstall: false`), e é por isso que a
  versão fixa é segura: reinstalar é o caminho normal de atualizar.
- Como não existe número para comparar, o que distingue um build do outro é a **data e hora do
  `.exe` em `release/`**. Confira antes de copiar para o pendrive.

## 2. Nenhum campo do cadastro trava o atendimento

A fila não pode parar porque alguém não tem e-mail, não quer dar o telefone ou não sabe o cargo.
**Só o Nome continua obrigatório** — sem ele não há etiqueta nem consulta. Sobrenome, E-mail,
Telefone, Empresa e Cargo passam a ser **opcionais**.

Quando o campo *estiver* preenchido, o formato continua sendo validado (e-mail com `@` e domínio,
telefone com DDD e 8 ou 9 dígitos). Opcional é "pode ficar vazio", não "aceita qualquer coisa".

Onde isso vive, e o que não pode ser desfeito sem pensar:

1. `REQUIRED_FIELDS` em [src/shared/validate.ts](src/shared/validate.ts) é `['firstName']`. A
   assinatura de `validateParticipant` aceita qualquer `ParticipantField` na lista, porque a rede
   passa a sua própria.
2. [src/main/network/server.ts](src/main/network/server.ts) valida o lote recebido com
   `['firstName']`, e **tem que continuar assim**: o balcão já imprimiu e entregou a etiqueta, e
   recusar na Central por campo em branco perderia um cadastro que já aconteceu.
3. `escolherInscrito` em
   [src/renderer/src/screens/Credenciamento.tsx](src/renderer/src/screens/Credenciamento.tsx) usa
   `FIELD_ORDER` — não `REQUIRED_FIELDS` — para pular para o primeiro campo **em branco** depois
   de escolher uma sugestão (numa lista sem cargo, é o Cargo). Esse salto é de usabilidade: ligá-lo
   de novo aos obrigatórios o transformaria em "foca sempre o Nome".
4. Duplicidade é detectada por e-mail (`findByEmail`, que devolve `null` para e-mail vazio). Com
   e-mail em branco **não há checagem** — dois cadastros sem e-mail entram os dois, e isso é
   aceito de propósito: é melhor que recusar quem está na fila.
5. O asterisco vermelho do `<Field>` fica só no Nome, nas duas telas que editam cadastro
   (**Cadastro** e **Consulta**).

## 3. E-mail e telefone têm padrão da casa, aplicado ao clicar na label

Muita gente na fila não dá e-mail nem telefone, mas a planilha do evento fica melhor com o
contato da organização do que com célula vazia. Então:

- **Clicar na label "E-mail"** preenche `administracao@wordcom.com.br`.
- **Clicar na label "Telefone"** preenche `11974256616`.
- Só preenche **quando o campo está vazio** — clicar na label nunca apaga o que o operador
  digitou. Para trocar, o operador digita por cima, como em qualquer campo.
- A label continua levando o foco para o campo (comportamento normal de `<label htmlFor>`), e a
  label diz que é clicável, senão ninguém descobre.

Onde isso vive:

1. Os dois valores em **um lugar só**, [src/shared/contato.ts](src/shared/contato.ts)
   (`CONTATO_PADRAO`). O próximo evento troca ali, e nada mais. Não espalhar literal pela tela.
2. A prop `padrao` de [src/renderer/src/components/Field.tsx](src/renderer/src/components/Field.tsx)
   faz o trabalho: label clicável, preenchimento só quando vazio, e o link *usar padrão* ao lado,
   **fora** da `<label>` (dentro dela, o texto entraria no nome acessível do campo) e com
   `tabIndex={-1}`, para o `Tab` do formulário continuar pulando de campo em campo.
3. O telefone padrão `11974256616` tem 11 dígitos nacionais, então passa na validação e o
   **QR de WhatsApp da etiqueta funciona** com ele (`whatsappLabelUrl`, com
   `^[1-9]\d{9,10}$`, em [src/shared/label.ts](src/shared/label.ts)). Se um dia o padrão virar um
   telefone fixo, o QR deixa de abrir conversa — é esperado, não é bug. Há teste guardando isso.
4. Vale nas duas telas que editam cadastro: **Cadastro** e **Consulta**.

## 4. Credenciamento pelo número do ingresso

A exportação do sistema de inscrição traz um código único por ingresso (coluna **"Nº ingresso"**,
no formato `V08Z-24-YPFJ`), e o **QR Code impresso no ingresso representa esse mesmo código**. É a
identidade mais forte que existe no evento: única por pessoa, presente mesmo quando o e-mail vem
vazio, e imune a homônimo.

O botão **"Código do ingresso"**, abaixo de *Cadastrar e imprimir* (atalho **F2**), abre uma caixa
onde o código é digitado. Achando na lista, o sistema **grava e imprime na hora**, sem confirmação:
a pessoa já comprou o ingresso, os dados já são dela.

Regras que sustentam isso e não podem cair:

1. **A comparação é por igualdade, sobre a forma canônica** de `normalizarIngresso` em
   [src/shared/ingresso.ts](src/shared/ingresso.ts): maiúsculas, só `A-Z0-9`, URL reduzida ao
   último segmento, e **vazio abaixo de 6 caracteres**. É o vazio que impede uma tecla batida sem
   querer de credenciar a primeira pessoa da lista — `findByTicket` devolve `null` para código
   vazio, nos dois repositórios.
2. **Imprimir direto é seguro por causa disso**: um caractere trocado dá "não encontrado", nunca a
   etiqueta de outra pessoa.
   - Ainda assim existe **Visualizar**, ao lado de *Credenciar e imprimir*: acha e mostra quem é,
     **sem gravar nem imprimir**. Imprimir é irreversível — a etiqueta sai e a pessoa leva —, e
     conferir custa um clique. A prévia mostra `labelName` em destaque, porque o que importa
     conferir é o que vai sair no papel.
   - **Código não encontrado não apaga o campo.** Mandar "confira o código" com o campo em branco
     não dá o que conferir. O texto fica, mas **selecionado**: a próxima leitura do QR substitui
     tudo em vez de emendar no anterior, que é por que ele era apagado antes.
3. **A caixa é a porta do leitor de QR USB.** Um leitor *keyboard wedge* digita o código e manda
   `Enter` — que é exatamente o que o campo já espera. Não criar um "modo leitor" separado.
4. **Duplicidade olha o ingresso primeiro**, depois o e-mail
   ([registration.ts](src/main/services/registration.ts)); `RegisterResult` carrega `reason` para o
   diálogo dizer qual dos dois foi. Sem isso, quem não tem e-mail não seria detectado.
5. O ingresso **não é editável** na Consulta: ele é a prova de qual ingresso foi usado.
6. Não achar é caso comum (lista desatualizada, código errado) e **nunca trava a fila**: a mensagem
   explica e o cadastro por nome continua ali.
7. **"Não encontrei" tem três causas, e a mensagem precisa dizer qual** — `BuscaPorIngresso` em
   [src/shared/invitees.ts](src/shared/invitees.ts): sem lista nenhuma, lista importada de um
   arquivo **sem a coluna de ingresso**, ou código que de fato não está lá. Mandar "confira o
   código" quando o problema é a lista queima tempo no balcão: foi o que aconteceu na primeira
   atualização, porque a lista carregada tinha sido importada pela versão anterior e estava com
   os 257 inscritos **sem ingresso nenhum**. Atualizar o aplicativo **não** preenche o ingresso de
   quem já estava na lista — é preciso importar o arquivo de novo.

### Nome do crachá

A mesma exportação traz **"Nome para Crachá"** — o nome que a própria pessoa escolheu
("Beatriz Nunes", enquanto o cadastro guarda "Beatriz dos Santos Nunes"). Quando existe, é ele que
vai para a etiqueta. A regra mora em `labelName`, em [src/shared/label.ts](src/shared/label.ts), e
em **um lugar só**: etiqueta, reimpressão e tela de confirmação têm que concordar.

Dois detalhes que custaram para acertar:

- **Editar Nome ou Sobrenome descarta o nome do crachá** na tela de Cadastro. Sem isso, corrigir o
  nome imprimiria o nome antigo.
- O nome do crachá **é editável na Consulta** ("Nome na etiqueta"). Errado e não editável, nenhuma
  reimpressão o corrigiria.

## 5. Rede local: conectar balcão à Central tem que ser trivial

### O que deu errado em Campinas (10/12/2026)

Diagnóstico real, para não repetir:

- **Wi-Fi do hotel.** Perfil de rede *Pública*, busca automática (broadcast UDP) inútil, e
  isolamento entre clientes é regra nessas redes. O endereço manual era o único caminho.
- **A Central mostrava dois endereços** — o Wi-Fi, que servia, e o adaptador do WSL
  (`172.22.128.1`), que não leva a lugar nenhum. O operador dita o errado e perde o evento
  tentando entender. **Já corrigido** por `enderecosParaBalcao` em
  [src/shared/sync.ts](src/shared/sync.ts), que descarta virtuais (WSL, Hyper-V, VPN, Bluetooth,
  Docker) e APIPA (`169.254.x`).
- **"Gerar novo código" foi clicado seis vezes** em treze minutos. Cada clique invalida **todos**
  os balcões que já tinham digitado o código anterior. Esta foi a causa principal: a tabela
  `counters` ficou vazia o dia todo — nenhum balcão chegou a parear. Hoje há um aviso âmbar
  permanente na tela, mas **um clique ainda basta**.

### Plano para os próximos eventos

Ordem de retorno, da maior para a menor:

**P0 — operação, sem código.** Levar **roteador próprio ou celular como ponto de acesso, com
senha WPA2**, e nunca usar o Wi-Fi do local. Dados trafegam sem criptografia na rede local, e
rede de hotel bloqueia a conversa entre máquinas. Isto está no
[guia do operador](GUIA-DO-OPERADOR.md) e continua sendo a regra número um.

**P1 — travar o código de pareamento.** "Gerar novo código" precisa de **confirmação explícita**,
dizendo quantos balcões vão cair (a Central sabe: `countersRepo`). Um código por evento, gerado
antes de abrir a fila, e nunca mais. Ver
[src/renderer/src/components/SecaoRede.tsx](src/renderer/src/components/SecaoRede.tsx).

**P2 — bloco de pareamento na Central.** Mostrar endereço e código **juntos, em uma linha grande
e legível** (`192.168.1.5:45777 · EU4X7M`), feita para ser fotografada com o celular e levada aos
balcões. No balcão, aceitar essa linha inteira colada em um campo só, separando endereço e código
sozinho. Hoje são dois campos em dois lugares da tela, e cada transcrição é uma chance de errar.

**P3 — varredura da sub-rede quando o broadcast falha.** Em Campinas o broadcast não passava, mas
máquina-a-máquina passava (ping respondido entre notebooks). Então, quando `discoverServers`
voltar vazio, varrer a `/24` do próprio IP chamando `GET /api/ping` em paralelo. Regras:
lotes limitados, *timeout* curto, **orçamento total de tempo fixo**, cancelável, e **nunca na
frente do cadastro** — descoberta é conveniência, cadastrar é a obrigação. Ver
[src/main/network/discovery.ts](src/main/network/discovery.ts).

**P4 — firewall sem adivinhação.** A instalação é por usuário e sem elevação, então o aplicativo
**não pode** criar regra de firewall sozinho: depende do Windows perguntar, e essa pergunta
aparece uma vez e some. Caminho honesto: um `ferramentas/LIBERAR REDE NA CENTRAL.bat`, executado
como administrador **só na Central**, liberando entrada em **TCP 45777** e **UDP 45778** escopado
à sub-rede local; e [ferramentas/verificar-notebook.ps1](ferramentas/verificar-notebook.ps1)
passando a dizer se a regra existe, em vez de só avisar que o firewall está ativo.

**P5 — ensaio antes do evento.** Dois notebooks, roteador próprio, cronômetro: **parear em menos
de dois minutos**, sem ninguém abrir o prompt de comando. Enquanto não bater isso, a rede não
está pronta. `npm run check:rede` e `npm run check:carga` cobrem o lado automatizado.

### Regras de rede que já valem e não mudam

- **Nenhuma falha de rede pode impedir um cadastro ou uma impressão.** O balcão grava local,
  imprime e enfileira; a fila drena sozinha. Esta regra define
  [src/main/network/syncWorker.ts](src/main/network/syncWorker.ts) inteiro.
- Replicação é **idempotente por `uuid`** — reenviar lote é inofensivo (`ON CONFLICT(uuid)`).
- Batimento de 15 s; a Central considera o balcão ativo por 45 s (três batimentos de folga).
- `GET /api/ping` responde **sem** o código de pareamento (com `paired: false`), para o balcão
  distinguir "não achei a Central" de "achei, código errado". As outras rotas devolvem 401.
- A lista de inscritos é **sugestão, nunca cadastro**, e desce sozinha da Central no batimento,
  por versão. Não há nada a fazer em balcão nenhum.
- Erro de rede sempre vira frase em português com o que fazer (`descreveErroDeRede`), nunca
  `ECONNREFUSED` na tela.

## 6. Invariantes que não podem regredir

- **Etiqueta fixa do evento: 80 × 50 mm**, em `EVENT_LABEL` em
  [src/shared/label.ts](src/shared/label.ts). Não voltar a expor tamanho em Configurações.
- **Dados em `%APPDATA%\credenciamento-empreenda\data\credenciamento.db`**; planilha e CSV em
  **Documentos Públicos** (a pasta Documentos é redirecionada para o OneDrive e não serve).
  Desinstalar preserva os dois.
- **Telas da organização atrás do PIN** (Painel, Consulta, Configurações), com sessão por área;
  Cadastro sempre livre. O valor fica em [src/main/ipc.ts](src/main/ipc.ts).
- **A Central também atende**: ela abre em Cadastro, como um balcão.
- O importador de inscritos aceita planilha com linhas de título antes do cabeçalho, coluna
  duplicada, nome inteiro em uma coluna só, e PDF em tabela **ou** uma pessoa por linha com
  o e-mail. Ver [src/main/invitees/](src/main/invitees/) — foi moldado por arquivos reais, e os
  testes guardam esses formatos.
- **A ordem de `INVITEE_HEADERS` importa**: a varredura consome uma coluna por campo, e por isso
  `badgeName` vem antes de `firstName`. Trocar a ordem faz "Nome para Crachá" roubar a coluna
  "Nome" em planilha sem título exato.
- **Migração nunca é editada depois de distribuída** — acrescente a próxima. O teste de migração
  em [test/db.test.ts](test/db.test.ts) monta um banco da versão anterior de verdade e é o que
  pega coluna nova esquecida em algum `INSERT`.
- Impressão `sent` significa "aceito pela fila do Windows", nunca "saiu no papel".
- **A impressora térmica nunca foi validada em hardware real.** Risco aberto: tratar qualquer
  mudança em impressão como não verificada até alguém imprimir no papel.

## 7. Ritual de build

```
npm run typecheck      # tsc nos dois projetos
npm test               # vitest, suíte inteira
npm run dist           # gera release/CredenciamentoEmpreenda-Setup-1.0.0.exe
```

Depois de `dist`, confirmar que o código novo **entrou no pacote** — procurar uma string da
mudança dentro de `release/win-unpacked/resources/app.asar`. Build que compila não garante build
que empacota: `files` em [electron-builder.yml](electron-builder.yml) exclui bastante coisa de
propósito.

`npm run check:ui` levanta o app com `--user-data-dir` próprio e tira capturas em `out/ui-check/`
— é o jeito de ver a tela sem tocar nos dados reais. `npm run check:label` desenha a etiqueta.
